import { BadRequestError } from "@fixserv-colauncha/shared";
import { IBaseServiceRepository } from "../../domain/repository/baseServiceRepository";
import { IServiceRepository } from "../../domain/repository/serviceRepository";
import {
  normalizeTrade,
  toTitleKey,
} from "../../domain/value-objects/serviceOptions";
import { offeredCountByTitleKey } from "../../infrastructure/priceInsightsQueries";
import { PriceInsightsService } from "./priceInsightsService";

// "Popular in Phones & Laptops" chips on the Add-a-service sheet:
// admin templates for that trade, most-offered first, each with its
// typical price range. `alreadyOffered` lets the app grey out chips the
// artisan has already added.
export class ServiceCatalogService {
  constructor(
    private baseServices: IBaseServiceRepository,
    private services: IServiceRepository,
    private insights: PriceInsightsService,
  ) {}

  async popularForTrade(tradeInput: string, artisanId?: string) {
    const trade = normalizeTrade(tradeInput);
    if (!trade) throw new BadRequestError("trade is required");

    const templates = await this.baseServices.findActiveByTrade(trade);
    const titles = templates.map((t) => t.title);

    const [counts, ranges, mine] = await Promise.all([
      offeredCountByTitleKey(titles.map(toTitleKey)),
      this.insights.typicalRanges(titles),
      artisanId ? this.services.findByArtisanId(artisanId) : Promise.resolve([]),
    ]);
    const myKeys = new Set(mine.map((s) => toTitleKey(s.details.title)));

    return templates
      .map((t) => {
        const key = toTitleKey(t.title);
        return {
          baseServiceId: t.id,
          title: t.title,
          trade: t.trade,
          offeredByCount: counts.get(key) ?? 0,
          typicalRange: ranges.get(key) ?? null,
          alreadyOffered: myKeys.has(key),
          sortOrder: t.sortOrder,
        };
      })
      .sort(
        (a, b) =>
          b.offeredByCount - a.offeredByCount ||
          a.sortOrder - b.sortOrder ||
          a.title.localeCompare(b.title),
      );
  }
}
