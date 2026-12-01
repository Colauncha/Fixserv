import { RedisEventBus } from "@fixserv-colauncha/shared";
import { GUARANTEE_POLICY } from "../../domain/entities/artisanRates";
import { IArtisanRatesRepository } from "../../domain/repository/artisanRatesRepository";
import { ArtisanRatesUpdatedEvent } from "../../events/serviceEvents";
import { PriceInsightsService } from "./priceInsightsService";

export class ArtisanRatesService {
  private eventBus = RedisEventBus.instance(process.env.REDIS_URL);

  constructor(
    private repository: IArtisanRatesRepository,
    private insights: PriceInsightsService,
  ) {}

  // Artisan's own settings + the market hint shown under the fee field
  async getMine(artisanId: string) {
    const [rates, callOutFeeRange] = await Promise.all([
      this.repository.get(artisanId),
      this.insights.callOutFeeRange(),
    ]);
    return { ...this.toJson(rates), callOutFeeRange, guaranteePolicy: GUARANTEE_POLICY };
  }

  // Public (profile / quotes): guarantee badge + call-out fee
  async getPublic(artisanId: string) {
    return this.toJson(await this.repository.get(artisanId));
  }

  async update(artisanId: string, changes: { callOutFee?: unknown; offersGuarantee?: unknown }) {
    const rates = await this.repository.get(artisanId);
    rates.update(changes); // validates
    await this.repository.save(rates);

    try {
      await this.eventBus.publish(
        "service_events",
        new ArtisanRatesUpdatedEvent({
          artisanId,
          callOutFee: rates.callOutFee,
          offersGuarantee: rates.offersGuarantee,
          guaranteeDays: rates.guaranteeDays,
        }),
      );
    } catch (error: any) {
      console.error("Failed to publish ArtisanRatesUpdated:", error.message);
    }

    return this.getMine(artisanId);
  }

  private toJson(rates: Awaited<ReturnType<IArtisanRatesRepository["get"]>>) {
    return {
      artisanId: rates.artisanId,
      callOutFee: rates.callOutFee,
      offersGuarantee: rates.offersGuarantee,
      guaranteeDays: rates.guaranteeDays,
      updatedAt: rates.updatedAt,
    };
  }
}
