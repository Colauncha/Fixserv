import { BadRequestError } from "@fixserv-colauncha/shared";

// Artisan-wide pricing settings from the "Services and rates" screen.
export const GUARANTEE_DAYS = 7;
export const MAX_CALL_OUT_FEE = 200_000;

export const GUARANTEE_POLICY =
  `If the same problem comes back within ${GUARANTEE_DAYS} days of the client ` +
  "confirming the job, the artisan returns to fix it without charging for " +
  "labour. Parts aren't covered. Clients see a guarantee badge on the " +
  "artisan's profile and quotes.";

export class ArtisanRates {
  constructor(
    public readonly artisanId: string,
    // Call-out / inspection fee: charged when the artisan comes out or
    // inspects (used by the inspection booking flow). 0 = no fee.
    public callOutFee: number = 0,
    // "Offer a 7-day guarantee" — workmanship guarantee on every job
    public offersGuarantee: boolean = false,
    public updatedAt: Date = new Date(),
  ) {}

  get guaranteeDays(): number {
    return this.offersGuarantee ? GUARANTEE_DAYS : 0;
  }

  update(changes: { callOutFee?: unknown; offersGuarantee?: unknown }) {
    if (changes.callOutFee !== undefined) {
      const fee = Number(changes.callOutFee);
      if (!Number.isFinite(fee) || fee < 0 || fee > MAX_CALL_OUT_FEE) {
        throw new BadRequestError(
          `Call-out fee must be between ₦0 and ₦${MAX_CALL_OUT_FEE.toLocaleString()}`,
        );
      }
      this.callOutFee = Math.round(fee);
    }
    if (changes.offersGuarantee !== undefined) {
      if (typeof changes.offersGuarantee !== "boolean") {
        throw new BadRequestError("offersGuarantee must be true or false");
      }
      this.offersGuarantee = changes.offersGuarantee;
    }
    this.updatedAt = new Date();
  }
}
