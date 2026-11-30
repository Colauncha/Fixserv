import { v4 as uuidv4 } from "uuid";
import { BadRequestError, RedisEventBus } from "@fixserv-colauncha/shared";
import {
  ARTISAN_QUESTION_LIMIT,
  CHAT_OPEN_DAYS_AFTER_JOB,
  CLIENT_REPLY_LIMIT,
  ChatAccess,
  ChatRole,
  Conversation,
  MAX_MESSAGE_LENGTH,
  maskContactInfo,
} from "../../domain/entities/conversation";
import { ChatRepository } from "../../domain/repositories/chatRepository";
import { JobRequestRepository } from "../../domain/repositories/jobRequestRepository";
import { OrderRepository } from "../../domain/repositories/orderRepository";
import { Order, OrderStatus } from "../../domain/entities/order";
import {
  getClientById,
  getUserById,
} from "../../infrastructure/reuseableWrapper/getUserProfile";
import { ChatMessageSentEvent } from "../../events/chatEvents";

const DAY = 24 * 60 * 60 * 1000;
const ACTIVE_ORDER: OrderStatus[] = ["ACCEPTED", "IN_PROGRESS", "WORK_COMPLETED", "DISPUTED"];
const ENDED_ORDER: OrderStatus[] = ["COMPLETED", "CANCELLED", "REJECTED"];

export class ChatService {
  private eventBus = RedisEventBus.instance(process.env.REDIS_URL);

  constructor(
    private chats: ChatRepository,
    private requests: JobRequestRepository,
    private orders: OrderRepository,
  ) {}

  // ---------- open a conversation ----------

  // ARTISAN taps "Ask <client> a question" on a request sent to them
  async openForRequest(requestId: string, artisanId: string) {
    const request = await this.requests.findById(requestId);
    if (!request) throw new BadRequestError("Request not found");
    const target = request.target(artisanId); // throws if not sent to them

    let conversation = await this.chats.findByRequestAndArtisan(requestId, artisanId);
    if (!conversation) {
      request.applyExpiry();
      const open =
        request.status === "OPEN" &&
        (target.status === "REQUESTED" || target.status === "QUOTED");
      if (!open) throw new BadRequestError("Questions are closed for this request");

      const now = new Date();
      conversation = await this.chats.createIfMissing({
        id: uuidv4(),
        clientId: request.props.clientId,
        artisanId,
        requestId,
        title: request.props.title,
        clientName: request.props.clientName,
        artisanName: target.artisanName,
        counts: { artisanQuestions: 0, clientReplies: 0 },
        unread: { CLIENT: 0, ARTISAN: 0 },
        createdAt: now,
        updatedAt: now,
      });
    }
    return this.toView(conversation, "ARTISAN");
  }

  // Either party opens the job chat of a booked order
  async openForOrder(orderId: string, userId: string, role: ChatRole) {
    const order = await this.orders.findById(orderId);
    if (!order) throw new BadRequestError("Order not found");
    const isParty = role === "CLIENT" ? order.clientId === userId : order.artisanId === userId;
    if (!isParty) throw new BadRequestError("Order not found");

    let conversation = await this.chats.findByOrder(orderId);
    if (!conversation) {
      const [client, artisan] = await Promise.all([
        getClientById(order.clientId).catch(() => null),
        getUserById(order.artisanId, "ARTISAN").catch(() => null),
      ]);
      const now = new Date();
      conversation = await this.chats.createIfMissing({
        id: uuidv4(),
        clientId: order.clientId,
        artisanId: order.artisanId,
        orderId,
        title: String(order.serviceRequired || "Your repair"),
        clientName: client?.fullName,
        artisanName: artisan?.businessName || artisan?.fullName,
        counts: { artisanQuestions: 0, clientReplies: 0 },
        unread: { CLIENT: 0, ARTISAN: 0 },
        createdAt: now,
        updatedAt: now,
      });
    }
    return this.toView(conversation, role);
  }

  // ---------- inbox / thread ----------

  async list(userId: string, role: ChatRole, page: number, limit: number) {
    const { data, total } = await this.chats.listForUser(userId, role, page, limit);
    const views = await Promise.all(data.map((c) => this.toView(c, role)));
    return { data: views, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getMessages(
    conversationId: string,
    userId: string,
    role: ChatRole,
    before: Date | undefined,
    limit: number,
  ) {
    const conversation = await this.loadAsParticipant(conversationId, userId, role);
    const messages = await this.chats.listMessages(conversationId, before, limit);
    return { conversation: await this.toView(conversation, role), messages };
  }

  async markRead(conversationId: string, userId: string, role: ChatRole) {
    await this.loadAsParticipant(conversationId, userId, role);
    await this.chats.markRead(conversationId, role);
  }

  // ---------- send ----------

  async send(conversationId: string, userId: string, role: ChatRole, rawText: string) {
    const text = String(rawText ?? "").trim();
    if (!text) throw new BadRequestError("Message can't be empty");
    if (text.length > MAX_MESSAGE_LENGTH) {
      throw new BadRequestError(`Message is too long (max ${MAX_MESSAGE_LENGTH} characters)`);
    }

    const conversation = await this.loadAsParticipant(conversationId, userId, role);
    const access = await this.access(conversation, role);
    if (!access.canSend) throw new BadRequestError(access.reason ?? "This chat is closed");

    // Before booking, each message uses up a question/reply slot (atomic)
    if (access.phase === "QUESTIONS") {
      const limit = role === "ARTISAN" ? ARTISAN_QUESTION_LIMIT : CLIENT_REPLY_LIMIT;
      const reserved = await this.chats.reserveQuestionSlot(conversationId, role, limit);
      if (!reserved) {
        throw new BadRequestError(
          role === "ARTISAN"
            ? `You've used all ${ARTISAN_QUESTION_LIMIT} questions — send your quote`
            : "You've reached the reply limit for this request",
        );
      }
    }

    const { text: safeText, masked } = maskContactInfo(text);
    const recipientRole: ChatRole = role === "CLIENT" ? "ARTISAN" : "CLIENT";
    const message = {
      id: uuidv4(),
      conversationId,
      senderId: userId,
      senderRole: role,
      text: safeText,
      masked,
      createdAt: new Date(),
    };
    await this.chats.addMessage(message, recipientRole);

    try {
      await this.eventBus.publish(
        "order_events",
        new ChatMessageSentEvent({
          conversationId,
          messageId: message.id,
          senderId: userId,
          senderRole: role,
          senderName: role === "CLIENT" ? conversation.clientName : conversation.artisanName,
          recipientId: role === "CLIENT" ? conversation.artisanId : conversation.clientId,
          recipientRole,
          preview: safeText.slice(0, 100),
          title: conversation.title,
          requestId: conversation.requestId,
          orderId: conversation.orderId,
        }),
      );
    } catch (error: any) {
      console.error("Failed to publish ChatMessageSent:", error.message);
    }

    return message;
  }

  // ---------- rules ----------

  // Works out the phase from the live request/order state, so nothing has
  // to "close" chats on a timer.
  async access(conversation: Conversation, role: ChatRole): Promise<ChatAccess> {
    const questionsUsed = conversation.counts?.artisanQuestions ?? 0;
    const base = { questionsUsed, questionsLimit: ARTISAN_QUESTION_LIMIT };

    // Started from a request and not linked to an order yet
    if (!conversation.orderId && conversation.requestId) {
      const request = await this.requests.findById(conversation.requestId);

      // The client accepted THIS artisan's quote → it's a job chat now
      if (
        request?.status === "BOOKED" &&
        request.props.acceptedArtisanId === conversation.artisanId &&
        request.props.orderId
      ) {
        await this.chats.linkOrder(conversation.requestId, conversation.artisanId, request.props.orderId);
        conversation.orderId = request.props.orderId;
      } else {
        request?.applyExpiry(); // in memory only — just to read the true state
        const target = request?.props.targets.find((t) => t.artisanId === conversation.artisanId);
        const open =
          request?.status === "OPEN" &&
          !!target &&
          (target.status === "REQUESTED" || target.status === "QUOTED");

        if (!open) {
          return { ...base, phase: "CLOSED", canSend: false, reason: "This request is closed" };
        }
        if (role === "ARTISAN" && questionsUsed >= ARTISAN_QUESTION_LIMIT) {
          return {
            ...base,
            phase: "QUESTIONS",
            canSend: false,
            reason: `You've used all ${ARTISAN_QUESTION_LIMIT} questions — send your quote`,
          };
        }
        if (role === "CLIENT" && (conversation.counts?.clientReplies ?? 0) >= CLIENT_REPLY_LIMIT) {
          return { ...base, phase: "QUESTIONS", canSend: false, reason: "Reply limit reached" };
        }
        return { ...base, phase: "QUESTIONS", canSend: true };
      }
    }

    if (conversation.orderId) {
      const order = await this.orders.findById(conversation.orderId);
      if (!order) return { ...base, phase: "CLOSED", canSend: false, reason: "Order not found" };

      if (ACTIVE_ORDER.includes(order.status)) {
        return { ...base, phase: "JOB", canSend: true };
      }
      if (ENDED_ORDER.includes(order.status)) {
        const closesAt = new Date(this.endedAt(order).getTime() + CHAT_OPEN_DAYS_AFTER_JOB * DAY);
        const canSend = new Date() < closesAt;
        return {
          ...base,
          phase: canSend ? "JOB" : "CLOSED",
          canSend,
          closesAt,
          reason: canSend ? undefined : "This chat is now read-only",
        };
      }
      // PENDING_ARTISAN_RESPONSE (direct bookings)
      return {
        ...base,
        phase: "CLOSED",
        canSend: false,
        reason: "Chat opens once the artisan accepts the job",
      };
    }

    return { ...base, phase: "CLOSED", canSend: false, reason: "This chat is closed" };
  }

  // When the order finished (completedAt, or its status-history entry for
  // older orders saved before the completedAt fix)
  private endedAt(order: Order): Date {
    if (order.completedAt) return new Date(order.completedAt);
    const entry = [...(order.statusHistory ?? [])]
      .reverse()
      .find((h) => ENDED_ORDER.includes(h.status));
    return entry ? new Date(entry.timestamp) : new Date(order.createdAt);
  }

  private async loadAsParticipant(conversationId: string, userId: string, role: ChatRole) {
    const conversation = await this.chats.findById(conversationId);
    const isParty =
      conversation &&
      (role === "CLIENT" ? conversation.clientId === userId : conversation.artisanId === userId);
    if (!isParty) throw new BadRequestError("Conversation not found");
    return conversation!;
  }

  private async toView(conversation: Conversation, role: ChatRole) {
    const access = await this.access(conversation, role);
    const other =
      role === "CLIENT"
        ? { id: conversation.artisanId, name: conversation.artisanName, role: "ARTISAN" }
        : { id: conversation.clientId, name: conversation.clientName, role: "CLIENT" };
    return {
      id: conversation.id,
      title: conversation.title,
      requestId: conversation.requestId,
      orderId: conversation.orderId,
      otherParty: other,
      lastMessage: conversation.lastMessage,
      unreadCount: conversation.unread?.[role] ?? 0,
      ...access,
      updatedAt: conversation.updatedAt,
    };
  }
}
