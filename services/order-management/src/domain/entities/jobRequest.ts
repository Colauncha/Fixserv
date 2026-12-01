import { BadRequestError } from "@fixserv-colauncha/shared";

// =====================================================================
// JobRequest = a client's repair request broadcast to nearby, matching
// artisans. Each artisan it was sent to is a "target" and can send ONE
// quote. When the client accepts a quote, a normal Order is created
// (see JobRequestService.acceptQuote) and the rest of the order flow
// (start work, complete, release, disputes) is unchanged.
//
// Request status:  OPEN -> BOOKING -> BOOKED
//                  OPEN -> CANCELLED (client) | EXPIRED (no quotes in time)
// Target status:   REQUESTED -> QUOTED -> BOOKED | NOT_SELECTED
//                  REQUESTED -> DECLINED | EXPIRED
//                  QUOTED -> QUOTE_WITHDRAWN (artisan) | QUOTE_REJECTED
//                            (client) | QUOTE_EXPIRED (4h passed)
// =====================================================================

export const REQUEST_RESPONSE_WINDOW_HOURS = 12; // artisans have 12h to quote
export const QUOTE_VALIDITY_HOURS = 4; // client has 4h to accept a quote
export const PLATFORM_FEE_PERCENT =
  Number(process.env.PLATFORM_FEE_PERCENT) || 0.05; // keep in sync with wallet-service
export const MAX_QUOTE_ITEMS = 10;
// A BOOKING older than this is assumed crashed and gets recovered
export const BOOKING_STALE_MINUTES = 10;

const HOUR = 60 * 60 * 1000;

export type ServiceMode = "WORKSHOP_DROP_OFF" | "HOME_VISIT";
export const SERVICE_MODES: ServiceMode[] = ["WORKSHOP_DROP_OFF", "HOME_VISIT"];

export type RepairDuration =
  | "UNDER_1_HOUR"
  | "1_3_HOURS"
  | "SAME_DAY"
  | "2_PLUS_DAYS";
export const REPAIR_DURATIONS: RepairDuration[] = [
  "UNDER_1_HOUR",
  "1_3_HOURS",
  "SAME_DAY",
  "2_PLUS_DAYS",
];

export type JobRequestStatus =
  | "OPEN"
  | "BOOKING"
  | "BOOKED"
  | "CANCELLED"
  | "EXPIRED";

export type TargetStatus =
  | "REQUESTED"
  | "QUOTED"
  | "DECLINED"
  | "QUOTE_WITHDRAWN"
  | "QUOTE_REJECTED"
  | "QUOTE_EXPIRED"
  | "BOOKED"
  | "NOT_SELECTED"
  | "EXPIRED";

export interface QuoteItem {
  label: string;
  amount: number;
}

export interface Quote {
  id: string;
  items: QuoteItem[];
  duration: RepairDuration;
  note?: string;
  total: number; // what the client pays (locked in escrow)
  commissionRate: number;
  commission: number; // Fixserv's cut, taken on release
  artisanReceives: number;
  // Workmanship guarantee snapshot at quote time (0 = none, 7 = "7-day
  // guarantee" badge). Starts counting when the client confirms the job.
  guaranteeDays: number;
  sentAt: Date;
  expiresAt: Date;
}

export interface RequestTarget {
  artisanId: string;
  artisanName?: string;
  artisanRating?: number;
  serviceId?: string; // artisan's best-matching service (used for the order)
  distanceKm: number;
  status: TargetStatus;
  respondedAt?: Date;
  quote?: Quote;
}

export interface UploadedProduct {
  id: string;
  imageUrl: string;
  description: string;
  objectName: string;
  uploadedAt: Date;
}

export interface RequestLocation {
  latitude: number;
  longitude: number;
  area?: string; // e.g. "Yaba" — what artisans see (never exact coordinates)
}

export interface PreferredWindow {
  start: Date;
  end: Date;
}

export interface JobRequestProps {
  id: string;
  clientId: string;
  clientName: string;
  product: UploadedProduct;
  deviceType: string;
  deviceBrand: string;
  deviceModel: string;
  title: string; // e.g. "iPhone 12 Pro screen cracked"
  description?: string;
  serviceMode: ServiceMode;
  preferredWindow?: PreferredWindow;
  budget?: number;
  location: RequestLocation;
  targets: RequestTarget[];
  status: JobRequestStatus;
  respondBy: Date;
  createdAt: Date;
  updatedAt: Date;
  version: number; // optimistic locking (see JobRequestRepository.update)
  acceptedArtisanId?: string;
  orderId?: string;
  bookingStartedAt?: Date;
}

// Rough ETA used as the order's estimatedCompletionDate
export function estimateCompletion(duration: RepairDuration, from: Date): Date {
  const hours: Record<RepairDuration, number> = {
    UNDER_1_HOUR: 1,
    "1_3_HOURS": 3,
    SAME_DAY: 12,
    "2_PLUS_DAYS": 48,
  };
  return new Date(from.getTime() + hours[duration] * HOUR);
}

// Validates line items and computes total / commission / artisan payout
export function buildQuote(
  id: string,
  items: QuoteItem[],
  duration: RepairDuration,
  note: string | undefined,
  now: Date,
  guaranteeDays = 0,
): Quote {
  if (!Array.isArray(items) || items.length === 0) {
    throw new BadRequestError("A quote needs at least one item");
  }
  if (items.length > MAX_QUOTE_ITEMS) {
    throw new BadRequestError(`A quote can have at most ${MAX_QUOTE_ITEMS} items`);
  }
  if (!REPAIR_DURATIONS.includes(duration)) {
    throw new BadRequestError(
      `duration must be one of ${REPAIR_DURATIONS.join(", ")}`,
    );
  }

  const cleanItems = items.map((item) => {
    const label = String(item?.label ?? "").trim();
    const amount = Number(item?.amount);
    if (!label || label.length > 80) {
      throw new BadRequestError("Each item needs a label (max 80 characters)");
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestError(`Amount for "${label}" must be greater than 0`);
    }
    return { label, amount: Math.round(amount * 100) / 100 };
  });

  const total = cleanItems.reduce((sum, i) => sum + i.amount, 0);
  const commission = Math.round(total * PLATFORM_FEE_PERCENT * 100) / 100;

  return {
    id,
    items: cleanItems,
    duration,
    note: note?.trim().slice(0, 500) || undefined,
    total,
    commissionRate: PLATFORM_FEE_PERCENT,
    commission,
    artisanReceives: Math.round((total - commission) * 100) / 100,
    guaranteeDays,
    sentAt: now,
    expiresAt: new Date(now.getTime() + QUOTE_VALIDITY_HOURS * HOUR),
  };
}

export class JobRequest {
  constructor(public props: JobRequestProps) {}

  get id() {
    return this.props.id;
  }
  get status() {
    return this.props.status;
  }

  static create(
    input: Omit<
      JobRequestProps,
      "status" | "respondBy" | "createdAt" | "updatedAt" | "version"
    >,
    now = new Date(),
  ): JobRequest {
    if (!input.targets.length) {
      throw new BadRequestError("A request must be sent to at least one artisan");
    }
    return new JobRequest({
      ...input,
      status: "OPEN",
      respondBy: new Date(now.getTime() + REQUEST_RESPONSE_WINDOW_HOURS * HOUR),
      createdAt: now,
      updatedAt: now,
      version: 0,
    });
  }

  // ---------- artisan actions ----------

  submitQuote(
    artisanId: string,
    quote: Quote,
    now = new Date(),
  ) {
    this.assertOpen();
    if (now >= this.props.respondBy) {
      throw new BadRequestError("This request is no longer accepting quotes");
    }
    const target = this.target(artisanId);
    if (target.status !== "REQUESTED" && target.status !== "QUOTE_WITHDRAWN") {
      throw new BadRequestError(
        target.status === "QUOTED"
          ? "You already sent a quote — edit it instead"
          : `You can't quote on this request (${target.status})`,
      );
    }
    target.quote = quote;
    target.status = "QUOTED";
    target.respondedAt = now;
    this.touch(now);
  }

  // Replaces the quote and restarts its 4h validity
  editQuote(artisanId: string, quote: Quote, now = new Date()) {
    this.assertOpen();
    const target = this.activeQuoteTarget(artisanId, now);
    target.quote = quote;
    target.respondedAt = now;
    this.touch(now);
  }

  withdrawQuote(artisanId: string, now = new Date()) {
    this.assertOpen();
    const target = this.target(artisanId);
    if (target.status !== "QUOTED") {
      throw new BadRequestError("You have no active quote on this request");
    }
    target.status = "QUOTE_WITHDRAWN";
    target.quote = undefined;
    target.respondedAt = now;
    this.touch(now);
  }

  decline(artisanId: string, now = new Date()) {
    this.assertOpen();
    const target = this.target(artisanId);
    if (target.status !== "REQUESTED") {
      throw new BadRequestError(
        target.status === "QUOTED"
          ? "Cancel your quote instead"
          : `This request can't be declined (${target.status})`,
      );
    }
    target.status = "DECLINED";
    target.respondedAt = now;
    this.touch(now);
  }

  // ---------- client actions ----------

  rejectQuote(artisanId: string, now = new Date()) {
    this.assertOpen();
    const target = this.target(artisanId);
    if (target.status !== "QUOTED") {
      throw new BadRequestError("There is no active quote from this artisan");
    }
    target.status = "QUOTE_REJECTED";
    this.touch(now);
  }

  cancel(now = new Date()) {
    this.assertOpen();
    this.props.status = "CANCELLED";
    this.touch(now);
  }

  // Step 1 of accepting: claims the request (saved with a version check, so
  // only one accept can win) and reserves the order id. Returns the target.
  startBooking(artisanId: string, orderId: string, now = new Date()) {
    this.assertOpen();
    const target = this.activeQuoteTarget(artisanId, now);
    this.props.status = "BOOKING";
    this.props.acceptedArtisanId = artisanId;
    this.props.orderId = orderId;
    this.props.bookingStartedAt = now;
    this.touch(now);
    return target;
  }

  // Step 2a: order created + funds locked
  completeBooking(now = new Date()) {
    if (this.props.status !== "BOOKING") {
      throw new BadRequestError(`Request is not being booked (${this.props.status})`);
    }
    for (const t of this.props.targets) {
      if (t.artisanId === this.props.acceptedArtisanId) t.status = "BOOKED";
      else if (t.status === "REQUESTED" || t.status === "QUOTED") {
        t.status = "NOT_SELECTED";
      }
    }
    this.props.status = "BOOKED";
    this.props.bookingStartedAt = undefined;
    this.touch(now);
  }

  // Step 2b: something failed (e.g. low wallet balance) — reopen
  abortBooking(now = new Date()) {
    if (this.props.status !== "BOOKING") return;
    this.props.status = "OPEN";
    this.props.acceptedArtisanId = undefined;
    this.props.orderId = undefined;
    this.props.bookingStartedAt = undefined;
    this.touch(now);
  }

  // ---------- time ----------

  // Applies all deadlines that have passed. Returns true if anything changed.
  applyExpiry(now = new Date()): boolean {
    if (this.props.status !== "OPEN") return false;
    let changed = false;
    const windowClosed = now >= this.props.respondBy;

    for (const t of this.props.targets) {
      if (t.status === "QUOTED" && t.quote && now >= t.quote.expiresAt) {
        t.status = "QUOTE_EXPIRED";
        changed = true;
      } else if (t.status === "REQUESTED" && windowClosed) {
        t.status = "EXPIRED";
        changed = true;
      }
    }

    const hasLiveQuote = this.props.targets.some((t) => t.status === "QUOTED");
    if (windowClosed && !hasLiveQuote) {
      this.props.status = "EXPIRED";
      changed = true;
    }

    if (changed) this.touch(now);
    return changed;
  }

  // ---------- helpers ----------

  target(artisanId: string): RequestTarget {
    const target = this.props.targets.find((t) => t.artisanId === artisanId);
    if (!target) throw new BadRequestError("This request was not sent to you");
    return target;
  }

  private activeQuoteTarget(artisanId: string, now: Date): RequestTarget {
    const target = this.target(artisanId);
    if (target.status !== "QUOTED" || !target.quote) {
      throw new BadRequestError("There is no active quote from this artisan");
    }
    if (now >= target.quote.expiresAt) {
      throw new BadRequestError("This quote has expired");
    }
    return target;
  }

  private assertOpen() {
    const messages: Record<JobRequestStatus, string> = {
      OPEN: "",
      BOOKING: "This request is being booked right now",
      BOOKED: "This request has already been booked",
      CANCELLED: "This request was cancelled",
      EXPIRED: "This request has expired",
    };
    if (this.props.status !== "OPEN") {
      throw new BadRequestError(messages[this.props.status]);
    }
  }

  private touch(now: Date) {
    this.props.updatedAt = now;
  }
}
