import crypto from "crypto";

// Proves to wallet-service that the call comes from our own service
// (wallet-service: interfaces/http/middlewares/accessGuards.ts — same formula).
// Built from JWT_KEY, which every service already has.
export function internalServiceKey(): string {
  return crypto
    .createHash("sha256")
    .update(`${process.env.JWT_KEY}:fixserv-internal`)
    .digest("hex");
}

export function internalHeaders(): Record<string, string> {
  return {
    "X-Internal-Service": "true",
    "x-internal-key": internalServiceKey(),
  };
}
