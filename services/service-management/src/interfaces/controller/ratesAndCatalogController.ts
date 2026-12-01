import { Request, Response } from "express";
import { BadRequestError } from "@fixserv-colauncha/shared";
import { ArtisanRatesService } from "../../application/services/artisanRatesService";
import { ServiceCatalogService } from "../../application/services/serviceCatalogService";
import { PriceInsightsService } from "../../application/services/priceInsightsService";

// "Services and rates" + "Add a service" screens
export class RatesAndCatalogController {
  constructor(
    private rates: ArtisanRatesService,
    private catalog: ServiceCatalogService,
    private insights: PriceInsightsService,
  ) {}

  // GET /api/service/rates/me  → { callOutFee, offersGuarantee, guaranteeDays,
  //                                callOutFeeRange, guaranteePolicy }
  async getMyRates(req: Request, res: Response) {
    res.json(await this.rates.getMine(req.currentUser!.id));
  }

  // PUT /api/service/rates/me  body: { callOutFee?, offersGuarantee? }
  async updateMyRates(req: Request, res: Response) {
    const { callOutFee, offersGuarantee } = req.body ?? {};
    if (callOutFee === undefined && offersGuarantee === undefined) {
      throw new BadRequestError("Send callOutFee and/or offersGuarantee");
    }
    res.json(await this.rates.update(req.currentUser!.id, { callOutFee, offersGuarantee }));
  }

  // GET /api/service/rates/:artisanId  (public: profile badge, quotes)
  async getArtisanRates(req: Request, res: Response) {
    res.json(await this.rates.getPublic(req.params.artisanId));
  }

  // GET /api/service/catalog?trade=PHONES%20%26%20LAPTOPS
  async popular(req: Request, res: Response) {
    const trade = String(req.query.trade ?? "");
    res.json({ trade: trade.toUpperCase(), services: await this.catalog.popularForTrade(trade, req.currentUser?.id) });
  }

  // GET /api/service/insights/price?title=Screen%20replacement
  async priceInsight(req: Request, res: Response) {
    const title = String(req.query.title ?? "").trim();
    if (!title) throw new BadRequestError("title is required");
    res.json({ title, typicalRange: await this.insights.typicalRange(title) });
  }

  // GET /api/service/insights/call-out-fee
  async callOutFeeInsight(_req: Request, res: Response) {
    res.json({ callOutFeeRange: await this.insights.callOutFeeRange() });
  }
}
