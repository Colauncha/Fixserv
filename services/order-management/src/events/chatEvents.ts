import { BaseEvent } from "@fixserv-colauncha/shared";

// Published on "order_events" for every chat message. notifications-service
// turns it into a push to the recipient (the app then refreshes the thread).
export class ChatMessageSentEvent extends BaseEvent {
  eventName = "ChatMessageSent";
  version = 1;
  constructor(
    public payload: {
      conversationId: string;
      messageId: string;
      senderId: string;
      senderRole: "CLIENT" | "ARTISAN";
      senderName?: string;
      recipientId: string;
      recipientRole: "CLIENT" | "ARTISAN";
      preview: string; // masked, max 100 chars
      title: string; // job title
      requestId?: string;
      orderId?: string;
    },
  ) {
    super(payload);
  }
}
