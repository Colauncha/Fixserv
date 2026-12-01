import { ChatMessageModel, ConversationModel } from "./models/chatModels";
import { ChatRepository } from "../../domain/repositories/chatRepository";
import {
  ChatMessage,
  ChatRole,
  Conversation,
} from "../../domain/entities/conversation";

const toConversation = (doc: any): Conversation => {
  const { _id, ...rest } = doc;
  return { id: _id, ...rest };
};

const toMessage = (doc: any): ChatMessage => {
  const { _id, ...rest } = doc;
  return { id: _id, ...rest };
};

export class ChatRepositoryImpl implements ChatRepository {
  async findById(id: string) {
    const doc = await ConversationModel.findById(id).lean();
    return doc ? toConversation(doc) : null;
  }

  async findByRequestAndArtisan(requestId: string, artisanId: string) {
    const doc = await ConversationModel.findOne({ requestId, artisanId }).lean();
    return doc ? toConversation(doc) : null;
  }

  async findByOrder(orderId: string) {
    const doc = await ConversationModel.findOne({ orderId }).lean();
    return doc ? toConversation(doc) : null;
  }

  async createIfMissing(conversation: Conversation): Promise<Conversation> {
    const { id, ...rest } = conversation;
    try {
      await ConversationModel.create({ _id: id, ...rest });
      return conversation;
    } catch (error: any) {
      // Unique index hit: someone created it a moment ago — return theirs
      if (error?.code !== 11000) throw error;
      const existing = conversation.orderId
        ? await this.findByOrder(conversation.orderId)
        : await this.findByRequestAndArtisan(conversation.requestId!, conversation.artisanId);
      if (!existing) throw error;
      return existing;
    }
  }

  async linkOrder(requestId: string, artisanId: string, orderId: string) {
    await ConversationModel.updateOne(
      { requestId, artisanId, orderId: { $exists: false } },
      { $set: { orderId, updatedAt: new Date() } },
    );
  }

  async listForUser(userId: string, role: ChatRole, page: number, limit: number) {
    const query = role === "CLIENT" ? { clientId: userId } : { artisanId: userId };
    const [docs, total] = await Promise.all([
      ConversationModel.find(query)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ConversationModel.countDocuments(query),
    ]);
    return { data: docs.map(toConversation), total };
  }

  async reserveQuestionSlot(conversationId: string, role: ChatRole, limit: number) {
    const field = role === "ARTISAN" ? "counts.artisanQuestions" : "counts.clientReplies";
    // Conditional $inc: two messages sent at once can't both squeeze past the limit
    const result = await ConversationModel.updateOne(
      { _id: conversationId, [field]: { $lt: limit } },
      { $inc: { [field]: 1 } },
    );
    return result.modifiedCount === 1;
  }

  async addMessage(message: ChatMessage, recipientRole: ChatRole) {
    const { id, ...rest } = message;
    await ChatMessageModel.create({ _id: id, ...rest });
    await ConversationModel.updateOne(
      { _id: message.conversationId },
      {
        $set: {
          lastMessage: {
            text: message.text,
            senderRole: message.senderRole,
            createdAt: message.createdAt,
          },
          updatedAt: message.createdAt,
        },
        $inc: { [`unread.${recipientRole}`]: 1 },
      },
    );
  }

  async listMessages(conversationId: string, before: Date | undefined, limit: number) {
    const query: any = { conversationId };
    if (before) query.createdAt = { $lt: before };
    const docs = await ChatMessageModel.find(query).sort({ createdAt: -1 }).limit(limit).lean();
    return docs.map(toMessage);
  }

  async markRead(conversationId: string, role: ChatRole) {
    await ConversationModel.updateOne(
      { _id: conversationId },
      { $set: { [`unread.${role}`]: 0 } },
    );
  }
}
