import { toTitleKey } from "../../domain/value-objects/serviceOptions";
import { IArtisanRatesRepository } from "../../domain/repository/artisanRatesRepository";
import { pricesByTitleKey } from "../../infrastructure/priceInsightsQueries";

// "Most technicians charge ₦12k – ₦35k" / "Typical: ₦10k – ₦45k".
// Range = middle 50% of prices (25th–75th percentile), rounded to ₦500.
// Needs at least MIN_SAMPLE prices, otherwise null (UI hides the hint).
// NOTE: platform-wide for now; "near you" needs artisan location joins.

export const MIN_SAMPLE = 3;

export interface PriceRange {
  low: number;
  high: number;
  median: number;
  sampleSize: number;
}

function percentile(sorted: number[], p: number): number {
  const index = (sorted.length - 1) * p;
  const lo = Math.floor(index);
  const hi = Math.ceil(index);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo);
}

const roundTo500 = (n: number) => Math.max(500, Math.round(n / 500) * 500);

export function rangeOf(values: number[]): PriceRange | null {
  if (values.length < MIN_SAMPLE) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    low: roundTo500(percentile(sorted, 0.25)),
    high: roundTo500(percentile(sorted, 0.75)),
    median: roundTo500(percentile(sorted, 0.5)),
    sampleSize: sorted.length,
  };
}

export class PriceInsightsService {
  constructor(private ratesRepository: IArtisanRatesRepository) {}

  // Many titles at once (used by the services list and the catalog)
  async typicalRanges(titles: string[]): Promise<Map<string, PriceRange | null>> {
    const keys = [...new Set(titles.map(toTitleKey))];
    const prices = await pricesByTitleKey(keys);
    return new Map(keys.map((k) => [k, rangeOf(prices.get(k) ?? [])]));
  }

  async typicalRange(title: string): Promise<PriceRange | null> {
    return (await this.typicalRanges([title])).get(toTitleKey(title)) ?? null;
  }

  // "Most phone technicians charge ₦1,500 – ₦3,000" for the call-out fee
  async callOutFeeRange(): Promise<PriceRange | null> {
    return rangeOf(await this.ratesRepository.listCallOutFees(5000));
  }
}
