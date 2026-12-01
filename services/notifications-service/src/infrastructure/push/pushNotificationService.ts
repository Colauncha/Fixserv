// Sends FCM push notifications to one or many device tokens.
import { getMessaging, type Message } from "firebase-admin/messaging";
import { getFirebaseApp } from "./firebaseAdmin";
import { DeviceTokenModel } from "../persistence/models/deviceTokenModel";

export class PushNotificationService {
  static async sendToUser(
    userId: string,
    notification: { title: string; body: string },
    data?: Record<string, string>,
  ): Promise<void> {
    const tokens = await DeviceTokenModel.find({
      userId,
      isActive: true,
    }).lean();

    if (tokens.length === 0) return; // user has no registered device — silent skip

    const app = getFirebaseApp();
    const messaging = getMessaging(app);

    const messages: Message[] = tokens.map((t) => ({
      token: t.token,
      notification: {
        title: notification.title,
        body: notification.body,
      },
      data: data ?? {},
      android: {
        priority: "high",
        notification: { sound: "default" },
      },
      apns: {
        payload: { aps: { sound: "default", badge: 1 } },
      },
    }));

    // sendEach sends to each token independently and never throws on partial failure
    const response = await messaging.sendEach(messages);

    // Clean up stale tokens that FCM rejected
    const staleTokens: string[] = [];
    response.responses.forEach((res, i) => {
      if (
        !res.success &&
        (res.error?.code === "messaging/registration-token-not-registered" ||
          res.error?.code === "messaging/invalid-registration-token")
      ) {
        staleTokens.push(tokens[i].token);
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
