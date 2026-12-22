import path from "path";
import swaggerJSDoc from "swagger-jsdoc";

// Served under the prefix the ingress already routes to review-and-feedback
export const DOCS_BASE = "/api/reviews/docs";

// In dev the code runs from src (.ts); in Docker it runs from dist (.js).
const ext = __filename.endsWith(".ts") ? "ts" : "js";
const routesGlob = path
  .join(__dirname, "routes", `*.${ext}`)
  .replace(/\\/g, "/"); // glob needs forward slashes (Windows)

const star = (description: string) => ({
  type: "number",
  minimum: 1,
  maximum: 5,
  example: 5,
  description,
});

export const swaggerSpec = swaggerJSDoc({
  definition: {
    openapi: "3.0.3",
    info: {
      title: "Fixserv API: Reviews & ratings",
      version: "1.0.0",
      description: [
        "Clients rate and review the artisan after a completed order. The artisan's (and service's) star rating is the average of every published review.",
        "",
        "**Auth:** log in through user-management (`POST /api/admin/login`), copy `data.BearerToken`, then click **Authorize**.",
        "Reading an artisan's or a service's reviews needs no login.",
        "",
        "**How a review goes live**",
        "1. The client submits it (`POST /api/reviews/submitReview`). It comes back with status `pending`.",
        "2. A few seconds later it becomes `published`, the artisan's rating and review count are updated (and the service's, for catalogue orders).",
        "3. If the other services don't confirm within 15 seconds, it stays `pending` and does not count yet.",
        "",
        "**Rules**",
        "- Only the order's client can review it, only once, and only after the order is `COMPLETED`.",
        "- Stars are numbers from 1 to 5. The comment is optional (max 500 characters).",
        "- Orders made from a repair request (no catalogue service) rate the artisan only.",
        "- A client can edit their own published review. An admin can delete any review; a client only their own pending or flagged ones.",
        "",
        "**Errors** come back in one of two shapes. The message is safe to show the user:",
        "- `{ success: false, error: \"message\" }` (business rules and validation, status 400)",
        "- `{ errors: [{ message }] }` (missing token 401, wrong role 403)",
        "",
        "Service-to-service routes are not listed here.",
      ].join("\n"),
    },
    servers: [{ url: process.env.PUBLIC_API_URL || "http://localhost:4002" }],
    tags: [
      { name: "Write a review", description: "Client: rate and review a completed order, edit or delete it" },
      { name: "Read reviews", description: "Reviews of an artisan or a service" },
      { name: "Ratings", description: "Average star rating and number of reviews" },
    ],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
      parameters: {
        reviewId: { in: "path", name: "reviewId", required: true, schema: { type: "string" } },
        artisanId: { in: "path", name: "artisanId", required: true, schema: { type: "string" } },
        serviceId: {
          in: "path",
          name: "serviceId",
          required: true,
          schema: { type: "string" },
          description: "A catalogue service id. Repair-request orders use `job-request:<requestId>`.",
        },
        status: {
          in: "query",
          name: "status",
          required: false,
          schema: { type: "string", enum: ["published"] },
          description: "`published` = only live reviews (what the app should show). Leave out to get every status.",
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
            error: { type: "string", example: "You have already reviewed this order" },
          },
        },
        ReviewStatus: {
          type: "string",
          enum: ["pending", "processing", "published", "flagged"],
          description: "Only `published` reviews count in ratings and are shown with `?status=published`.",
        },
        RatingDimensions: {
          type: "object",
          description: "Optional detail stars, each 1 to 5",
          properties: {
            quality: star("Quality of the repair"),
            professionalism: star("Professionalism"),
            communication: star("Communication"),
            punctuality: star("Punctuality"),
          },
        },
        Review: {
          type: "object",
          properties: {
            id: { type: "string" },
            orderId: { type: "string" },
            artisanId: { type: "string" },
            clientId: { type: "string" },
            serviceId: { type: "string", example: "job-request:7c1e…", description: "Catalogue service id, or job-request:<id>" },
            comment: { type: "string", example: "Fixed my screen in an hour. Very professional.", description: "Empty string when no comment" },
            artisanRating: { type: "number", example: 5 },
            serviceRating: { type: "number", example: 5 },
            ratingDimensions: { $ref: "#/components/schemas/RatingDimensions" },
            moderationNotes: { type: "array", items: { type: "string" } },
            attachments: { type: "array", items: { type: "string" } },
            status: { $ref: "#/components/schemas/ReviewStatus" },
            date: { type: "string", format: "date-time" },
          },
        },
        RatingSummary: {
          type: "object",
          properties: {
            average: { type: "number", example: 4.2, description: "Average of all published reviews, 1 decimal. 0 when there are none." },
            count: { type: "integer", example: 25, description: "Number of published reviews" },
          },
        },
      },
    },
  },
  apis: [routesGlob],
});
