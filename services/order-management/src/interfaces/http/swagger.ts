import path from "path";
import swaggerJSDoc from "swagger-jsdoc";

// Served under the prefix the ingress already routes to order-management
export const DOCS_BASE = "/api/orders/docs";

// In dev the code runs from src (.ts); in Docker it runs from dist (.js).
const ext = __filename.endsWith(".ts") ? "ts" : "js";
const routesGlob = path
  .join(__dirname, "routes", `*.${ext}`)
  .replace(/\\/g, "/"); // glob needs forward slashes (Windows)

const errorBody = { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } };

export const swaggerSpec = swaggerJSDoc({
  definition: {
    openapi: "3.0.3",
    info: {
      title: "Fixserv API: Orders",
      version: "1.0.0",
      description: [
        "Repair requests and quotes, bookings (orders), the 4-digit start code, chat, and admin order tools.",
        "",
        "**Auth:** log in through user-management (`POST /api/admin/login`), copy `data.BearerToken`, then click **Authorize**.",
        "The token's role decides the side: CLIENT routes need a client token, ARTISAN routes an artisan token.",
        "A user with both profiles switches with `POST /api/admin/switch-role`.",
        "",
        "**Two ways to book**",
        "1. **Repair request (main flow):** the client posts a request, nearby matching artisans quote, and the client accepts one quote.",
        "   Accepting creates the order with status `ACCEPTED`, locks the money in SafePay and returns the start code.",
        "2. **Direct booking:** the client books a fixed-price service (`POST /create`, or `/draft` then `/confirm`).",
        "   The money is locked straight away, and the artisan has 24 hours to accept or reject.",
        "",
        "**Order lifecycle**",
        "`PENDING_ARTISAN_RESPONSE` → `ACCEPTED` → `IN_PROGRESS` (artisan enters the client's start code) → `WORK_COMPLETED` →",
        "`COMPLETED` (client confirms with release-payment, or automatically 24 hours after `WORK_COMPLETED`).",
        "Side exits: `REJECTED` (artisan), `CANCELLED` (client, before work starts; refunded), `DISPUTED` (admin resolves).",
        "",
        "**Errors** come back in one of two shapes. The message is safe to show the user:",
        "- `{ errors: [{ message, field? }] }` (most routes)",
        "- `{ error: \"message\" }` (some order actions; each route says which)",
        "",
        "Amounts are in naira (₦). Service-to-service routes are not listed here.",
      ].join("\n"),
    },
    servers: [{ url: process.env.PUBLIC_API_URL || "http://localhost:4004" }],
    tags: [
      { name: "Requests: client", description: "Post a repair request, compare quotes, book one" },
      { name: "Requests: artisan", description: "Incoming requests (Requested / Quoted tabs), send or edit a quote, decline" },
      { name: "Orders: client", description: "Direct booking, start code, confirm the job, cancel, my orders" },
      { name: "Orders: artisan", description: "Accept or reject a direct booking, start and finish the job, my orders" },
      { name: "Orders", description: "Used by both sides" },
      { name: "Chat", description: "Questions before quoting, then the job chat. Phone numbers, emails and links are masked." },
      { name: "Admin", description: "ADMIN token required" },
    ],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
      parameters: {
        orderId: { in: "path", name: "orderId", required: true, schema: { type: "string", format: "uuid" } },
        requestId: { in: "path", name: "id", required: true, schema: { type: "string" }, description: "Request id" },
        page: { in: "query", name: "page", schema: { type: "integer", minimum: 1, default: 1 } },
        limit: { in: "query", name: "limit", schema: { type: "integer", minimum: 1, maximum: 50, default: 20 } },
        orderStatusFilter: {
          in: "query",
          name: "status",
          schema: { $ref: "#/components/schemas/OrderStatus" },
          description: "Leave out for all orders",
        },
      },
      responses: {
        BadRequest: { description: "Validation error or a business rule failed", content: errorBody },
        Unauthorized: { description: "Missing, invalid or expired token", content: errorBody },
        Forbidden: { description: "The token's role isn't allowed on this route" },
        SimpleError: {
          description: "Business rule failed (this route uses the `{ error }` shape)",
          content: { "application/json": { schema: { $ref: "#/components/schemas/SimpleError" } } },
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
                properties: {
                  message: { type: "string", example: "Order not found" },
                  field: { type: "string", description: "Only on validation errors" },
                },
              },
            },
          },
        },
        SimpleError: {
          type: "object",
          properties: { error: { type: "string", example: "Response deadline has passed" } },
        },
        OrderStatus: {
          type: "string",
          enum: [
            "PENDING_ARTISAN_RESPONSE",
            "ACCEPTED",
            "REJECTED",
            "IN_PROGRESS",
            "WORK_COMPLETED",
            "COMPLETED",
            "CANCELLED",
            "DISPUTED",
          ],
        },
        UploadedProduct: {
          type: "object",
          description: "A device photo the client uploaded (user-management upload routes)",
          properties: {
            id: { type: "string" },
            imageUrl: { type: "string" },
            description: { type: "string", example: "Cracked screen, touch still works" },
            objectName: { type: "string" },
            uploadedAt: { type: "string", format: "date-time" },
          },
        },
        Order: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            clientId: { type: "string" },
            artisanId: { type: "string" },
            serviceId: { type: "string" },
            price: { type: "number", example: 15000, description: "What the client pays (held in SafePay)" },
            clientAddress: { type: "object", description: "The client's delivery address" },
            status: { $ref: "#/components/schemas/OrderStatus" },
            escrowStatus: { type: "string", enum: ["NOT_PAID", "IN_ESCROW", "RELEASED", "DISPUTED"] },
            deviceType: { type: "string", example: "Phone" },
            deviceBrand: { type: "string", example: "Samsung" },
            deviceModel: { type: "string", example: "Galaxy A54" },
            serviceRequired: { type: "string", example: "Screen replacement" },
            uploadedProducts: { type: "array", items: { $ref: "#/components/schemas/UploadedProduct" } },
            artisanResponse: {
              type: "object",
              nullable: true,
              properties: {
                status: { type: "string", enum: ["ACCEPTED", "REJECTED"] },
                respondedAt: { type: "string", format: "date-time" },
                rejectionReason: { $ref: "#/components/schemas/RejectionReason" },
                rejectionNote: { type: "string" },
                estimatedCompletionDate: { type: "string", format: "date-time" },
              },
            },
            artisanResponseDeadline: { type: "string", format: "date-time", description: "24 hours after a direct booking" },
            statusHistory: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  status: { $ref: "#/components/schemas/OrderStatus" },
                  timestamp: { type: "string", format: "date-time" },
                  note: { type: "string" },
                },
              },
            },
            createdAt: { type: "string", format: "date-time" },
            completedAt: { type: "string", format: "date-time", nullable: true },
          },
        },
        OrderList: {
          type: "object",
          properties: {
            totalOrders: { type: "integer", example: 4 },
            status: { type: "string", example: "all" },
            orders: { type: "array", items: { $ref: "#/components/schemas/Order" } },
          },
        },
        RejectionReason: {
          type: "string",
          enum: ["TOO_BUSY", "INSUFFICIENT_INFORMATION", "OUT_OF_SERVICE_AREA", "PRICE_TOO_LOW", "OTHER"],
        },
        RepairDuration: {
          type: "string",
          enum: ["UNDER_1_HOUR", "1_3_HOURS", "SAME_DAY", "2_PLUS_DAYS"],
        },
        ServiceMode: { type: "string", enum: ["WORKSHOP_DROP_OFF", "HOME_VISIT"] },
        QuoteInput: {
          type: "object",
          required: ["items", "duration"],
          properties: {
            items: {
              type: "array",
              minItems: 1,
              maxItems: 10,
              items: {
                type: "object",
                required: ["label", "amount"],
                properties: {
                  label: { type: "string", maxLength: 80, example: "Screen (original)" },
                  amount: { type: "number", example: 12000 },
                },
              },
            },
            duration: { $ref: "#/components/schemas/RepairDuration" },
            note: { type: "string", maxLength: 500, example: "I have the part in stock" },
          },
          example: {
            items: [
              { label: "Screen (original)", amount: 12000 },
              { label: "Labour", amount: 3000 },
            ],
            duration: "1_3_HOURS",
            note: "I have the part in stock",
          },
        },
        QuoteLineItems: {
          type: "array",
          items: {
            type: "object",
            properties: { label: { type: "string" }, amount: { type: "number" } },
          },
        },
        RequestForClient: {
          type: "object",
          description: "A repair request as its client sees it. Quotes are sorted cheapest first.",
          properties: {
            id: { type: "string" },
            status: { type: "string", enum: ["OPEN", "BOOKING", "BOOKED", "CANCELLED", "EXPIRED"] },
            title: { type: "string", example: "iPhone 12 Pro screen cracked" },
            description: { type: "string" },
            deviceType: { type: "string", example: "Phone" },
            deviceBrand: { type: "string", example: "Apple" },
            deviceModel: { type: "string", example: "iPhone 12 Pro" },
            product: { $ref: "#/components/schemas/UploadedProduct" },
            serviceMode: { $ref: "#/components/schemas/ServiceMode" },
            preferredWindow: {
              type: "object",
              properties: { start: { type: "string", format: "date-time" }, end: { type: "string", format: "date-time" } },
            },
            budget: { type: "number", example: 20000 },
            location: {
              type: "object",
              properties: { latitude: { type: "number" }, longitude: { type: "number" }, area: { type: "string", example: "Yaba" } },
            },
            sentToCount: { type: "integer", example: 6, description: "How many artisans got the request" },
            quoteCount: { type: "integer", example: 2 },
            quotes: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  artisanId: { type: "string" },
                  artisanName: { type: "string", example: "Emeka Gadget Clinic" },
                  artisanRating: { type: "number", example: 4.8 },
                  distanceKm: { type: "number", example: 2.4 },
                  status: { type: "string", enum: ["QUOTED", "BOOKED"] },
                  items: { $ref: "#/components/schemas/QuoteLineItems" },
                  duration: { $ref: "#/components/schemas/RepairDuration" },
                  note: { type: "string" },
                  total: { type: "number", example: 15000, description: "What the client pays" },
                  guaranteeDays: { type: "integer", example: 7, description: "0 = no workmanship guarantee" },
                  sentAt: { type: "string", format: "date-time" },
                  expiresAt: { type: "string", format: "date-time" },
                  expiresInSeconds: { type: "integer", example: 12600, description: "A quote is valid for 4 hours" },
                },
              },
            },
            respondBy: { type: "string", format: "date-time", description: "Artisans have 12 hours to quote" },
            respondInSeconds: { type: "integer", example: 40000 },
            orderId: { type: "string", description: "Only once BOOKED" },
            acceptedArtisanId: { type: "string", description: "Only once BOOKED" },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        RequestForArtisan: {
          type: "object",
          description:
            "A repair request as one artisan sees it. Other artisans' quotes and the client's exact location are never shown.",
          properties: {
            id: { type: "string" },
            requestStatus: { type: "string", enum: ["OPEN", "BOOKING", "BOOKED", "CANCELLED", "EXPIRED"] },
            myStatus: {
              type: "string",
              enum: ["REQUESTED", "QUOTED", "DECLINED", "QUOTE_WITHDRAWN", "QUOTE_REJECTED", "QUOTE_EXPIRED", "BOOKED", "NOT_SELECTED", "EXPIRED"],
            },
            title: { type: "string", example: "iPhone 12 Pro screen cracked" },
            description: { type: "string" },
            deviceType: { type: "string" },
            deviceBrand: { type: "string" },
            deviceModel: { type: "string" },
            product: { $ref: "#/components/schemas/UploadedProduct" },
            serviceMode: { $ref: "#/components/schemas/ServiceMode" },
            preferredWindow: { type: "object" },
            budget: { type: "number", example: 20000 },
            client: {
              type: "object",
              properties: { id: { type: "string" }, name: { type: "string", example: "Tunde A." } },
            },
            area: { type: "string", example: "Yaba" },
            distanceKm: { type: "number", example: 2.4 },
            respondBy: { type: "string", format: "date-time" },
            respondInSeconds: { type: "integer" },
            myQuote: {
              type: "object",
              nullable: true,
              properties: {
                id: { type: "string" },
                items: { $ref: "#/components/schemas/QuoteLineItems" },
                duration: { $ref: "#/components/schemas/RepairDuration" },
                note: { type: "string" },
                total: { type: "number", example: 15000 },
                commissionRate: { type: "number", example: 0.05 },
                commission: { type: "number", example: 750 },
                artisanReceives: { type: "number", example: 14250 },
                guaranteeDays: { type: "integer", example: 7 },
                sentAt: { type: "string", format: "date-time" },
                expiresAt: { type: "string", format: "date-time" },
                expiresInSeconds: { type: "integer" },
              },
            },
            orderId: { type: "string", description: "Only when myStatus is BOOKED" },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        RequestPage: {
          type: "object",
          properties: {
            total: { type: "integer", example: 3 },
            page: { type: "integer", example: 1 },
            limit: { type: "integer", example: 20 },
            totalPages: { type: "integer", example: 1 },
          },
        },
        Conversation: {
          type: "object",
          properties: {
            id: { type: "string" },
            title: { type: "string", example: "iPhone 12 Pro screen cracked" },
            requestId: { type: "string", nullable: true },
            orderId: { type: "string", nullable: true },
            otherParty: {
              type: "object",
              properties: {
                id: { type: "string" },
                name: { type: "string", example: "Emeka Gadget Clinic" },
                role: { type: "string", enum: ["CLIENT", "ARTISAN"] },
              },
            },
            lastMessage: {
              type: "object",
              nullable: true,
              properties: {
                text: { type: "string" },
                senderRole: { type: "string", enum: ["CLIENT", "ARTISAN"] },
                createdAt: { type: "string", format: "date-time" },
              },
            },
            unreadCount: { type: "integer", example: 2 },
            phase: {
              type: "string",
              enum: ["QUESTIONS", "JOB", "CLOSED"],
              description:
                "QUESTIONS: before booking, the artisan may ask up to 3 questions. JOB: after booking, until 7 days after the job ends. CLOSED: read-only.",
            },
            canSend: { type: "boolean", example: true },
            reason: { type: "string", description: "Why sending is blocked, for the banner", example: "You've used all 3 questions — send your quote" },
            closesAt: { type: "string", format: "date-time", description: "When the job chat becomes read-only" },
            questionsUsed: { type: "integer", example: 1 },
            questionsLimit: { type: "integer", example: 3 },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
        ChatMessage: {
          type: "object",
          properties: {
            id: { type: "string" },
            conversationId: { type: "string" },
            senderId: { type: "string" },
            senderRole: { type: "string", enum: ["CLIENT", "ARTISAN"] },
            text: { type: "string", example: "Is the touch still working? Call me on 0803 ••• ••••" },
            masked: { type: "boolean", description: "true when a phone number, email or link was hidden" },
            createdAt: { type: "string", format: "date-time" },
          },
        },
      },
    },
  },
  apis: [routesGlob],
});
