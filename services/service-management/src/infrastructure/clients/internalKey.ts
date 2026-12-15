import crypto from "crypto";

// Proves a call comes from one of our services. Same formula in every
// service (wallet-service, order-management, user-management), built from
// JWT_KEY, which every service already has.
export function internalServiceKey(): string {
  return crypto
    .createHash("sha256")
    .update(`${process.env.JWT_KEY}:fixserv-internal`)
    .digest("hex");
}
