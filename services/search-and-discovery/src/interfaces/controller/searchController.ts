import { Request, Response } from "express";
import { SearchService } from "../../application/searchService";

const MAX_LIMIT = 50;

// ?a=1&a=2 arrives as an array; use the first value, as text
function str(value: unknown): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === "string" && v.trim() ? v : undefined;
}

// A positive whole number, or the fallback (page=0, limit=-5, "abc" -> fallback)
function positiveInt(value: unknown, fallback: number): number {
  const n = Math.floor(Number(str(value)));
  return Number.isFinite(n) && n >= 1 ? n : fallback;
}

export class SearchController {
  constructor(private searchService: SearchService) {}
  async search(req: Request, res: Response) {
    const q = req.query;

    const filters = {
      category: str(q.category),
      location: str(q.location),
      minPrice: str(q.minPrice) ? Number(str(q.minPrice)) : undefined,
      maxPrice: str(q.maxPrice) ? Number(str(q.maxPrice)) : undefined,
      rating: str(q.rating) ? Number(str(q.rating)) : undefined,
      isAvailableNow: str(q.isAvailableNow) === "true",
    };

    const page = positiveInt(q.page, 1);
    const limit = Math.min(positiveInt(q.limit, 20), MAX_LIMIT);

    const results = await this.searchService.searchAll(
      str(q.keyword) ?? "",
      filters,
      page,
      limit,
    );
    res.json({ success: true, data: results });
  }
}
