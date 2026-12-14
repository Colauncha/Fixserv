import path from "path";
import swaggerJSDoc from "swagger-jsdoc";

// Served under the prefix the ingress already routes to wallet-service
export const DOCS_BASE = "/api/wallet/docs";

// In dev the code runs from src (.ts); in Docker it runs from dist (.js).
const ext = __filename.endsWith(".ts") ? "ts" : "js";
const routesGlob = path
  .join(__dirname, "routes", `*.${ext}`)
  .replace(/\\/g, "/"); // glob needs forward slashes (Windows)

const money = (example: number, description?: string) => ({
  type: "number",
  example,
  ...(description && { description }),
});

export const swaggerSpec = swaggerJSDoc({
  definition: {
    openapi: "3.0.3",
    info: {
      title: "Fixserv API: Wallet",
      version: "1.0.0",
      description: [
        "Earnings, Fixserv wallet, SafePay, payout accounts, withdrawals, send money, Fixpoints and referrals.",
        "",
        "**Auth:** log in through user-management (`POST /api/admin/login`), copy `data.BearerToken`, then click **Authorize**.",
        "Every `/me` route acts on the logged-in user, so no user id goes in the URL.",
        "",
        "**The three balances**",
        "- **Earnings**: money released to an artisan after a job. It can be withdrawn to a bank, moved to the Fixserv wallet, or sent to someone.",
        "- **Fixserv wallet**: money for booking services. Filled by top-ups, money received from other users, Fixpoints redemptions and moves from Earnings.",
        "- **SafePay** (escrow): what a client paid for a job that isn't finished yet. Released to the artisan's Earnings (minus Fixserv's 5%) when the client confirms, or 24 hours after the artisan marks the job done.",
        "",
        "**Errors** always come back as `{ errors: [{ message, field? }] }`.",
        "",
        "Amounts are in naira (₦). Service-to-service routes are not listed here.",
      ].join("\n"),
    },
    servers: [{ url: process.env.PUBLIC_API_URL || "http://localhost:4005" }],
    tags: [
      { name: "Balances", description: "Earnings screen, SafePay, history, top-up" },
      { name: "Payout accounts", description: "Bank accounts for withdrawals (max 3, must be in the user's own name)" },
      { name: "Withdraw", description: "Earnings → bank via Paystack" },
      { name: "Send money", description: "To my Fixserv wallet, or to another Fixserv user" },
      { name: "Fixpoints & referrals", description: "500 pts = ₦1,000, redeemed in blocks of 500 into the Fixserv wallet" },
      { name: "Admin", description: "ADMIN token required" },
      { name: "Legacy", description: "Older routes kept for the web app. New code should use the replacement named in each one." },
    ],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
      parameters: {
        page: { in: "query", name: "page", schema: { type: "integer", minimum: 1, default: 1 } },
        limit: { in: "query", name: "limit", schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } },
      },
      responses: {
        BadRequest: {
          description: "Validation error or a business rule failed. The message is safe to show the user.",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } },
        },
        Unauthorized: {
          description: "Missing, invalid or expired token",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } },
        },
        Forbidden: { description: "The token's role isn't allowed on this route" },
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
                  message: { type: "string", example: "Not enough earnings. Available: ₦12,500" },
                  field: { type: "string", description: "Only on validation errors", example: "amount" },
                },
              },
            },
          },
        },
        Pagination: {
          type: "object",
          properties: {
            page: { type: "integer", example: 1 },
            limit: { type: "integer", example: 20 },
            total: { type: "integer", example: 42 },
            totalPages: { type: "integer", example: 3 },
          },
        },
        PayoutAccount: {
          type: "object",
          properties: {
            id: { type: "string", example: "6b0e2f0c-8a3c-4f0e-9a51-0f2e3c1d9b77" },
            bankName: { type: "string", example: "Guaranty Trust Bank" },
            bankCode: { type: "string", example: "058" },
            accountLast4: { type: "string", example: "4821" },
            accountName: { type: "string", example: "JOHNSON EMEKA CHUKWUDI" },
            isDefault: { type: "boolean", example: true },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        WalletTransaction: {
          type: "object",
          properties: {
            id: { type: "string" },
            type: { type: "string", enum: ["CREDIT", "DEBIT"] },
            account: { type: "string", enum: ["EARNINGS", "WALLET"], description: "Which balance it moved" },
            purpose: {
              type: "string",
              example: "TRANSFER_SENT",
              description:
                "LOCKED_ESCROW, PAYMENT_COMPLETED, PAYMENT_RECEIVED, REFUND, WITHDRAWAL_PENDING, WITHDRAWAL_COMPLETED, WITHDRAWAL_FAILED, WITHDRAWAL_REFUND, WITHDRAWAL_REVERSED, EARNINGS_TO_WALLET, TRANSFER_SENT, TRANSFER_RECEIVED, TOP_UP, ADMIN_CREDIT, ADMIN_DEBIT, BONUS, CASHBACK, FIXPOINTS_REDEMPTION",
            },
            amount: money(5000),
            reference: { type: "string", example: "P2P_3f6c1a2e-…" },
            description: { type: "string", example: "Sent to Ada Obi" },
            status: { type: "string", enum: ["PENDING", "SUCCESS", "FAILED"] },
            metadata: { type: "object", description: "e.g. counterpartyName, note, bankName" },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        Recipient: {
          type: "object",
          properties: {
            id: { type: "string" },
            name: { type: "string", example: "Ada Obi" },
            initials: { type: "string", example: "AO" },
            profilePicture: { type: "string", nullable: true },
            isArtisan: { type: "boolean", example: false },
            hint: { type: "string", description: "Masked phone or email, to tell people with the same name apart", example: "•••• 5678" },
          },
        },
        Withdrawal: {
          type: "object",
          properties: {
            id: { type: "string" },
            reference: { type: "string", example: "wd_4b1d9c0e7a2f4e3c9d8b6a5f4e3d2c1b" },
            amount: money(20000),
            status: { type: "string", enum: ["PENDING", "PROCESSING", "COMPLETED", "FAILED", "REVERSED"] },
            bankName: { type: "string", example: "Guaranty Trust Bank" },
            accountLast4: { type: "string", example: "4821" },
            accountName: { type: "string" },
            auto: { type: "boolean", description: "true = Friday auto-payout" },
            failureReason: { type: "string", nullable: true },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
      },
    },
  },
  apis: [routesGlob],
});
