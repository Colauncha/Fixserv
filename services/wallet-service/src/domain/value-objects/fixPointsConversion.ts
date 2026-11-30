// domain/value-objects/FixpointsConversion.ts
// 500 pts = ₦1,000, 1,000 pts = ₦2,000 (₦2 per point), redeemed in blocks of 500.
import { FIXPOINTS } from "./walletRules";

export class FixpointsConversion {
  static convertToNaira(points: number): number {
    return points * FIXPOINTS.NAIRA_PER_POINT;
  }

  // Largest amount redeemable right now (rounded down to a 500-pt block)
  static redeemablePoints(points: number): number {
    return Math.floor(points / FIXPOINTS.REDEEM_STEP) * FIXPOINTS.REDEEM_STEP;
  }

  static getRequiredPoints(nairaAmount: number): number | null {
    const points = nairaAmount / FIXPOINTS.NAIRA_PER_POINT;
    return this.isValidRedemption(points) ? points : null;
  }

  static isValidRedemption(points: number): boolean {
    return (
      Number.isInteger(points) &&
      points >= FIXPOINTS.REDEEM_STEP &&
      points % FIXPOINTS.REDEEM_STEP === 0
    );
  }
}
