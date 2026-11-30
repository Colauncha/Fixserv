import { Request, Response } from "express";
import { BadRequestError } from "@fixserv-colauncha/shared";
import { JobRequestService } from "../../application/services/jobRequestService";
import { ArtisanRequestTab } from "../../domain/repositories/jobRequestRepository";

// page/limit from the query string, with sane bounds
function paging(req: Request) {
  const page = Math.max(1, parseInt(String(req.query.page ?? "1"), 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit ?? "20"), 10) || 20));
  return { page, limit };
}

export class JobRequestController {
  constructor(private service: JobRequestService) {}

  // ---------- client ----------

  async create(req: Request, res: Response) {
    const result = await this.service.createRequest(req.currentUser!.id, req.body);
    res.status(201).json(result);
  }

  async listMine(req: Request, res: Response) {
    const { page, limit } = paging(req);
    res.json(await this.service.listMyRequests(req.currentUser!.id, page, limit));
  }

  async getMine(req: Request, res: Response) {
    res.json(await this.service.getMyRequest(req.params.id, req.currentUser!.id));
  }

  async acceptQuote(req: Request, res: Response) {
    const result = await this.service.acceptQuote(
      req.params.id,
      req.currentUser!.id,
      req.params.artisanId,
    );
    res.status(201).json(result);
  }

  async rejectQuote(req: Request, res: Response) {
    res.json(
      await this.service.rejectQuote(req.params.id, req.currentUser!.id, req.params.artisanId),
    );
  }

  async cancel(req: Request, res: Response) {
    res.json(await this.service.cancelRequest(req.params.id, req.currentUser!.id));
  }

  // ---------- artisan ----------

  async listIncoming(req: Request, res: Response) {
    const tab = String(req.query.tab ?? "requested") as ArtisanRequestTab;
    if (tab !== "requested" && tab !== "quoted") {
      throw new BadRequestError('tab must be "requested" or "quoted"');
    }
    const { page, limit } = paging(req);
    res.json(await this.service.listForArtisan(req.currentUser!.id, tab, page, limit));
  }

  async getIncoming(req: Request, res: Response) {
    res.json(await this.service.getForArtisan(req.params.id, req.currentUser!.id));
  }

  async submitQuote(req: Request, res: Response) {
    const { items, duration, note } = req.body;
    res
      .status(201)
      .json(await this.service.submitQuote(req.params.id, req.currentUser!.id, { items, duration, note }));
  }

  async editQuote(req: Request, res: Response) {
    const { items, duration, note } = req.body;
    res.json(
      await this.service.editQuote(req.params.id, req.currentUser!.id, { items, duration, note }),
    );
  }

  async withdrawQuote(req: Request, res: Response) {
    res.json(await this.service.withdrawQuote(req.params.id, req.currentUser!.id));
  }

  async decline(req: Request, res: Response) {
    res.json(await this.service.declineRequest(req.params.id, req.currentUser!.id));
  }
}
