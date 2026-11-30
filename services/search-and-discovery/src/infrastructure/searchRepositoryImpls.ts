import { Model } from "mongoose";
import {
  PaginatedResult,
  searchRepository,
} from "../domain/repositories/searchRepository";
import { SearchFilter } from "../domain/value-ojects/searchFilter";
import { ServiceModel } from "../modules-from-service-management/serviceModel";
import { ArtisanModel } from "./persistence/models/artisan";
import { redis, connectRedis } from "@fixserv-colauncha/shared";
import { makeSearchKey } from "./utils/cacheKey";
import {
  escapeRegex,
  fallbackConditions,
  normalizeSearchTerm,
} from "./utils/searchText";

// How it searches (both artisans and services):
//  1. $text query on the text index (fast, any word order, stemming:
//     "repairs" finds "repair"), ranked by relevance score.
//  2. Cross-match: artisans whose SERVICES match, and services whose ARTISAN
//     matches (by name/skills), are included too.
//  3. If (1)+(2) find nothing, fall back to word-prefix regex
//     ("plumber" -> /\bplumb/ finds "Plumbing"). Only runs on zero results.

const CACHE_TTL_SECONDS = 60;
// Max ids pulled from the other collection for the cross-match
const CROSS_MATCH_LIMIT = 500;
// Best match first; ties broken by rating, then a stable order for paging
const TEXT_SORT = { score: { $meta: "textScore" }, rating: -1, _id: 1 };

export class searchRepositoryImpls implements searchRepository {
  async searchArtisans(
    keyword: string,
    filters: SearchFilter,
    page = 1,
    limit = 20,
  ): Promise<PaginatedResult<any>> {
    const term = normalizeSearchTerm(keyword);
    const cacheKey = makeSearchKey("artisan", term, filters, page, limit);
    const cached = await this.getCached(cacheKey);
    if (cached) return cached;

    const base: any = { role: "ARTISAN" };
    if (filters.location) {
      base.location = { $regex: escapeRegex(filters.location), $options: "i" };
    }
    if (filters.rating) base.rating = { $gte: Number(filters.rating) };
    if (filters.isAvailableNow) appendAvailabilityQuery(base);

    let result: PaginatedResult<any>;

    if (!term) {
      result = await this.paginate(ArtisanModel, base, { rating: -1, _id: 1 }, page, limit);
    } else {
      // Artisans offering a matching service ("screen repair" -> their ids)
      const viaServices = await this.idsMatching(
        ServiceModel,
        { isActive: true, $text: { $search: term } },
        "artisanId",
      );

      const query = {
        ...base,
        $or: [
          { $text: { $search: term } },
          ...(viaServices.length ? [{ _id: { $in: viaServices } }] : []),
        ],
      };
      result = await this.paginateText(ArtisanModel, query, page, limit);

      if (result.total === 0) {
        const conditions = fallbackConditions(term, [
          "fullName",
          "businessName",
          "skillSet",
          "categories",
        ]);
        if (conditions.length) {
          result = await this.paginate(
            ArtisanModel,
            { ...base, $or: conditions },
            { rating: -1, _id: 1 },
            page,
            limit,
          );
        }
      }
    }

    await this.setCached(cacheKey, result);
    return result;
  }

  async searchServices(
    keyword: string,
    filters: SearchFilter,
    page = 1,
    limit = 20,
  ): Promise<PaginatedResult<any>> {
    const term = normalizeSearchTerm(keyword);
    const cacheKey = makeSearchKey("service", term, filters, page, limit);
    const cached = await this.getCached(cacheKey);
    if (cached) return cached;

    const base: any = { isActive: true };

    if (filters.minPrice || filters.maxPrice) {
      base.price = {};
      if (filters.minPrice) base.price.$gte = Number(filters.minPrice);
      if (filters.maxPrice) base.price.$lte = Number(filters.maxPrice);
    }
    if (filters.rating) base.rating = { $gte: Number(filters.rating) };

    // Category / location live on the artisan, so resolve them to artisan ids
    if (filters.category || filters.location) {
      const artisanQ: any = { role: "ARTISAN" };
      if (filters.category) {
        const rx = new RegExp(`^${escapeRegex(filters.category)}$`, "i");
        artisanQ.$or = [{ skillSet: rx }, { categories: rx }];
      }
      if (filters.location) {
        artisanQ.location = {
          $regex: escapeRegex(filters.location),
          $options: "i",
        };
      }

      const artisans = await ArtisanModel.find(artisanQ).select("_id").lean();
      if (!artisans.length) {
        const empty = { data: [], total: 0, page, limit, totalPages: 0 };
        await this.setCached(cacheKey, empty);
        return empty;
      }
      base.artisanId = { $in: artisans.map((a: any) => String(a._id)) };
    }

    let result: PaginatedResult<any>;

    if (!term) {
      result = await this.paginate(ServiceModel, base, { createdAt: -1, _id: 1 }, page, limit);
    } else {
      // Services belonging to artisans whose name/skills match ("John")
      const viaArtisans = await this.idsMatching(
        ArtisanModel,
        { role: "ARTISAN", $text: { $search: term } },
        "_id",
      );

      const query = {
        ...base,
        $or: [
          { $text: { $search: term } },
          ...(viaArtisans.length ? [{ artisanId: { $in: viaArtisans } }] : []),
        ],
      };
      result = await this.paginateText(ServiceModel, query, page, limit);

      if (result.total === 0) {
        const conditions = fallbackConditions(term, [
          "title",
          "description",
          "skillSet",
        ]);
        if (conditions.length) {
          result = await this.paginate(
            ServiceModel,
            { ...base, $or: conditions },
            { rating: -1, _id: 1 },
            page,
            limit,
          );
        }
      }
    }

    await this.setCached(cacheKey, result);
    return result;
  }

  // ---------- helpers ----------

  private async paginate(
    model: Model<any>,
    query: any,
    sort: any,
    page: number,
    limit: number,
  ): Promise<PaginatedResult<any>> {
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      model.find(query).sort(sort).skip(skip).limit(limit).lean(),
      model.countDocuments(query),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // $text query; if it fails (e.g. text index missing) return empty so the
  // regex fallback below still answers the search
  private async paginateText(
    model: Model<any>,
    query: any,
    page: number,
    limit: number,
  ): Promise<PaginatedResult<any>> {
    try {
      return await this.paginate(model, query, TEXT_SORT, page, limit);
    } catch (error: any) {
      console.error(`Text search failed, using fallback: ${error.message}`);
      return { data: [], total: 0, page, limit, totalPages: 0 };
    }
  }

  // Distinct values of `field` for docs matching `query` (capped)
  private async idsMatching(
    model: Model<any>,
    query: any,
    field: string,
  ): Promise<string[]> {
    try {
      const docs = await model
        .find(query)
        .select(field)
        .limit(CROSS_MATCH_LIMIT)
        .lean();
      return [...new Set(docs.map((d: any) => String(d[field])))];
    } catch (error: any) {
      console.error(`Cross-match lookup failed: ${error.message}`);
      return [];
    }
  }

  // Cache errors must never break search — just skip the cache
  private async getCached(key: string): Promise<PaginatedResult<any> | null> {
    try {
      await connectRedis();
      const hit = redis ? await redis.get(key) : null;
      return hit ? JSON.parse(hit) : null;
    } catch {
      return null;
    }
  }

  private async setCached(key: string, value: PaginatedResult<any>) {
    try {
      if (redis) {
        await redis.setEx(key, CACHE_TTL_SECONDS, JSON.stringify(value));
      }
    } catch {
      /* ignore */
    }
  }
}

// Helper for "isAvailableNow" — adds today's opening-hours condition to q
function appendAvailabilityQuery(q: any) {
  const now = new Date();
  const currentDay = now
    .toLocaleString("en-US", { weekday: "long" })
    .toLowerCase();
  const currentHour = now.getHours();
  const currentMinute = now.getMinutes();
  const currentTime = currentHour * 100 + currentMinute;

  // Only match artisans who are open today
  q[`businessHours._schedule.${currentDay}.open`] = { $ne: "closed" };
  q[`businessHours._schedule.${currentDay}.close`] = { $ne: "closed" };

  // Use $split instead of $replaceAll to parse "HH:MM" time strings
  // $split("09:00", ":") → ["09", "00"]
  // then convert to number: 09 * 100 + 00 = 900
  q.$expr = {
    $and: [
      // open time <= currentTime
      {
        $lte: [
          {
            $add: [
              {
                $multiply: [
                  {
                    $toInt: {
                      $arrayElemAt: [
                        {
                          $split: [
                            `$businessHours._schedule.${currentDay}.open`,
                            ":",
                          ],
                        },
                        0,
                      ],
                    },
                  },
                  100,
                ],
              },
              {
                $toInt: {
                  $arrayElemAt: [
                    {
                      $split: [
                        `$businessHours._schedule.${currentDay}.open`,
                        ":",
                      ],
                    },
                    1,
                  ],
                },
              },
            ],
          },
          currentTime,
        ],
      },
      // close time >= currentTime
      {
        $gte: [
          {
            $add: [
              {
                $multiply: [
                  {
                    $toInt: {
                      $arrayElemAt: [
                        {
                          $split: [
                            `$businessHours._schedule.${currentDay}.close`,
                            ":",
                          ],
                        },
                        0,
                      ],
                    },
                  },
                  100,
                ],
              },
              {
                $toInt: {
                  $arrayElemAt: [
                    {
                      $split: [
                        `$businessHours._schedule.${currentDay}.close`,
                        ":",
                      ],
                    },
                    1,
                  ],
                },
              },
            ],
          },
          currentTime,
        ],
      },
    ],
  };
}
