import path from "path";
import swaggerJSDoc from "swagger-jsdoc";

// Each service mounts docs under a prefix the gateway already routes to it
export const DOCS_BASE = "/api/users/docs";

// In dev the code runs from src (.ts); in Docker it runs from dist (.js).
// __dirname + this extension picks the right files in both cases.
const ext = __filename.endsWith(".ts") ? "ts" : "js";
const routesGlob = path
  .join(__dirname, "routes", `*.${ext}`)
  .replace(/\\/g, "/"); // glob needs forward slashes (Windows)

export const swaggerSpec = swaggerJSDoc({
  definition: {
    openapi: "3.0.3",
    info: {
      title: "Fixserv API: User Management",
      version: "1.0.0",
      description:
        "Auth, profiles, certificates, referrals and newsletter. " +
        "Log in, copy `data.BearerToken` from the response, then click Authorize.",
    },
    servers: [{ url: process.env.PUBLIC_API_URL || "http://localhost:4001" }],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
      schemas: {
        ErrorResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: false },
            message: { type: "string", example: "Something went wrong" },
          },
        },
      },
    },
  },
  apis: [routesGlob],
});
