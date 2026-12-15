import path from "path";
import swaggerJSDoc from "swagger-jsdoc";

// Served under the prefix the ingress already routes to service-management
export const DOCS_BASE = "/api/service/docs";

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
      title: "Fixserv API: Services",
      version: "1.0.0",
      description: [
        "The services artisans offer, their call-out fee and workmanship guarantee, the \"Add a service\" catalog and price insights.",
        "",
        "**Auth:** log in through user-management (`POST /api/admin/login`), copy `data.BearerToken`, then click **Authorize**.",
        "Browsing services, rates and price insights needs no login.",
        "",
        "**Pricing types**",
        "- `STARTING_FROM`: a fixed starting price. Clients can book it directly (order-management `POST /api/orders/create`).",
        "- `QUOTE_AFTER_INSPECTION`: no price (stored as 0). Clients post a repair request and get a quote.",
        "",
        "**Price insights** (\"Typical: ₦10k – ₦45k\") come from what other artisans charge for the same service name.",
        "A range is only shown once at least 3 artisans offer it; otherwise it is `null`.",
        "",
        "**Errors** come back in one of two shapes. The message is safe to show the user:",
        "- `{ error: \"message\" }` (service create, update, delete, get and list)",
        "- `{ errors: [{ message }] }` (everything else)",
        "",
        "Amounts are in naira (₦). Service-to-service routes are not listed here.",
      ].join("\n"),
    },
    servers: [{ url: process.env.PUBLIC_API_URL || "http://localhost:4001" }],
    tags: [
      { name: "My services", description: "Artisan: add, edit and remove the services on their profile" },
      { name: "Rates", description: "Call-out fee and the 7-day workmanship guarantee" },
      { name: "Catalog & insights", description: "\"Add a service\" suggestions and typical prices" },
      { name: "Browse", description: "Public: services, an artisan's services and rates" },
      { name: "Admin", description: "ADMIN token required" },
      { name: "Legacy", description: "Older routes. New code should use the replacement named in each one." },
    ],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
      parameters: {
        serviceId: { in: "path", name: "serviceId", required: true, schema: { type: "string" } },
        artisanId: { in: "path", name: "artisanId", required: true, schema: { type: "string" } },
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
                  message: { type: "string", example: "title is required" },
                  field: { type: "string", description: "Only on validation errors" },
                },
              },
            },
          },
        },
        SimpleError: {
          type: "object",
          properties: { error: { type: "string", example: "You already offer \"Screen replacement\" — edit it instead" } },
        },
        PricingType: { type: "string", enum: ["STARTING_FROM", "QUOTE_AFTER_INSPECTION"] },
        ServiceMode: {
          type: "string",
          enum: ["WORKSHOP_DROP_OFF", "HOME_VISIT"],
          description: "Where the artisan fixes it: at their workshop, or at the client's place",
        },
        PriceRange: {
          type: "object",
          nullable: true,
          description: "Middle half of what artisans charge, rounded to ₦500. null until at least 3 artisans offer it.",
          properties: {
            low: { type: "number", example: 10000 },
            high: { type: "number", example: 45000 },
            median: { type: "number", example: 18000 },
            sampleSize: { type: "integer", example: 12 },
          },
        },
        Service: {
          type: "object",
          properties: {
            id: { type: "string" },
            artisanId: { type: "string" },
            title: { type: "string", example: "Screen replacement" },
            description: { type: "string", example: "Original and OEM screens for most Samsung and iPhone models" },
            bio: { type: "string" },
            price: { type: "number", example: 15000, description: "Starting price. 0 for QUOTE_AFTER_INSPECTION." },
            estimatedDuration: { type: "string", example: "1-3 hours" },
            pricingType: { $ref: "#/components/schemas/PricingType" },
            serviceModes: { type: "array", items: { $ref: "#/components/schemas/ServiceMode" } },
            trade: { type: "string", example: "PHONES_LAPTOPS" },
            isActive: { type: "boolean", example: true },
            rating: { type: "number", example: 4.7 },
            reviewCount: { type: "integer", example: 23 },
            skillSet: { type: "array", items: { type: "string" } },
          },
        },
        ServiceInput: {
          type: "object",
          properties: {
            title: { type: "string", minLength: 2, maxLength: 80, example: "Screen replacement" },
            pricingType: { $ref: "#/components/schemas/PricingType" },
            price: {
              type: "number",
              maximum: 10000000,
              example: 15000,
              description: "Required for STARTING_FROM (greater than 0). Ignored for QUOTE_AFTER_INSPECTION.",
            },
            serviceModes: {
              type: "array",
              minItems: 1,
              items: { $ref: "#/components/schemas/ServiceMode" },
              example: ["WORKSHOP_DROP_OFF", "HOME_VISIT"],
            },
            trade: {
              type: "string",
              example: "PHONES_LAPTOPS",
              description: "One of the artisan's trades (\"Phones & Laptops\" or PHONES_LAPTOPS both work)",
            },
            description: { type: "string", description: "Defaults to the title" },
            bio: { type: "string" },
            estimatedDuration: { type: "string", example: "1-3 hours", description: "Defaults to \"Varies\"" },
          },
        },
        Rates: {
          type: "object",
          properties: {
            artisanId: { type: "string" },
            callOutFee: { type: "number", example: 2000, description: "Charged for a home visit, ₦0 to ₦200,000" },
            offersGuarantee: { type: "boolean", example: true },
            guaranteeDays: { type: "integer", example: 7, description: "0 when there is no guarantee" },
            updatedAt: { type: "string", format: "date-time", nullable: true },
          },
        },
      },
    },
  },
  apis: [routesGlob],
});
