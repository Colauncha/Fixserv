import mongoose from "mongoose";

const conversationSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    clientId: { type: String, required: true },
    artisanId: { type: String, required: true },
    requestId: String,
    orderId: String,
    title: { type: String, required: true },
    clientName: String,
    artisanName: String,
    counts: {
      artisanQuestions: { type: Number, default: 0 },
      clientReplies: { type: Number, default: 0 },
    },
    unread: {
      CLIENT: { type: Number, default: 0 },
      ARTISAN: { type: Number, default: 0 },
    },
    lastMessage: {
      text: String,
      senderRole: String,
      createdAt: Date,
    },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { versionKey: false },
);

// One conversation per (request, artisan) and per order
conversationSchema.index(
  { requestId: 1, artisanId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: "string" } } },
);
conversationSchema.index(
  { orderId: 1 },
  { unique: true, partialFilterExpression: { orderId: { $type: "string" } } },
);
// Inbox lists
conversationSchema.index({ clientId: 1, updatedAt: -1 });
conversationSchema.index({ artisanId: 1, updatedAt: -1 });

const chatMessageSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    conversationId: { type: String, required: true },
    senderId: { type: String, required: true },
    senderRole: { type: String, enum: ["CLIENT", "ARTISAN"], required: true },
    text: { type: String, required: true },
    masked: { type: Boolean, default: false },
    createdAt: { type: Date, required: true },
  },
  { versionKey: false },
);

chatMessageSchema.index({ conversationId: 1, createdAt: -1 });

export const ConversationModel = mongoose.model("Conversation", conversationSchema);
export const ChatMessageModel = mongoose.model("ChatMessage", chatMessageSchema);
