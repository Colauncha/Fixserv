import { NotificationService } from "./notificationService";
import { PushNotificationService } from "../../infrastructure/push/pushNotificationService";

// One way to tell a user something: an in-app notification and (by default)
// a push to their phone. The two are independent — if one fails the other
// still goes out — and nothing here ever throws, so one failure can never
// stop the rest of an event handler (other users, emails).

export interface NotifyInput {
  userId: string | undefined;
  type: string;
  title: string;
  message: string;
  // Stored with the in-app notification only
  data?: Record<string, unknown>;
  // Where the app opens when tapped: { screen, orderId, ... }.
  // Sent in the push AND saved in the in-app notification's data.
  link?: Record<string, string | undefined>;
  // true (default) = push with the same title/message.
  // false = in-app only. { title, body } = push with different (shorter) text.
  push?: boolean | { title?: string; body?: string };
}

export class UserNotifier {
  constructor(private notificationService: NotificationService) {}

  async notify(input: NotifyInput): Promise<void> {
    const {
      userId,
      type,
      title,
      message,
      data = {},
      link = {},
      push = true,
    } = input;
    if (!userId) {
      console.error(`Notification ${type} skipped: no userId`);
      return;
    }

    const cleanLink = Object.fromEntries(
      Object.entries(link).filter(
        ([, v]) => v !== undefined && v !== null && v !== "",
      ),
    ) as Record<string, string>;

    try {
      await this.notificationService.createNotification({
        userId,
        type,
        title,
        message,
        data: { ...data, ...cleanLink },
      });
    } catch (error: any) {
      console.error(
        `In-app notification ${type} failed for ${userId}:`,
        error.message,
      );
    }

    if (push === false) return;
    const pushText = typeof push === "object" ? push : {};
    await this.push(userId, pushText.title ?? title, pushText.body ?? message, {
      type,
      ...cleanLink,
    });
  }

  // Push only (e.g. chat messages). Failures (no Firebase config, no device) never throw.
  async push(
    userId: string | undefined,
    title: string,
    body: string,
    data: Record<string, unknown> = {},
  ): Promise<void> {
    if (!userId) return;
    try {
      await PushNotificationService.sendToUser(userId, { title, body }, data);
    } catch (error: any) {
      console.error(`Push to ${userId} failed:`, error.message);
    }
  }
}
