import { Request, Response } from "express";
import { TradeService } from "../../application/services/tradeService";

export class TradeController {
  constructor(private trades: TradeService) {}

  // GET /api/category/trades  (public) — chips for "What do you fix?"
  // → { trades: [{ code, name }], allowOther: true, maxTrades: 5 }
  async listAll(_req: Request, res: Response) {
    res.json(this.trades.listAll());
  }

  // GET /api/category/my-trades  (artisan)
  async listMine(req: Request, res: Response) {
    res.json({ trades: await this.trades.listMine(req.currentUser!.id) });
  }

  // POST /api/category/my-trades
  // body: { trade: "Phones & Laptops" }  or  { otherTrade: "Phone accessories" }
  async add(req: Request, res: Response) {
    const { trade, otherTrade } = req.body ?? {};
    res.status(201).json({
      trades: await this.trades.add(req.currentUser!.id, { trade, otherTrade }),
    });
  }

  // DELETE /api/category/my-trades/:trade
  async remove(req: Request, res: Response) {
    res.json({ trades: await this.trades.remove(req.currentUser!.id, req.params.trade) });
  }
}
