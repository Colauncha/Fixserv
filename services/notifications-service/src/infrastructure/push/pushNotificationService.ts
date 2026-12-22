// Sends FCM push notifications to one or many device tokens.
import { getMessaging, type Message } from "firebase-admin/messaging";
import { getFirebaseApp } from "./firebaseAdmin";
import { DeviceTokenModel } from "../persistence/models/deviceTokenModel";

// FCM only accepts string values in `data`. A number, boolean or undefined
// makes FCM reject that message ("messaging/invalid-payload") — silently,
// as a failed send. So: drop empty values, turn everything else into text.
export function toPushData(
  data?: Record<string, unknown>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value === undefined || value === null) continue;
    out[key] =
      typeof value === "string"
        ? value
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value);
  }
  return out;
}

export class PushNotificationService {
  static async sendToUser(
    userId: string,
    notification: { title: string; body: string },
    data?: Record<string, unknown>,
  ): Promise<void> {
    const tokens = await DeviceTokenModel.find({
      userId,
      isActive: true,
    }).lean();

    if (tokens.length === 0) return; // user has no registered device — silent skip

    const app = getFirebaseApp();
    const messaging = getMessaging(app);
    const pushData = toPushData(data);

    const messages: Message[] = tokens.map((t) => ({
      token: t.token,
      notification: {
        title: notification.title,
        body: notification.body,
      },
      data: pushData,
      android: {
        priority: "high",
        notification: { sound: "default" },
      },
      // No fixed badge number here: the app sets the badge from
      // GET /api/notifications/unread-count.
      apns: {
        payload: { aps: { sound: "default" } },
      },
    }));

    // sendEach sends to each token independently and never throws on partial failure
    const response = await messaging.sendEach(messages);

    // Clean up stale tokens that FCM rejected
    const staleTokens: string[] = [];
    response.responses.forEach((res, i) => {
      if (res.success) return;
      const code = res.error?.code;
      if (
        code === "messaging/registration-token-not-registered" ||
        code === "messaging/invalid-registration-token"
      ) {
        staleTokens.push(tokens[i].token);
      } else {
        console.error(
          `Push to user ${userId} (${tokens[i].platform}) failed: ${code} ${res.error?.message}`,
        );
      }
    });

    if (staleTokens.length > 0) {
      await DeviceTokenModel.updateMany(
        { token: { $in: staleTokens } },
        { isActive: false },
      );
      console.log(`Deactivated ${staleTokens.length} stale FCM token(s)`);
    }

    console.log(
      `Push sent to user ${userId}: ${response.successCount} ok, ${response.failureCount} failed`,
    );
  }
}
