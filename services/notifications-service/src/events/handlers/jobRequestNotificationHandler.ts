import { NotificationService } from "../../application/services/notificationService";
import { PushNotificationService } from "../../infrastructure/push/pushNotificationService";

// Notifications for the mobile request → quote → booking flow and chat.
// Events come from order-management on "order_events" (see
// order-management/src/events/jobRequestEvents.ts and chatEvents.ts).
// `data.screen` tells the app which screen to open when the push is tapped.

const naira = (amount: number) => `₦${Number(amount).toLocaleString("en-NG")}`;

export class JobRequestNotificationHandler {
  constructor(private notificationService: NotificationService) {}

  // Returns true if it handled the event
  async handle(evt: any): Promise<boolean> {
    switch (evt.eventName) {
      case "JobRequestCreated":
        await this.onRequestCreated(evt.payload);
        return true;
      case "QuoteSubmitted":
        await this.onQuoteSubmitted(evt.payload);
        return true;
      case "QuoteAccepted":
        await this.onQuoteAccepted(evt.payload);
        return true;
      case "JobRequestClosed":
        await this.onRequestClosed(evt.payload);
        return true;
      case "ChatMessageSent":
        await this.onChatMessage(evt.payload);
        return true;
      default:
        return false;
    }
  }

  // → every nearby matching artisan it was sent to
  private async onRequestCreated(p: any) {
    const where = p.area ? ` · ${p.area}` : "";
    await Promise.allSettled(
      (p.artisanIds ?? []).map((artisanId: string) =>
        this.notify(
          artisanId,
          "NEW_JOB_REQUEST",
          "New request near you",
          `${p.title}${where}. Send your quote within 12 hours.`,
          { requestId: p.requestId, screen: "RequestDetail" },
        ),
      ),
    );
  }

  // → the client
  private async onQuoteSubmitted(p: any) {
    await this.notify(
      p.clientId,
      "QUOTE_RECEIVED",
      p.isEdit ? "Quote updated" : "New quote received",
      `${p.isEdit ? "An artisan updated their quote" : "An artisan sent you a quote"}: ${naira(p.total)}. It stays open for 4 hours.`,
      { requestId: p.requestId, artisanId: p.artisanId, screen: "RequestQuotes" },
    );
  }

  // → chosen artisan ("you're booked") + the others ("not selected")
  private async onQuoteAccepted(p: any) {
    await this.notify(
      p.artisanId,
      "QUOTE_ACCEPTED",
      "Your quote was accepted 🎉",
      `You're booked for ${naira(p.total)}. The money is held in SafePay. Chat is now open.`,
      { requestId: p.requestId, orderId: p.orderId, screen: "OrderDetail" },
    );
    await this.notify(
      p.clientId,
      "BOOKING_CONFIRMED",
      "Booking confirmed",
      `${naira(p.total)} is held safely until the job is done. Show your start code when the artisan arrives.`,
      { requestId: p.requestId, orderId: p.orderId, screen: "OrderDetail" },
    );
    await Promise.allSettled(
      (p.notSelectedArtisanIds ?? []).map((artisanId: string) =>
        this.notify(
          artisanId,
          "QUOTE_NOT_SELECTED",
          "Request closed",
          "The client chose another quote for this request.",
          { requestId: p.requestId, screen: "Jobs" },
          false, // in-app only — no need to buzz their phone
        ),
      ),
    );
  }

  private async onRequestClosed(p: any) {
    if (p.reason === "EXPIRED") {
      await this.notify(
        p.clientId,
        "JOB_REQUEST_CLOSED",
        "Your request expired",
        "No quote was accepted in time. You can send a new request.",
        { requestId: p.requestId, screen: "RequestDetail" },
      );
      return;
    }
    // CANCELLED by the client → tell the artisans, quietly
    await Promise.allSettled(
      (p.artisanIds ?? []).map((artisanId: string) =>
        this.notify(
          artisanId,
          "JOB_REQUEST_CLOSED",
          "Request cancelled",
          "The client cancelled this request.",
          { requestId: p.requestId, screen: "Jobs" },
          false,
        ),
      ),
    );
  }

  // Chat: push only (an in-app notification per message would flood the list)
  private async onChatMessage(p: any) {
    await this.push(
      p.recipientId,
      p.senderName || "New message",
      p.preview,
      {
        conversationId: p.conversationId,
        requestId: p.requestId ?? "",
        orderId: p.orderId ?? "",
        screen: "Chat",
      },
    );
  }

  // In-app notification (+ push unless withPush=false)
  private async notify(
    userId: string,
    type: string,
    title: string,
    message: string,
    data: Record<string, string>,
    withPush = true,
  ) {
    try {
      await this.notificationService.createNotification({ userId, type, title, message, data });
    } catch (error: any) {
      console.error(`In-app notification ${type} failed for ${userId}:`, error.message);
    }
    if (withPush) await this.push(userId, title, message, data);
  }

  // Push failures (no Firebase config, no device) must never break anything
  private async push(userId: string, title: string, body: string, data: Record<string, string>) {
    try {
      await PushNotificationService.sendToUser(userId, { title, body }, data);
    } catch (error: any) {
      console.error(`Push to ${userId} failed:`, error.message);
    }
  }
}
