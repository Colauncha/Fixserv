import { Request, Response } from "express";
import { DeviceTokenModel } from "../../infrastructure/persistence/models/deviceTokenModel";
import { PushNotificationService } from "../../infrastructure/push/pushNotificationService";

export class DeviceTokenController {
  // POST /api/notifications/device-token
  static async registerToken(req: Request, res: Response) {
    try {
      const userId = req.currentUser!.id;
      const { token, platform } = req.body;

      if (!token || typeof token !== "string" || !platform) {
        return res.status(400).json({
          success: false,
          message: "token and platform (android | ios) are required",
        });
      }

      if (!["android", "ios"].includes(platform)) {
        return res.status(400).json({
          success: false,
          message: "platform must be android or ios",
        });
      }

      // Upsert: if token exists update it, otherwise create it
      // This handles app reinstalls (same user, same token refreshed by FCM)
      await DeviceTokenModel.findOneAndUpdate(
        { token },
        {
          userId,
          token,
          platform,
          isActive: true,
          updatedAt: new Date(),
        },
        { upsert: true, new: true },
      );

      console.log(
        `✅ Device token registered for user ${userId} (${platform})`,
      );

      res.status(200).json({
        success: true,
        message: "Device token registered",
      });
    } catch (error: any) {
      res.status(400).json({ success: false, message: error.message });
    }
  }

  // DELETE /api/notifications/device-token
  // Called on logout so we stop pushing to this device
  static async removeToken(req: Request, res: Response) {
    try {
      const userId = req.currentUser!.id;
      const { token } = req.body;

      if (!token || typeof token !== "string") {
        return res.status(400).json({
          success: false,
          message: "token is required",
        });
      }

      // Only the user who owns this device can switch it off
      await DeviceTokenModel.findOneAndUpdate(
        { token, userId },
        { isActive: false },
      );

      res.status(200).json({
        success: true,
        message: "Device token removed",
      });
    } catch (error: any) {
      res.status(400).json({ success: false, message: error.message });
    }
  }

  static async testPush(req: Request, res: Response) {
    try {
      const { userId, title, body } = req.body;
      if (!userId || !title || !body) {
        return res.status(400).json({
          success: false,
          message: "userId, title and body are required",
        });
      }
      await PushNotificationService.sendToUser(
        userId,
        { title, body },
        { screen: "Orders" },
      );
      res
        .status(200)
        .json({ success: true, message: "Push attempted, check server logs" });
    } catch (error: any) {
      res.status(400).json({ success: false, message: error.message });
    }
  }
}
