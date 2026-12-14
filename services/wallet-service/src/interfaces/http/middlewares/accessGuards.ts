import crypto from "crypto";
import { NextFunction, Request, Response } from "express";
import { AuthMiddleware, CustomError, NotAuthorizeError } from "@fixserv-colauncha/shared";

// Logged in, but this role/user may not use the route -> 403 (401 is only
// for "no/invalid token or key", which makes the app send the user to login).
export class ForbiddenError extends CustomError {
  statusCode = 403;
  constructor(message = "You don't have access to this") {
    super(message);
    Object.setPrototypeOf(this, ForbiddenError.prototype);
  }
  errorFormat() {
    return [{ message: this.message }];
  }
}

// =====================================================================
// /api/wallet/* is public through the ingress, so endpoints that move
// money between users (lock/release/refund escrow, process withdrawals)
// must only be callable by our own services or an admin.
//
// Services prove themselves with header  x-internal-key: <key>
// where key = sha256(JWT_KEY + ":fixserv-internal"). Every service already
// has JWT_KEY, so no new secret is needed; the same helper lives in
// order-management (infrastructure/clients/internalKey.ts).
// ("X-Internal-Service: true" is NOT proof — anyone can send it.)
// =====================================================================

const auth = new AuthMiddleware();

export function internalServiceKey(): string {
  return crypto
    .createHash("sha256")
    .update(`${process.env.JWT_KEY}:fixserv-internal`)
    .digest("hex");
}

export function hasInternalKey(req: Request): boolean {
  const sent = req.header("x-internal-key");
  if (!sent) return false;
  const expected = Buffer.from(internalServiceKey());
  const given = Buffer.from(sent);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

// Our services, or a logged-in ADMIN
export function internalOrAdmin(req: Request, res: Response, next: NextFunction) {
  if (hasInternalKey(req)) return next();
  auth.protect(req, res, (err?: any) => {
    if (err) return next(err);
    if ((req as any).currentUser?.role !== "ADMIN") return next(new ForbiddenError());
    next();
  });
}

// Our services, the owner of :param, or an ADMIN
export function selfOrAdmin(param = "userId") {
  return (req: Request, res: Response, next: NextFunction) => {
    if (hasInternalKey(req)) return next();
    auth.protect(req, res, (err?: any) => {
      if (err) return next(err);
      const user = (req as any).currentUser;
      if (user?.role === "ADMIN" || user?.id === req.params[param]) return next();
      next(new ForbiddenError());
    });
  };
}

// Run after auth.protect. Use THIS one, not requireRole from
// @fixserv-colauncha/shared: that one (<= 1.0.33) sends a 403 but still
// calls next(), so the handler runs anyway.
export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const role = (req as any).currentUser?.role;
    if (!role) return next(new NotAuthorizeError());
    if (!roles.includes(role)) return next(new ForbiddenError());
    next();
  };
}
