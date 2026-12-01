import { ArtisanRates } from "../entities/artisanRates";

export interface IArtisanRatesRepository {
  // Returns default rates (no fee, no guarantee) if the artisan never set any
  get(artisanId: string): Promise<ArtisanRates>;
  save(rates: ArtisanRates): Promise<void>;
  // Call-out fees > 0 across artisans (for "most technicians charge…")
  listCallOutFees(limit: number): Promise<number[]>;
}
