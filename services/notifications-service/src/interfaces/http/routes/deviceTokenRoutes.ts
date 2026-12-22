import { Router } from "express";
import { DeviceTokenController } from "../../controllers/deviceTokenController";
import { AuthMiddleware } from "@fixserv-colauncha/shared";
import { requireRole } from "../middlewares/accessGuards";

const router = Router();
const authMiddleware = new AuthMiddleware();

/**
 * @openapi
 * /api/notifications/token/device-token:
 *   post:
 *     tags: ["Push: devices"]
 *     summary: Register this phone for push notifications
 *     description: |
 *       Send the phone's FCM token (from the Firebase SDK) after login, and again whenever Firebase refreshes it.
 *       Safe to call on every app start.
 *
 *       A user can have several phones. If the same phone was used by another account before,
 *       it moves to the logged-in user (so pushes never go to the previous account).
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, platform]
 *             properties:
 *               token: { type: string, example: "fGx3…:APA91bH…", description: "FCM registration token" }
 *               platform: { type: string, enum: [android, ios] }
 *     responses:
 *       200:
 *         description: Registered
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SuccessMessage" }
 *             example: { success: true, message: "Device token registered" }
 *       400:
 *         description: |
 *           - "token and platform (android | ios) are required"
 *           - "platform must be android or ios"
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SimpleError" }
 *       401: { $ref: "#/components/responses/Unauthorized" }
 *   delete:
 *     tags: ["Push: devices"]
 *     summary: Stop pushes to this phone (call on logout)
 *     description: |
 *       Call it **before** clearing the login token. Only switches off the token if it belongs to the logged-in user;
 *       otherwise it does nothing (still 200).
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token]
 *             properties:
 *               token: { type: string, example: "fGx3…:APA91bH…" }
 *     responses:
 *       200:
 *         description: Removed
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SuccessMessage" }
 *             example: { success: true, message: "Device token removed" }
 *       400:
 *         description: token missing
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SimpleError" }
 *             example: { success: false, message: "token is required" }
 *       401: { $ref: "#/components/responses/Unauthorized" }
 */
// Register FCM token after login
router.post(
  "/device-token",
  authMiddleware.protect,
  DeviceTokenController.registerToken,
);

// Remove FCM token on logout
router.delete(
  "/device-token",
  authMiddleware.protect,
  DeviceTokenController.removeToken,
);

/**
 * @openapi
 * /api/notifications/token/test-push:
 *   post:
 *     tags: ["Admin"]
 *     summary: "Admin: send a test push to a user's phones"
 *     description: |
 *       For checking the Firebase setup and a phone's registration. Push only, nothing is added to the list.
 *       The push opens the `Orders` screen.
 *
 *       Returns 200 even when the user has no registered phone or Firebase rejects it: check the server logs
 *       for "Push sent to user …: X ok, Y failed".
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [userId, title, body]
 *             properties:
 *               userId: { type: string, example: "6b296105e9d1590bbec94921" }
 *               title: { type: string, example: "Test from Fixserv" }
 *               body: { type: string, example: "If you can read this, push works." }
 *     responses:
 *       200:
 *         description: Attempted
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SuccessMessage" }
 *             example: { success: true, message: "Push attempted, check server logs" }
 *       400:
 *         description: Missing fields, or Firebase isn't configured on the server
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SimpleError" }
 *             example: { success: false, message: "userId, title and body are required" }
 *       401: { $ref: "#/components/responses/Unauthorized" }
 *       403: { $ref: "#/components/responses/Forbidden" }
 */
//test
router.post(
  "/test-push",
  authMiddleware.protect,
  requireRole("ADMIN"),
  DeviceTokenController.testPush,
);

export { router as deviceTokenRouter };
