import {
  ChatMessage,
  ChatRole,
  Conversation,
} from "../entities/conversation";

export interface ChatRepository {
  findById(id: string): Promise<Conversation | null>;
  findByRequestAndArtisan(requestId: string, artisanId: string): Promise<Conversation | null>;
  findByOrder(orderId: string): Promise<Conversation | null>;

  // Creates if missing (unique per request+artisan / per order). Safe to call
  // twice at the same time — returns the existing one.
  createIfMissing(conversation: Conversation): Promise<Conversation>;

  linkOrder(requestId: string, artisanId: string, orderId: string): Promise<void>;

  listForUser(
    userId: string,
    role: ChatRole,
    page: number,
    limit: number,
  ): Promise<{ data: Conversation[]; total: number }>;

  // Atomically counts a message against the QUESTIONS-phase limit.
  // Returns false if the limit is already reached (no change made).
  reserveQuestionSlot(
    conversationId: string,
    role: ChatRole,
    limit: number,
  ): Promise<boolean>;

  addMessage(message: ChatMessage, recipientRole: ChatRole): Promise<void>;

  // Newest first; pass `before` (a createdAt) to page back through history
  listMessages(conversationId: string, before: Date | undefined, limit: number): Promise<ChatMessage[]>;

  markRead(conversationId: string, role: ChatRole): Promise<void>;
}
