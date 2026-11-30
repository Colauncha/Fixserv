import { JobRequestModel } from "./models/jobRequestModel";
import { JobRequest, JobRequestProps } from "../../domain/entities/jobRequest";
import {
  ArtisanRequestTab,
  ConcurrencyError,
  JobRequestRepository,
  Page,
} from "../../domain/repositories/jobRequestRepository";

export class JobRequestRepositoryImpl implements JobRequestRepository {
  async create(request: JobRequest): Promise<void> {
    await JobRequestModel.create(this.toPersistence(request));
  }

  async update(request: JobRequest): Promise<void> {
    const current = request.props.version;
    const { _id, version, ...data } = this.toPersistence(request);

    // Fields cleared on the entity (e.g. orderId after an aborted booking)
    // must be removed from Mongo, not left with their old value
    const $set: any = { version: current + 1 };
    const $unset: any = {};
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) $unset[key] = "";
      else $set[key] = value;
    }

    // Optimistic lock: only matches if nobody saved since we loaded it
    const result = await JobRequestModel.updateOne(
      { _id, version: current },
      Object.keys($unset).length ? { $set, $unset } : { $set },
    );
    if (result.matchedCount === 0) throw new ConcurrencyError();
    request.props.version = current + 1;
  }

  async findById(id: string): Promise<JobRequest | null> {
    const doc = await JobRequestModel.findById(id).lean();
    return doc ? this.toDomain(doc) : null;
  }

  async findForArtisan(
    artisanId: string,
    tab: ArtisanRequestTab,
    now: Date,
    page: number,
    limit: number,
  ): Promise<Page<JobRequest>> {
    // $elemMatch so the status/expiry conditions apply to THIS artisan's entry
    const query =
      tab === "requested"
        ? {
            status: "OPEN",
            respondBy: { $gt: now },
            targets: { $elemMatch: { artisanId, status: "REQUESTED" } },
          }
        : {
            status: "OPEN",
            targets: {
              $elemMatch: {
                artisanId,
                status: "QUOTED",
                "quote.expiresAt": { $gt: now },
              },
            },
          };

    return this.paginate(query, { createdAt: -1 }, page, limit);
  }

  async findByClient(
    clientId: string,
    page: number,
    limit: number,
  ): Promise<Page<JobRequest>> {
    return this.paginate({ clientId }, { createdAt: -1 }, page, limit);
  }

  async countOpenByClient(clientId: string): Promise<number> {
    return JobRequestModel.countDocuments({
      clientId,
      status: { $in: ["OPEN", "BOOKING"] },
    });
  }

  async findNeedingMaintenance(
    now: Date,
    staleBookingBefore: Date,
    limit: number,
  ): Promise<JobRequest[]> {
    const docs = await JobRequestModel.find({
      $or: [
        { status: "OPEN", respondBy: { $lte: now } },
        {
          status: "OPEN",
          targets: {
            $elemMatch: { status: "QUOTED", "quote.expiresAt": { $lte: now } },
          },
        },
        { status: "BOOKING", bookingStartedAt: { $lte: staleBookingBefore } },
      ],
    })
      .limit(limit)
      .lean();
    return docs.map((d) => this.toDomain(d));
  }

  private async paginate(
    query: any,
    sort: any,
    page: number,
    limit: number,
  ): Promise<Page<JobRequest>> {
    const [docs, total] = await Promise.all([
      JobRequestModel.find(query)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      JobRequestModel.countDocuments(query),
    ]);
    return {
      data: docs.map((d) => this.toDomain(d)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  private toPersistence(request: JobRequest): any {
    const { id, ...rest } = request.props;
    return { _id: id, ...rest };
  }

  private toDomain(doc: any): JobRequest {
    const { _id, ...rest } = doc;
    return new JobRequest({ id: _id, ...rest } as JobRequestProps);
  }
}
