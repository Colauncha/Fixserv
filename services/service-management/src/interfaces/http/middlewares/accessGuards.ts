import crypto from "crypto";
import { NextFunction, Request, Response } from "express";
import { AuthMiddleware, CustomError, NotAuthorizeError } from "@fixserv-colauncha/shared";
import { internalServiceKey } from "../../../infrastructure/clients/internalKey";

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
// Access guards for /api/service/* (public through the ingress).
//
// requireRole: use THIS one, not the one from @fixserv-colauncha/shared.
// The shared version (<= 1.0.33) sends a 403 but still calls next(), so
// the handler runs anyway. This one stops the request.
//
// Our own services prove themselves with  x-internal-key: <key>
// key = sha256(JWT_KEY + ":fixserv-internal"), same as wallet-service, order-management and
// user-management. ("X-Internal-Service: true" is not proof: anyone can send it.)
// =====================================================================

const auth = new AuthMiddleware();

export function hasInternalKey(req: Request): boolean {
  const sent = req.header("x-internal-key");
  if (!sent) return false;
  const expected = Buffer.from(internalServiceKey());
  const given = Buffer.from(sent);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

// Run after authMiddleware.protect. Blocks every role not listed.
export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const role = req.currentUser?.role;
    if (!role) return next(new NotAuthorizeError());
    if (!roles.includes(role)) return next(new ForbiddenError());
    next();
  };
}

// Our services only (service-to-service routes)
export function requireInternalKey(req: Request, _res: Response, next: NextFunction) {
  if (hasInternalKey(req)) return next();
  next(new NotAuthorizeError());
}

// Our services, or a logged-in user with one of these roles
export function internalOrRole(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (hasInternalKey(req)) return next();
    auth.protect(req, res, (err?: any) => {
      if (err) return next(err);
      requireRole(...roles)(req, res, next);
    });
  };
}
