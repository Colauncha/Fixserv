import { NextFunction, Request, Response } from "express";
import { CustomError, NotAuthorizeError } from "@fixserv-colauncha/shared";

// =====================================================================
// Access guards for /api/notifications/* (public through the ingress).
//
// requireRole: use THIS one, not the one from @fixserv-colauncha/shared.
// The shared version (<= 1.0.33) sends a 403 but still calls next(), so
// the handler runs anyway (any logged-in user could send pushes or
// broadcasts). This one stops the request.
// =====================================================================

// Logged in, but this role may not use the route -> 403 (401 is only for
// "no/invalid token", which makes the app send the user to login).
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

// Run after authMiddleware.protect. Blocks every role not listed.
export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const role = req.currentUser?.role;
    if (!role) return next(new NotAuthorizeError());
    if (!roles.includes(role)) return next(new ForbiddenError());
    next();
  };
}
