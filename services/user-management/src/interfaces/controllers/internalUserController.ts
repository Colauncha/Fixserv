import crypto from "crypto";
import { NextFunction, Request, Response } from "express";
import { NotAuthorizeError } from "@fixserv-colauncha/shared";
import { ClientModel } from "../../infrastructure/persistence/models/client";
import { ArtisanModel } from "../../infrastructure/persistence/models/artisan";

// Same formula as wallet-service accessGuards.ts / order-management internalKey.ts
function internalServiceKey(): string {
  return crypto
    .createHash("sha256")
    .update(`${process.env.JWT_KEY}:fixserv-internal`)
    .digest("hex");
}

// Only our own services (wallet-service) may call these — the routes are
// reachable through the ingress at /api/admin/internal/...
export function requireInternalKey(req: Request, _res: Response, next: NextFunction) {
  const sent = Buffer.from(req.header("x-internal-key") ?? "");
  const expected = Buffer.from(internalServiceKey());
  if (sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) {
    return next(new NotAuthorizeError());
  }
  next();
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export class InternalUserController {
  // POST /api/admin/internal/users/search  { q, limit }
  // "Send to a person": name, phone or email. Suspended users are left out.
  async searchUsers(req: Request, res: Response) {
    const q = String(req.body?.q ?? "").trim();
    const limit = Math.min(20, Math.max(1, Number(req.body?.limit) || 10));
    if (q.length < 2) return res.json({ success: true, data: [] });

    let filter: any;
    const digits = q.replace(/\D/g, "");
    if (q.includes("@")) {
      filter = { email: q.toLowerCase() };
    } else if (digits.length >= 7 && digits.length === q.replace(/[\s+()-]/g, "").length) {
      // 0803 123 4567 / +2348031234567 → match on the last 10 digits
      filter = { phoneNumber: { $regex: `${escapeRegex(digits.slice(-10))}$` } };
    } else {
      // every word must start a word of the name: "ada o" → "Ada Odunayo"
      const words = q.split(/\s+/).filter(Boolean).slice(0, 4);
      filter = {
        $and: words.map((w) => ({ fullName: { $regex: `(^|\\s)${escapeRegex(w)}`, $options: "i" } })),
      };
    }
    filter = { ...filter, isSuspended: { $ne: true } };

    const fields = "_id fullName email phoneNumber profilePicture";
    const [clients, artisans] = await Promise.all([
      ClientModel.find(filter).select(fields).limit(limit).lean(),
      ArtisanModel.find(filter).select(`${fields} businessName`).limit(limit).lean(),
    ]);

    // one entry per person (dual-role users exist in both collections)
    const byId = new Map<string, any>();
    for (const u of clients as any[]) {
      byId.set(String(u._id), {
        id: String(u._id),
        fullName: u.fullName,
        email: u.email,
        phoneNumber: u.phoneNumber,
        profilePicture: u.profilePicture ?? null,
        role: "CLIENT",
      });
    }
    for (const u of artisans as any[]) {
      const id = String(u._id);
      const existing = byId.get(id);
      byId.set(id, {
        id,
        fullName: u.fullName,
        email: u.email,
        phoneNumber: u.phoneNumber,
        profilePicture: u.profilePicture ?? existing?.profilePicture ?? null,
        businessName: u.businessName,
        role: existing ? "BOTH" : "ARTISAN",
      });
    }
    res.json({ success: true, data: [...byId.values()].slice(0, limit) });
  }
}
