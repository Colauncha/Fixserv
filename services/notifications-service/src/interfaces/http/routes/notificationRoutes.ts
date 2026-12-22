import { Router, Request, Response } from "express";
import { NotificationController } from "../../controllers/notificationController";
import { AuthMiddleware } from "@fixserv-colauncha/shared";
import { requireRole } from "../middlewares/accessGuards";
import { NotificationService } from "../../../application/services/notificationService";
import { NotificationRepositoryImpl } from "../../../infrastructure/persistence/notificationRepositoryImpl";
import { NotificationModel } from "../../../infrastructure/persistence/models/notificationModel";
import { NotificationDomainService } from "../../../application/services/notificationDomainService";
import { RedisEventBus } from "@fixserv-colauncha/shared";
import axios from "axios";

const router = Router();
const authMiddleware = new AuthMiddleware();

// Initialize dependencies
const eventBus = RedisEventBus.instance(process.env.REDIS_URL);
const notificationRepo = new NotificationRepositoryImpl();
const domainService = new NotificationDomainService();
const notificationService = new NotificationService(
  notificationRepo,
  domainService,
  eventBus,
);
const notificationController = new NotificationController(notificationService);

/**
 * @openapi
 * /api/notifications:
 *   get:
 *     tags: ["Notification list"]
 *     summary: The logged-in user's notifications (newest first)
 *     description: |
 *       Personal notifications plus broadcasts for the user's role or for everyone.
 *       Broadcasts the user deleted are left out.
 *
 *       Paging: `limit` + `offset`. Load the next page while `pagination.hasMore` is true.
 *       `pagination.total` is the number on **this** page, not overall.
 *
 *       `?status=unread` returns **all** unread notifications (no paging).
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 20, example: 20 }
 *       - in: query
 *         name: offset
 *         schema: { type: integer, default: 0, example: 0 }
 *         description: How many to skip (page 2 with limit 20 = offset 20)
 *       - in: query
 *         name: status
 *         schema: { type: string, enum: [unread] }
 *         description: Only unread ones. Leave out for all.
 *     responses:
 *       200:
 *         description: The notifications, the page info and the unread count
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: array
 *                   items: { $ref: "#/components/schemas/Notification" }
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     limit: { type: integer, example: 20 }
 *                     offset: { type: integer, example: 0 }
 *                     total: { type: integer, example: 20, description: "Number on this page" }
 *                     hasMore: { type: boolean, example: true }
 *                 meta:
 *                   type: object
 *                   properties:
 *                     unreadCount: { type: integer, example: 3 }
 *       401: { $ref: "#/components/responses/Unauthorized" }
 *       500: { $ref: "#/components/responses/ServerError" }
 */
// Get user notifications (authenticated users only)
router.get(
  "/",
  authMiddleware.protect,
  notificationController.getNotifications.bind(notificationController),
);

/**
 * @openapi
 * /api/notifications/unread-count:
 *   get:
 *     tags: ["Notification list"]
 *     summary: Number of unread notifications (for the bell and app-icon badge)
 *     description: Call it when the app opens and after a push arrives. Includes unread broadcasts.
 *     responses:
 *       200:
 *         description: The unread count
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     unreadCount: { type: integer, example: 3 }
 *                     userId: { type: string }
 *       401: { $ref: "#/components/responses/Unauthorized" }
 *       500: { $ref: "#/components/responses/ServerError" }
 */
// Get unread count
router.get(
  "/unread-count",
  authMiddleware.protect,
  notificationController.getUnreadCount.bind(notificationController),
);

/**
 * @openapi
 * /api/notifications/{notificationId}/read:
 *   patch:
 *     tags: ["Notification list"]
 *     summary: Mark one notification as read
 *     description: |
 *       Call it when the user opens the notification. Works for personal notifications and broadcasts.
 *       A broadcast is marked read only for this user.
 *
 *       Optional header `x-read-from` (e.g. `push`, `list`) says where it was opened from (analytics).
 *     parameters:
 *       - $ref: "#/components/parameters/notificationId"
 *       - in: header
 *         name: x-read-from
 *         required: false
 *         schema: { type: string, example: "list" }
 *     responses:
 *       200:
 *         description: Marked as read
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SuccessMessage" }
 *             example: { success: true, message: "Notification marked as read" }
 *       400:
 *         description: |
 *           - "Notification not found" (also for another role's broadcast)
 *           - "Unauthorized access to notification" (someone else's notification)
 *           - "Notification is already read"
 *           - "Invalid ObjectId format: …"
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SimpleError" }
 *       401: { $ref: "#/components/responses/Unauthorized" }
 */
// Mark specific notification as read
router.patch(
  "/:notificationId/read",
  authMiddleware.protect,
  notificationController.markAsRead.bind(notificationController),
);

/**
 * @openapi
 * /api/notifications/mark-all-read:
 *   patch:
 *     tags: ["Notification list"]
 *     summary: Mark all of the user's notifications as read
 *     description: Includes broadcasts (marked read for this user only). The unread count becomes 0.
 *     responses:
 *       200:
 *         description: All marked as read
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SuccessMessage" }
 *             example: { success: true, message: "All notifications marked as read" }
 *       401: { $ref: "#/components/responses/Unauthorized" }
 *       500: { $ref: "#/components/responses/ServerError" }
 */
// Mark all notifications as read
router.patch(
  "/mark-all-read",

  authMiddleware.protect,
  notificationController.markAllAsRead.bind(notificationController),
);

/**
 * @openapi
 * /api/notifications/{notificationId}:
 *   delete:
 *     tags: ["Notification list"]
 *     summary: Delete one notification from the user's list
 *     description: |
 *       A personal notification is deleted. A broadcast is only hidden for this user; others still see it.
 *     parameters:
 *       - $ref: "#/components/parameters/notificationId"
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SuccessMessage" }
 *             example: { success: true, message: "Notification deleted successfully" }
 *       400:
 *         description: |
 *           - "Notification not found"
 *           - "Unauthorized access to notification" (someone else's notification)
 *           - "Invalid ObjectId format: …"
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SimpleError" }
 *       401: { $ref: "#/components/responses/Unauthorized" }
 */
// Delete notification
router.delete(
  "/:notificationId",
  authMiddleware.protect,
  notificationController.deleteNotification.bind(notificationController),
);

/**
 * @openapi
 * /api/notifications/create:
 *   post:
 *     tags: ["Admin"]
 *     summary: "Admin: send an in-app notification to one user or a broadcast to a role"
 *     description: |
 *       Give **either** `userId` (one user) **or** `targetRole` (a broadcast). If both are sent, `targetRole` wins.
 *
 *       This adds an in-app notification only. It does **not** send a push.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [type, title, message]
 *             properties:
 *               userId: { type: string, description: "One user. Leave out for a broadcast." }
 *               targetRole: { type: string, enum: [CLIENT, ARTISAN, ADMIN, ALL], description: "Broadcast to this role, or ALL" }
 *               type: { $ref: "#/components/schemas/NotificationType" }
 *               title: { type: string, example: "Scheduled maintenance" }
 *               message: { type: string, example: "Fixserv will be unavailable on Sunday from 1am to 3am." }
 *               data: { type: object, additionalProperties: true, description: "Optional extra details, e.g. { screen: \"Wallet\" }" }
 *           examples:
 *             broadcast:
 *               summary: Everyone
 *               value: { targetRole: "ALL", type: "SYSTEM_ALERT", title: "Scheduled maintenance", message: "Fixserv will be unavailable on Sunday from 1am to 3am." }
 *             artisans:
 *               summary: All artisans
 *               value: { targetRole: "ARTISAN", type: "SYSTEM_ALERT", title: "New: workshop verification", message: "Get your workshop verified to show Drop-off on your profile.", data: { screen: "Verification" } }
 *             oneUser:
 *               summary: One user
 *               value: { userId: "6b296105e9d1590bbec94921", type: "SYSTEM_ALERT", title: "Your payout is delayed", message: "Your bank is slow today. It will arrive by tomorrow." }
 *     responses:
 *       201:
 *         description: Created
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SuccessMessage" }
 *             example: { success: true, message: "Notification created successfully" }
 *       400:
 *         description: Neither userId nor targetRole given
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/SimpleError" }
 *             example: { success: false, message: "Either userId or targetRole must be provided" }
 *       401: { $ref: "#/components/responses/Unauthorized" }
 *       403: { $ref: "#/components/responses/Forbidden" }
 *       500:
 *         description: "Failed, e.g. an unknown `type` (the `error` field says: Invalid notification type …)"
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: false }
 *                 message: { type: string, example: "Failed to create notification" }
 *                 error: { type: string, example: "Invalid notification type: PROMO" }
 */
// Create notification (Admin only)
router.post(
  "/create",
  authMiddleware.protect,
  requireRole("ADMIN"),
  notificationController.createNotification.bind(notificationController),
);

export { router as notificationRouter };
