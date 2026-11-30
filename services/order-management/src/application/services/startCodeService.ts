import { randomInt } from "crypto";
import { BadRequestError } from "@fixserv-colauncha/shared";
import { StartCodeModel } from "../../infrastructure/persistence/models/startCodeModel";

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

// "0427" — 4 digits, cryptographically random
function newCode(): string {
  return randomInt(0, 10000).toString().padStart(4, "0");
}

export class StartCodeService {
  // Creates (or replaces) the code for an order. Replacing invalidates the
  // old one — used by "can't find the code?" on the client's screen.
  async issue(orderId: string, clientId: string): Promise<string> {
    const code = newCode();
    await StartCodeModel.updateOne(
      { _id: orderId },
      {
        $set: {
          clientId,
          code,
          failedAttempts: 0,
          lockedUntil: null,
          usedAt: null,
          issuedAt: new Date(),
        },
      },
      { upsert: true },
    );
    return code;
  }

  // Client-only read. Returns null if the order has no code yet.
  async getForClient(orderId: string, clientId: string) {
    const doc: any = await StartCodeModel.findById(orderId).lean();
    if (!doc) return null;
    if (doc.clientId !== clientId) throw new BadRequestError("Order not found");
    return { code: doc.code, used: !!doc.usedAt, issuedAt: doc.issuedAt };
  }

  // Called from OrderService.startWork. Orders without a code (older web
  // bookings) don't require one; orders with a code must match it.
  // Wrong guesses are limited: 5 tries, then a 15-minute lock.
  async verifyForStart(orderId: string, code?: string): Promise<void> {
    const doc: any = await StartCodeModel.findById(orderId).lean();
    if (!doc) return; // no code issued for this order → not required

    if (doc.lockedUntil && new Date(doc.lockedUntil) > new Date()) {
      throw new BadRequestError(
        "Too many wrong codes. Ask the client to open their booking screen and try again in 15 minutes.",
      );
    }
    if (!code) {
      throw new BadRequestError("Enter the client's 4-digit start code");
    }

    if (String(code).trim() !== doc.code) {
      const attempts = (doc.failedAttempts ?? 0) + 1;
      const locked = attempts >= MAX_FAILED_ATTEMPTS;
      await StartCodeModel.updateOne(
        { _id: orderId },
        {
          $set: {
            failedAttempts: locked ? 0 : attempts,
            lockedUntil: locked ? new Date(Date.now() + LOCK_MINUTES * 60 * 1000) : null,
          },
        },
      );
      throw new BadRequestError(
        locked
          ? "Too many wrong codes. Try again in 15 minutes."
          : `Wrong code. ${MAX_FAILED_ATTEMPTS - attempts} attempt(s) left.`,
      );
    }

    await StartCodeModel.updateOne(
      { _id: orderId },
      { $set: { usedAt: new Date(), failedAttempts: 0, lockedUntil: null } },
    );
  }
}
