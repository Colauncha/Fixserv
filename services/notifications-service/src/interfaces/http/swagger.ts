import path from "path";
import swaggerJSDoc from "swagger-jsdoc";

// Served under the prefix the ingress already routes to notifications-service
export const DOCS_BASE = "/api/notifications/docs";

// In dev the code runs from src (.ts); in Docker it runs from dist (.js).
const ext = __filename.endsWith(".ts") ? "ts" : "js";
const routesGlob = path
  .join(__dirname, "routes", `*.${ext}`)
  .replace(/\\/g, "/"); // glob needs forward slashes (Windows)

export const NOTIFICATION_TYPES = [
  "USER_CREATED",
  "REVIEW_CREATED",
  "REVIEW_PUBLISHED",
  "BOOKING_CONFIRMED",
  "BOOKING_CANCELLED",
  "PAYMENT_PROCESSED",
  "SERVICE_CREATED",
  "WALLET_TOPUP",
  "SYSTEM_ALERT",
  "ORDER_ACCEPTED",
  "ORDER_REJECTED",
  "NEW_ORDER_REQUEST",
  "WORK_STARTED",
  "WORK_COMPLETED",
  "PAYMENT_RELEASED",
  "ORDER_CANCELLED",
  "WALLET_WITHDRAWAL",
  "FIXPOINTS_AWARDED",
  "CERTIFICATE_APPROVED",
  "CERTIFICATE_REJECTED",
  "ACCOUNT_SUSPENDED",
  "ACCOUNT_UNSUSPENDED",
  "NEW_JOB_REQUEST",
  "QUOTE_RECEIVED",
  "QUOTE_ACCEPTED",
  "QUOTE_NOT_SELECTED",
  "JOB_REQUEST_CLOSED",
];

const SCREENS = [
  "OrderDetail",
  "Orders",
  "Wallet",
  "RequestDetail",
  "RequestQuotes",
  "Jobs",
  "Chat",
  "Verification",
  "Reviews",
  "Fixpoints",
];

export const swaggerSpec = swaggerJSDoc({
  definition: {
    openapi: "3.0.3",
    info: {
      title: "Fixserv API: Notifications & push",
      version: "1.0.0",
      description: [
        "The in-app notification list (the bell), the unread badge, and registering phones for push notifications.",
        "",
        "**Auth:** log in through user-management (`POST /api/admin/login`), copy `data.BearerToken`, then click **Authorize**. Every route needs a login.",
        "",
        "**Where notifications come from:** the other services (orders, quotes, chat, wallet, reviews, verification, Fixpoints) send events, and this service turns them into an in-app notification and, for most of them, a push to the user's phones. There is no route to create them from the app.",
        "",
        "**Push notifications (Firebase Cloud Messaging)**",
        "1. After login, get the phone's FCM token from the Firebase SDK and send it to `POST /api/notifications/token/device-token`.",
        "2. Send it again whenever Firebase gives the app a new token (token refresh). Sending the same token twice is fine.",
        "3. On logout, call `DELETE /api/notifications/token/device-token` **before** clearing the login token, so the phone stops getting this user's pushes.",
        "",
        "Every push carries a `data` object. All its values are strings:",
        "- `type`: one of the notification types below",
        `- \`screen\`: which screen to open when tapped: ${SCREENS.map((s) => `\`${s}\``).join(", ")}. Open the notification list for any value the app doesn't know.`,
        "- the ids that screen needs, when there are any: `orderId`, `requestId`, `reviewId`, `conversationId`, `artisanId`",
        "",
        "The same `screen` and ids are also saved in each in-app notification's `data`, so tapping it in the list can open the same screen.",
        "Chat messages are push only: they don't appear in the list.",
        "",
        "**Badge:** pushes don't set the app-icon badge. Use `GET /api/notifications/unread-count` (on app open and after each push) to set it.",
        "",
        "**Broadcasts:** an admin can send one notification to a whole role (`CLIENT`, `ARTISAN`, `ADMIN`) or to `ALL`. It shows in each user's list like any other. Reading or deleting it only affects that user.",
        "",
        "**Errors** come back in one of two shapes. The message is safe to show the user:",
        "- `{ success: false, message: \"...\" }` from this service (400, 500)",
        "- `{ errors: [{ message }] }` (missing token 401, wrong role 403)",
        "",
        "Service-to-service traffic is not listed here.",
      ].join("\n"),
    },
    servers: [{ url: process.env.PUBLIC_API_URL || "http://localhost:4006" }],
    tags: [
      { name: "Notification list", description: "The user's in-app notifications and unread count" },
      { name: "Push: devices", description: "Register or remove the phone that gets push notifications" },
      { name: "Admin", description: "Admin only: broadcasts and a test push" },
    ],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
      parameters: {
        notificationId: {
          in: "path",
          name: "notificationId",
          required: true,
          schema: { type: "string", example: "6b296107e9d1590bbec94938" },
          description: "The notification's `id` from the list",
        },
      },
      responses: {
        BadRequest: {
          description: "Validation error or a rule failed",
          content: { "application/json": { schema: { $ref: "#/components/schemas/SimpleError" } } },
        },
        Unauthorized: {
          description: "Missing, invalid or expired token",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } },
        },
        Forbidden: {
          description: "The token's role isn't allowed on this route",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } },
        },
        ServerError: {
          description: "Unexpected error",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  success: { type: "boolean", example: false },
                  message: { type: "string", example: "Failed to fetch notifications" },
                  error: { type: "string" },
                },
              },
            },
          },
        },
      },
      schemas: {
        ErrorResponse: {
          type: "object",
          properties: {
            errors: {
              type: "array",
              items: {
                type: "object",
                properties: { message: { type: "string", example: "Not Authorized" } },
              },
            },
          },
        },
        SimpleError: {
          type: "object",
          properties: {
            success: { type: "boolean", example: false },
            message: { type: "string", example: "Notification not found" },
          },
        },
        SuccessMessage: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            message: { type: "string" },
          },
        },
        NotificationType: {
          type: "string",
          enum: NOTIFICATION_TYPES,
          example: "NEW_ORDER_REQUEST",
        },
        Notification: {
          type: "object",
          properties: {
            id: { type: "string", example: "6b296107e9d1590bbec94938" },
            userId: {
              type: "string",
              nullable: true,
              description: "The user it was sent to. Empty for broadcasts.",
            },
            type: { $ref: "#/components/schemas/NotificationType" },
            title: { type: "string", example: "New Order Request" },
            message: {
              type: "string",
              example: "A client has requested your service: Screen repair. Device: Tecno Camon 20 (phone). Issue: cracked screen. Price: ₦15,000. Please accept or reject this order.",
            },
            data: {
              type: "object",
              additionalProperties: true,
              description: "Extra details. Depends on `type`. Includes `screen` and ids (e.g. `orderId`) when the notification opens a screen.",
              example: {
                screen: "OrderDetail",
                orderId: "6b29610ae9d1590bbec9498a",
                clientId: "6b296105e9d1590bbec94921",
                serviceTitle: "Screen repair",
                price: 15000,
                actionRequired: true,
                actions: ["ACCEPT", "REJECT"],
              },
            },
            status: { type: "string", enum: ["unread", "read"] },
            createdAt: { type: "string", format: "date-time" },
            readAt: { type: "string", format: "date-time", nullable: true },
          },
        },
      },
    },
    security: [{ bearerAuth: [] }],
  },
  apis: [routesGlob],
});
