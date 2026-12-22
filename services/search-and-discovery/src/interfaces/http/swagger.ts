import path from "path";
import swaggerJSDoc from "swagger-jsdoc";

// Served under the prefix the ingress already routes to search-and-discovery
export const DOCS_BASE = "/api/search/docs";

// In dev the code runs from src (.ts); in Docker it runs from dist (.js).
const ext = __filename.endsWith(".ts") ? "ts" : "js";
const routesGlob = path
  .join(__dirname, "routes", `*.${ext}`)
  .replace(/\\/g, "/"); // glob needs forward slashes (Windows)

const page = (itemRef: string) => ({
  type: "object",
  properties: {
    data: { type: "array", items: { $ref: itemRef } },
    total: { type: "integer", example: 42, description: "All matches, across every page" },
    page: { type: "integer", example: 1 },
    limit: { type: "integer", example: 20 },
    totalPages: { type: "integer", example: 3 },
  },
});

export const swaggerSpec = swaggerJSDoc({
  definition: {
    openapi: "3.0.3",
    info: {
      title: "Fixserv API: Search",
      version: "1.0.0",
      description: [
        "The search bar: find artisans and their services by keyword, with filters. No login needed.",
        "",
        "**How matching works**",
        "- Any word order; plurals and word forms match (`repairs` finds `repair`).",
        "- Artisans are matched on name, business name, skills and trades, **and** when one of their services matches. Services are matched on title, skills and description, **and** when their artisan's name or skills match. So `John` also finds John's services.",
        "- If nothing matches, it retries with the start of each word (`plumber` finds `Plumbing`, `elect` finds `Electrical`).",
        "- Best match first, then highest rating.",
        "",
        "**One call, two lists:** `data.artisans` and `data.services` are searched and paged separately with the same `page` and `limit`. Show them as two tabs or sections.",
        "",
        "Results are cached for 60 seconds, so a just-created service can take up to a minute to appear. New and edited artisans and services reach search a few seconds after they are saved.",
        "",
        "Nearby (\"within 10 km\") matching for repair requests is done by order-management, not here.",
      ].join("\n"),
    },
    servers: [{ url: process.env.PUBLIC_API_URL || "http://localhost:4003" }],
    tags: [{ name: "Search", description: "Artisans and services by keyword" }],
    components: {
      schemas: {
        SearchArtisan: {
          type: "object",
          properties: {
            _id: { type: "string", description: "The artisan's user id" },
            fullName: { type: "string", example: "Adewale Ogunleye" },
            businessName: { type: "string", example: "Ade Phone Fix" },
            location: { type: "string", example: "Yaba, Lagos" },
            rating: { type: "number", example: 4.6, description: "Average of published reviews (0 = none yet)" },
            reviewCount: { type: "integer", example: 12 },
            businessHours: {
              type: "object",
              nullable: true,
              description: "Weekly hours, `HH:MM` 24h Lagos time, or `closed`. Missing = default hours (Mon–Fri 09:00–17:00).",
              example: {
                monday: { open: "08:00", close: "18:00" },
                saturday: { open: "10:00", close: "14:00" },
                sunday: { open: "closed", close: "closed" },
              },
            },
            skillSet: { type: "array", items: { type: "string" }, example: ["Screen replacement", "Battery"] },
            categories: { type: "array", items: { type: "string" }, example: ["PHONES_LAPTOPS"] },
            offersGuarantee: { type: "boolean", description: "Shows the repair-guarantee badge" },
            callOutFee: { type: "number", example: 2000, description: "Home-visit fee in naira (0 = none)" },
          },
        },
        SearchService: {
          type: "object",
          properties: {
            _id: { type: "string", description: "The service id (use it to book)" },
            artisanId: { type: "string" },
            title: { type: "string", example: "iPhone screen replacement" },
            description: { type: "string" },
            price: { type: "number", example: 45000, description: "Naira. With pricingType QUOTE it's a starting price." },
            pricingType: { type: "string", example: "FIXED", description: "Fixed price, or \"quote after inspection\"" },
            estimatedDuration: { type: "string", example: "2 hours" },
            rating: { type: "number", example: 4.8 },
            skillSet: { type: "array", items: { type: "string" } },
            serviceModes: {
              type: "array",
              items: { type: "string", enum: ["WORKSHOP_DROP_OFF", "HOME_VISIT"] },
              description: "Where the artisan fixes it",
            },
            trade: { type: "string", example: "PHONES_LAPTOPS" },
            isActive: { type: "boolean", example: true },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
        ArtisanPage: page("#/components/schemas/SearchArtisan"),
        ServicePage: page("#/components/schemas/SearchService"),
        ErrorResponse: {
          type: "object",
          properties: {
            errors: {
              type: "array",
              items: { type: "object", properties: { message: { type: "string" } } },
            },
          },
        },
      },
    },
  },
  apis: [routesGlob],
});
