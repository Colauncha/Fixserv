import crypto from "crypto";

// Proves a call comes from one of our services. Same formula as
// wallet-service (accessGuards.ts) and order-management (internalKey.ts),
// built from JWT_KEY, which every service already has.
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
