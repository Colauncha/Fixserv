import { v4 as uuidv4 } from "uuid";
import {
  BadRequestError,
  RedisEventBus,
  publishActivity,
  ACTIVITY_ACTIONS,
} from "@fixserv-colauncha/shared";

import {
  BOOKING_STALE_MINUTES,
  buildQuote,
  estimateCompletion,
  JobRequest,
  QuoteItem,
  RepairDuration,
  RequestTarget,
  ServiceMode,
  SERVICE_MODES,
} from "../../domain/entities/jobRequest";
import {
  ArtisanRequestTab,
  ConcurrencyError,
  JobRequestRepository,
  Page,
} from "../../domain/repositories/jobRequestRepository";
import { OrderRepository } from "../../domain/repositories/orderRepository";
import { OrderAggregate } from "../../domain/aggregates/orderAggregate";
import { Order } from "../../domain/entities/order";
import { OrderService } from "./orderService";
import { StartCodeService } from "./startCodeService";
import { guaranteeDaysFor } from "../../modules_from_other_services/infrastructure/persistence/model/artisanRatesModel";
import { ChatRepository } from "../../domain/repositories/chatRepository";
import {
  findNearbyArtisans,
  getClientById,
} from "../../infrastructure/reuseableWrapper/getUserProfile";
import { WalletClient, orderTitle } from "../../infrastructure/reuseableWrapper/walletClient";
import { OrderCreatedEvent } from "../../events/orderEvents";
import {
  JobRequestClosedEvent,
  JobRequestCreatedEvent,
  QuoteAcceptedEvent,
  QuoteSubmittedEvent,
} from "../../events/jobRequestEvents";

export const NEARBY_RADIUS_KM = 10;
const MAX_ARTISANS_PER_REQUEST = 30; // nearest N matching artisans get it
const CANDIDATE_SERVICES_LIMIT = 300; // services pulled from the text search
const MAX_OPEN_REQUESTS_PER_CLIENT = 5; // anti-spam

export interface CreateJobRequestInput {
  uploadedProductId: string;
  deviceType: string;
  deviceBrand: string;
  deviceModel: string;
  title: string; // what's wrong, e.g. "iPhone 12 Pro screen cracked"
  description?: string;
  serviceMode: ServiceMode;
  preferredWindow?: { start: string | Date; end: string | Date };
  budget?: number;
  location: { latitude: number; longitude: number; area?: string };
}

export interface QuoteInput {
  items: QuoteItem[];
  duration: RepairDuration;
  note?: string;
}

export class JobRequestService {
  private eventBus = RedisEventBus.instance(process.env.REDIS_URL);

  constructor(
    private requests: JobRequestRepository,
    private orders: OrderRepository,
    private orderService: OrderService, // reuses its service text search
    private chats?: ChatRepository,
    private startCodes: StartCodeService = new StartCodeService(),
  ) {}

  // =================== CLIENT ===================

  async createRequest(clientId: string, input: CreateJobRequestInput) {
    const open = await this.requests.countOpenByClient(clientId);
    if (open >= MAX_OPEN_REQUESTS_PER_CLIENT) {
      throw new BadRequestError(
        `You can have at most ${MAX_OPEN_REQUESTS_PER_CLIENT} open requests. Cancel or book one first.`,
      );
    }

    if (!SERVICE_MODES.includes(input.serviceMode)) {
      throw new BadRequestError(
        `serviceMode must be one of ${SERVICE_MODES.join(", ")}`,
      );
    }
    const preferredWindow = this.parseWindow(input.preferredWindow);
    const budget =
      input.budget === undefined || input.budget === null
        ? undefined
        : Number(input.budget);
    if (budget !== undefined && (!Number.isFinite(budget) || budget <= 0)) {
      throw new BadRequestError("budget must be a positive number");
    }

    const client = await getClientById(clientId);
    const product = client.uploadedProducts?.find(
      (p: any) => p.id === input.uploadedProductId,
    );
    if (!product) {
      throw new BadRequestError(
        `Uploaded product with ID ${input.uploadedProductId} not found for this client`,
      );
    }

    // 1) MATCHING: artisans whose services match the problem (same search
    //    as createDraftOrder, wider pool). Results are ranked, so the first
    //    service seen per artisan is their best match. Own services excluded.
    const services = await this.orderService.searchMatchingServices(
      input.title,
      [input.deviceType, input.deviceBrand],
      clientId,
      CANDIDATE_SERVICES_LIMIT,
      input.serviceMode, // home-visit requests only reach artisans who visit
    );
    const bestServiceByArtisan = new Map<string, string>();
    for (const s of services) {
      if (!bestServiceByArtisan.has(s.artisanId)) {
        bestServiceByArtisan.set(s.artisanId, String(s._id));
      }
    }
    if (bestServiceByArtisan.size === 0) {
      throw new BadRequestError(
        "No artisans offer this kind of repair yet. Try describing it differently.",
      );
    }

    // 2) NEARBY: of those, the ones within 10km (nearest first)
    const nearby = await findNearbyArtisans({
      latitude: input.location.latitude,
      longitude: input.location.longitude,
      radiusKm: NEARBY_RADIUS_KM,
      artisanIds: [...bestServiceByArtisan.keys()],
      excludeIds: [clientId],
      limit: MAX_ARTISANS_PER_REQUEST,
    });
    if (nearby.length === 0) {
      throw new BadRequestError(
        await this.explainNoNearby(
          input.location,
          [...bestServiceByArtisan.keys()],
          clientId,
        ),
      );
    }

    const targets: RequestTarget[] = nearby.map((a) => ({
      artisanId: a.artisanId,
      artisanName: a.businessName || a.fullName,
      artisanRating: a.rating,
      serviceId: bestServiceByArtisan.get(a.artisanId),
      distanceKm: a.distanceKm,
      status: "REQUESTED",
    }));

    const request = JobRequest.create({
      id: uuidv4(),
      clientId,
      clientName: client.fullName,
      product,
      deviceType: input.deviceType,
      deviceBrand: input.deviceBrand,
      deviceModel: input.deviceModel,
      title: input.title.trim(),
      description: input.description?.trim(),
      serviceMode: input.serviceMode,
      preferredWindow,
      budget,
      location: {
        latitude: input.location.latitude,
        longitude: input.location.longitude,
        area: input.location.area?.trim(),
      },
      targets,
    });
    await this.requests.create(request);

    await this.publish(
      new JobRequestCreatedEvent({
        requestId: request.id,
        clientId,
        artisanIds: targets.map((t) => t.artisanId),
        title: request.props.title,
        area: request.props.location.area,
        respondBy: request.props.respondBy.toISOString(),
      }),
    );

    return this.toClientView(request);
  }

  async listMyRequests(clientId: string, page: number, limit: number) {
    const result = await this.requests.findByClient(clientId, page, limit);
    return this.mapPage(result, (r) => this.toClientView(r));
  }

  async getMyRequest(requestId: string, clientId: string) {
    const request = await this.loadForClient(requestId, clientId);
    return this.toClientView(request);
  }

  async rejectQuote(requestId: string, clientId: string, artisanId: string) {
    const request = await this.mutate(requestId, (r) => {
      this.assertClient(r, clientId);
      r.rejectQuote(artisanId);
    });
    return this.toClientView(request);
  }

  async cancelRequest(requestId: string, clientId: string) {
    const request = await this.mutate(requestId, (r) => {
      this.assertClient(r, clientId);
      r.cancel();
    });
    await this.publish(
      new JobRequestClosedEvent({
        requestId,
        clientId,
        reason: "CANCELLED",
        artisanIds: request.props.targets.map((t) => t.artisanId),
      }),
    );
    return this.toClientView(request);
  }

  // Client accepts one artisan's quote -> real Order, money locked in escrow.
  async acceptQuote(requestId: string, clientId: string, artisanId: string) {
    const orderId = uuidv4();

    // 1) Claim the request (version-checked save: if two accepts race, or
    //    the artisan edits at the same moment, only one wins)
    const request = await this.mutate(requestId, (r) => {
      this.assertClient(r, clientId);
      r.startBooking(artisanId, orderId);
    });
    const target = request.target(artisanId);
    const quote = target.quote!;

    let order: Order;
    try {
      // 2) Create the order through the normal aggregate, already ACCEPTED
      //    (sending a quote = the artisan agreed to the job)
      const client = await getClientById(clientId);
      const aggregate = OrderAggregate.createNew(
        clientId,
        artisanId,
        target.serviceId ?? `job-request:${requestId}`,
        quote.total,
        client.deliveryAddress,
        [request.props.product],
        request.props.deviceType,
        request.props.deviceBrand,
        request.props.deviceModel,
        request.props.title,
        orderId,
      );
      aggregate.acceptOrder(estimateCompletion(quote.duration, new Date()));
      order = await this.orders.save(aggregate.order);

      // 3) Lock the client's money (throws e.g. on insufficient balance)
      try {
        await WalletClient.lockFundsForOrder(clientId, orderId, quote.total, {
          artisanId: order.artisanId,
          title: request.props.title || orderTitle(order),
        });
      } catch (walletError) {
        await this.orders.delete(orderId);
        throw walletError;
      }
    } catch (error) {
      // Reopen the request so the client can top up and try again
      await this.mutate(requestId, (r) => r.abortBooking()).catch((e) =>
        console.error(`abortBooking failed for ${requestId}:`, e.message),
      );
      throw error;
    }

    // 4) Mark booked; everyone else -> NOT_SELECTED
    const booked = await this.mutate(requestId, (r) => r.completeBooking());

    // 5) The client's 4-digit start code (artisan must enter it to start),
    //    and turn this artisan's questions chat into the job chat
    const startCode = await this.startCodes.issue(orderId, clientId);
    await this.chats
      ?.linkOrder(requestId, artisanId, orderId)
      .catch((e) => console.error(`Chat link failed for ${orderId}:`, e.message));

    await this.publish(
      new OrderCreatedEvent({
        orderId,
        clientId,
        artisanId,
        serviceId: order.serviceId,
        price: quote.total,
        title: request.props.title,
        clientAddress: order.clientAddress,
        createdAt: order.createdAt.toISOString(),
        source: "QUOTE", // notifications: QuoteAccepted sends the messages
      }),
    );
    await this.publish(
      new QuoteAcceptedEvent({
        requestId,
        orderId,
        clientId,
        artisanId,
        notSelectedArtisanIds: booked.props.targets
          .filter((t) => t.status === "NOT_SELECTED")
          .map((t) => t.artisanId),
        total: quote.total,
      }),
    );
    await publishActivity({
      action: ACTIVITY_ACTIONS.ORDER_CREATED,
      actorId: clientId,
      actorRole: "CLIENT",
      targetId: orderId,
      targetType: "ORDER",
      service: "order-service",
      metadata: { artisanId, requestId, quoteId: quote.id, price: quote.total },
    }).catch(() => undefined);

    return {
      order,
      startCode: { code: startCode, used: false },
      request: this.toClientView(booked),
    };
  }

  // =================== ARTISAN ===================

  async listForArtisan(
    artisanId: string,
    tab: ArtisanRequestTab,
    page: number,
    limit: number,
  ) {
    const result = await this.requests.findForArtisan(
      artisanId,
      tab,
      new Date(),
      page,
      limit,
    );
    return this.mapPage(result, (r) => this.toArtisanView(r, artisanId));
  }

  async getForArtisan(requestId: string, artisanId: string) {
    const request = await this.requests.findById(requestId);
    if (!request) throw new BadRequestError("Request not found");
    return this.toArtisanView(request, artisanId); // throws if not sent to them
  }

  async submitQuote(requestId: string, artisanId: string, input: QuoteInput) {
    const quote = buildQuote(
      uuidv4(),
      input.items,
      input.duration,
      input.note,
      new Date(),
      await guaranteeDaysFor(artisanId), // artisan's 7-day guarantee setting
    );
    const request = await this.mutate(requestId, (r) =>
      r.submitQuote(artisanId, quote),
    );
    await this.publishQuote(request, artisanId, false);
    return this.toArtisanView(request, artisanId);
  }

  async editQuote(requestId: string, artisanId: string, input: QuoteInput) {
    const guaranteeDays = await guaranteeDaysFor(artisanId);
    const request = await this.mutate(requestId, (r) => {
      const existing = r.target(artisanId).quote;
      const quote = buildQuote(
        existing?.id ?? uuidv4(),
        input.items,
        input.duration,
        input.note,
        new Date(),
        guaranteeDays,
      );
      r.editQuote(artisanId, quote);
    });
    await this.publishQuote(request, artisanId, true);
    return this.toArtisanView(request, artisanId);
  }

  async withdrawQuote(requestId: string, artisanId: string) {
    const request = await this.mutate(requestId, (r) => r.withdrawQuote(artisanId));
    return this.toArtisanView(request, artisanId);
  }

  async declineRequest(requestId: string, artisanId: string) {
    const request = await this.mutate(requestId, (r) => r.decline(artisanId));
    return this.toArtisanView(request, artisanId);
  }

  // =================== MAINTENANCE ===================

  // Runs every few minutes (src/index.ts). Applies passed deadlines and
  // recovers bookings that crashed half-way. Safe on many replicas: every
  // save is version-checked.
  async runMaintenance(): Promise<void> {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - BOOKING_STALE_MINUTES * 60 * 1000);
    const due = await this.requests.findNeedingMaintenance(now, staleBefore, 200);

    for (const stale of due) {
      try {
        if (stale.status === "BOOKING") {
          // Did the order get created before the crash?
          const order = stale.props.orderId
            ? await this.orders.findById(stale.props.orderId)
            : null;
          await this.mutate(stale.id, (r) =>
            order ? r.completeBooking() : r.abortBooking(),
          );
          continue;
        }

        const updated = await this.mutate(stale.id, (r) => {
          r.applyExpiry(now);
        });
        if (updated.status === "EXPIRED") {
          await this.publish(
            new JobRequestClosedEvent({
              requestId: updated.id,
              clientId: updated.props.clientId,
              reason: "EXPIRED",
              artisanIds: updated.props.targets.map((t) => t.artisanId),
            }),
          );
        }
      } catch (error: any) {
        console.error(`Job request maintenance failed for ${stale.id}:`, error.message);
      }
    }
  }

  // =================== helpers ===================

  // Matching artisans exist but none are within 10km. Look up to 50km for
  // the nearest one so the message says WHY (too far vs. no location set).
  private async explainNoNearby(
    location: { latitude: number; longitude: number },
    matchingArtisanIds: string[],
    clientId: string,
  ): Promise<string> {
    const base = `No matching artisans within ${NEARBY_RADIUS_KM}km of you right now.`;
    try {
      const [nearest] = await findNearbyArtisans({
        latitude: location.latitude,
        longitude: location.longitude,
        radiusKm: 50,
        artisanIds: matchingArtisanIds,
        excludeIds: [clientId],
        limit: 1,
      });
      if (nearest) return `${base} The nearest one is ${nearest.distanceKm}km away.`;
      return `${base} ${matchingArtisanIds.length} artisan(s) offer this repair, but none of them have shared their location within 50km yet.`;
    } catch {
      return base;
    }
  }

  // Load -> apply change -> version-checked save. On a concurrent save,
  // reload and re-apply (the change re-validates against fresh state).
  private async mutate(
    requestId: string,
    change: (r: JobRequest) => void,
    attempts = 3,
  ): Promise<JobRequest> {
    for (let i = 0; i < attempts; i++) {
      const request = await this.requests.findById(requestId);
      if (!request) throw new BadRequestError("Request not found");

      // Lazily apply deadlines first so stale quotes can't be acted on
      request.applyExpiry();
      change(request);

      try {
        await this.requests.update(request);
        return request;
      } catch (error) {
        if (!(error instanceof ConcurrencyError) || i === attempts - 1) throw error;
      }
    }
    throw new BadRequestError("Please try again"); // unreachable
  }

  private async loadForClient(requestId: string, clientId: string) {
    const request = await this.requests.findById(requestId);
    if (!request) throw new BadRequestError("Request not found");
    this.assertClient(request, clientId);
    return request;
  }

  private assertClient(request: JobRequest, clientId: string) {
    if (request.props.clientId !== clientId) {
      throw new BadRequestError("Request not found");
    }
  }

  private parseWindow(window?: { start: string | Date; end: string | Date }) {
    if (!window) return undefined;
    const start = new Date(window.start);
    const end = new Date(window.end);
    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) {
      throw new BadRequestError("preferredWindow needs a valid start before end");
    }
    return { start, end };
  }

  private async publishQuote(request: JobRequest, artisanId: string, isEdit: boolean) {
    const quote = request.target(artisanId).quote!;
    await this.publish(
      new QuoteSubmittedEvent({
        requestId: request.id,
        clientId: request.props.clientId,
        artisanId,
        quoteId: quote.id,
        total: quote.total,
        isEdit,
        expiresAt: quote.expiresAt.toISOString(),
      }),
    );
  }

  // Events must never fail the user's action
  private async publish(event: any) {
    try {
      await this.eventBus.publish("order_events", event);
    } catch (error: any) {
      console.error(`Failed to publish ${event.eventName}:`, error.message);
    }
  }

  private mapPage<T>(page: Page<JobRequest>, map: (r: JobRequest) => T) {
    return { ...page, data: page.data.map(map) };
  }

  private secondsLeft(until: Date) {
    return Math.max(0, Math.floor((new Date(until).getTime() - Date.now()) / 1000));
  }

  // "Tunde Adewale" -> "Tunde A."
  private shortName(fullName?: string) {
    const [first, last] = (fullName ?? "").trim().split(/\s+/);
    return last ? `${first} ${last[0].toUpperCase()}.` : first || "Client";
  }

  // What the CLIENT sees: their request + every live quote
  private toClientView(r: JobRequest) {
    const p = r.props;
    const quotes = p.targets
      .filter((t) => t.quote && (t.status === "QUOTED" || t.status === "BOOKED"))
      .map((t) => ({
        artisanId: t.artisanId,
        artisanName: t.artisanName,
        artisanRating: t.artisanRating,
        distanceKm: t.distanceKm,
        status: t.status,
        ...t.quote!,
        // the client sees what they pay, not the artisan's payout
        commission: undefined,
        commissionRate: undefined,
        artisanReceives: undefined,
        expiresInSeconds: this.secondsLeft(t.quote!.expiresAt),
      }))
      .sort((a, b) => a.total - b.total);

    return {
      id: p.id,
      status: p.status,
      title: p.title,
      description: p.description,
      deviceType: p.deviceType,
      deviceBrand: p.deviceBrand,
      deviceModel: p.deviceModel,
      product: p.product,
      serviceMode: p.serviceMode,
      preferredWindow: p.preferredWindow,
      budget: p.budget,
      location: p.location,
      sentToCount: p.targets.length,
      quoteCount: quotes.length,
      quotes,
      respondBy: p.respondBy,
      respondInSeconds: this.secondsLeft(p.respondBy),
      orderId: p.status === "BOOKED" ? p.orderId : undefined,
      acceptedArtisanId: p.status === "BOOKED" ? p.acceptedArtisanId : undefined,
      createdAt: p.createdAt,
    };
  }

  // What an ARTISAN sees: the job, their own status/quote, never other
  // artisans' quotes and never the client's exact coordinates
  private toArtisanView(r: JobRequest, artisanId: string) {
    const p = r.props;
    const me = r.target(artisanId);
    return {
      id: p.id,
      requestStatus: p.status,
      myStatus: me.status,
      title: p.title,
      description: p.description,
      deviceType: p.deviceType,
      deviceBrand: p.deviceBrand,
      deviceModel: p.deviceModel,
      product: p.product,
      serviceMode: p.serviceMode,
      preferredWindow: p.preferredWindow,
      budget: p.budget,
      client: { id: p.clientId, name: this.shortName(p.clientName) },
      area: p.location.area,
      distanceKm: me.distanceKm,
      respondBy: p.respondBy,
      respondInSeconds: this.secondsLeft(p.respondBy),
      myQuote: me.quote
        ? { ...me.quote, expiresInSeconds: this.secondsLeft(me.quote.expiresAt) }
        : undefined,
      orderId: me.status === "BOOKED" ? p.orderId : undefined,
      createdAt: p.createdAt,
    };
  }
}
