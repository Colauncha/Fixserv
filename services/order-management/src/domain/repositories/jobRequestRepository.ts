import { JobRequest } from "../entities/jobRequest";

// Thrown by update() when someone else saved the request first
// (e.g. two artisans quoting at the same moment). The service reloads and
// retries — see JobRequestService.mutate().
export class ConcurrencyError extends Error {
  constructor() {
    super("Job request was modified concurrently");
  }
}

export type ArtisanRequestTab = "requested" | "quoted";

export interface Page<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface JobRequestRepository {
  create(request: JobRequest): Promise<void>;

  // Saves only if version still matches, then bumps it.
  // Throws ConcurrencyError otherwise.
  update(request: JobRequest): Promise<void>;

  findById(id: string): Promise<JobRequest | null>;

  // Artisan tabs. "requested": not yet answered and still within 12h.
  // "quoted": artisan's quote is live (not expired).
  findForArtisan(
    artisanId: string,
    tab: ArtisanRequestTab,
    now: Date,
    page: number,
    limit: number,
  ): Promise<Page<JobRequest>>;

  findByClient(
    clientId: string,
    page: number,
    limit: number,
  ): Promise<Page<JobRequest>>;

  countOpenByClient(clientId: string): Promise<number>;

  // OPEN requests with a passed deadline, and stale BOOKINGs
  findNeedingMaintenance(now: Date, staleBookingBefore: Date, limit: number): Promise<JobRequest[]>;
}
