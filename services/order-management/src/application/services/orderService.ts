import { Order, RejectionReason } from "../../domain/entities/order";
import { OrderRepository } from "../../domain/repositories/orderRepository";

import {
  BadRequestError,
  RedisEventBus,
  publishActivity,
  ACTIVITY_ACTIONS,
  redis,
} from "@fixserv-colauncha/shared";

import { OrderAggregate } from "../../domain/aggregates/orderAggregate";
import {
  getClientById,
  getServiceById,
  getUserById,
} from "../../infrastructure/reuseableWrapper/getUserProfile";
import { EscrowService } from "./escrowService";
import {
  ArtisanOrderNotificationEvent,
  OrderAcceptedEvent,
  OrderCreatedEvent,
  OrderExpiredEvent,
  OrderRejectedEvent,
  PaymentInitiatedEvent,
  PaymentReleasedEvent,
  WorkCompletedEvent,
  WorkStartedEvent,
  OrderCancelledEvent,
  DisputeResolvedEvent,
} from "../../events/orderEvents";
import { WalletClient, orderTitle } from "../../infrastructure/reuseableWrapper/walletClient";
import { OrderModel } from "../../infrastructure/persistence/models/orderModel";

// SafePay: if the client neither confirms nor disputes within this many hours
// of the artisan marking the job done, the money is released automatically.
export const SAFEPAY_AUTO_RELEASE_HOURS = 24;
import { IServiceRepository } from "../../modules_from_other_services/domain/repository/serviceRepository";
import { ServiceModel } from "../../modules_from_other_services/infrastructure/persistence/model/serviceModel";
import { v4 as uuidv4 } from "uuid";
import { StartCodeService } from "./startCodeService";

// "Quote after inspection" services have no fixed price, so they can't be
// booked directly — the client sends a job request and accepts a quote.
function assertDirectlyBookable(service: any) {
  if (
    service?.pricingType === "QUOTE_AFTER_INSPECTION" ||
    !(Number(service?.details?.price) > 0)
  ) {
    throw new BadRequestError(
      "This service is priced after inspection. Send a repair request to get a quote.",
    );
  }
}

// Who is calling (from the token). role ADMIN may act on any order.
export type OrderActor = { id: string; role: string };

// Parties (and admins) only. Says "not found" so ids can't be probed.
export function assertOrderParty(
  order: { clientId: string; artisanId: string },
  actor: OrderActor,
  allowed: Array<"CLIENT" | "ARTISAN"> = ["CLIENT", "ARTISAN"],
) {
  if (actor.role === "ADMIN") return;
  const ok =
    (allowed.includes("CLIENT") && actor.role === "CLIENT" && order.clientId === actor.id) ||
    (allowed.includes("ARTISAN") && actor.role === "ARTISAN" && order.artisanId === actor.id);
  if (!ok) throw new BadRequestError("Order not found");
}

export class OrderService {
  private eventBus = RedisEventBus.instance(process.env.REDIS_URL);

  constructor(
    private serviceRepository: IServiceRepository,
    private orderRepository: OrderRepository,
    private startCodes: StartCodeService = new StartCodeService(),
  ) {}
  async createOrder(
    clientId: string,
    artisanId: string,
    serviceId: string,
    price: number,
    clientAddress: object,
    uploadedProductId: string,
    deviceType: string,
    deviceBrand: string,
    deviceModel: string,
    serviceRequired: string,
  ): Promise<Order> {
    const service = await getServiceById(serviceId);

    // A person can be both CLIENT and ARTISAN (same id, same wallet).
    // Hiring yourself would lock and release funds in the same wallet.
    if (service.artisanId === clientId) {
      throw new BadRequestError("You cannot book your own service");
    }
    assertDirectlyBookable(service);

    const client = await getClientById(clientId);

    console.log("Client ID from object:", client.id);
    console.log("service:", service);

    const matchedProduct = client.uploadedProducts.find(
      (prod: any) => prod.id === uploadedProductId,
    );

    if (!matchedProduct) {
      throw new BadRequestError(
        `Uploaded product with ID ${uploadedProductId} not found for this client`,
      );
    }

    const orderAggregate = OrderAggregate.createNew(
      client.id,
      service.artisanId,
      service.id,
      service.details.price,
      client.deliveryAddress,
      // client.uploadedProducts.id
      [matchedProduct],
      deviceType,
      deviceBrand,
      deviceModel,
      serviceRequired,
    );

    const saveOrder = await this.orderRepository.save(orderAggregate.order);

    // Lock funds in client wallet
    await WalletClient.lockFundsForOrder(
      client.id,
      saveOrder.id,
      saveOrder.price,
      { artisanId: saveOrder.artisanId, title: orderTitle(saveOrder) },
    );

    //PUBLISH Event//
    const event = new OrderCreatedEvent({
      orderId: saveOrder.id,
      clientId: client.id,
      artisanId: service.artisanId,
      serviceId: service.id,
      price: service.details.price,
      title: service.details.title,
      clientAddress: client.deliveryAddress,
      createdAt: saveOrder.createdAt.toISOString(),
    });
    await this.eventBus.publish("order_events", event);

    return saveOrder;
  }

  async getOrder(orderId: string): Promise<Order | null> {
    const order = await this.orderRepository.findById(orderId);

    if (!order) {
      throw new BadRequestError("No Order with that Id found");
    }
    return order;
  }

  async getPublicOrders(): Promise<Order[]> {
    return await this.orderRepository.findPublicOrders();
  }

  async deleteOrder(orderId: string): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) {
      throw new BadRequestError("Order not found");
    }

    await this.orderRepository.delete(orderId);
  }

  async getArtisanWorkStats(artisanId: string): Promise<{
    artisanId: string;
    completedOrders: number;
    description: string;
  }> {
    const completedOrders =
      await this.orderRepository.countCompletedByArtisan(artisanId);

    return {
      artisanId,
      completedOrders,
      description: `${completedOrders} repair${completedOrders !== 1 ? "s" : ""} completed`,
    };
  }

  async initiatePayment(orderId: string): Promise<string> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) throw new BadRequestError("Order not found");

    const reference = `fixserv-${orderId}-${Date.now()}`;
    order.paymentReference = reference;
    await EscrowService.initiatePayment(order);
    await this.orderRepository.update(order);

    const event = new PaymentInitiatedEvent({
      orderId,
      escrowStatus: "IN_ESCROW",
    });

    await this.eventBus.publish("OrderPaymentInitiated", event);
    return reference;
  }

  async markOrderAsCompleted(orderId: string): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) throw new BadRequestError("Order not found");

    const aggregate = new OrderAggregate(order);
    aggregate.completeOrder();

    await this.orderRepository.update(aggregate.order);
  }

  // actor = the client confirming the job (or an admin). Left out by the
  // 24-hour auto-release job, which runs inside the service.
  async releasePayment(orderId: string, actor?: OrderActor): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) throw new BadRequestError("Order not found");
    if (actor) assertOrderParty(order, actor, ["CLIENT"]);

    //const aggregate = new OrderAggregate(order);
    //aggregate.releasePayment();

    if (order.status !== "WORK_COMPLETED") {
      throw new BadRequestError(
        "Order must be marked as WORK_COMPLETED before releasing payment",
      );
    }

    await WalletClient.releaseFundsToArtisan(order.id, order.artisanId);

    //previous working fix
    // await EscrowService.releasePayment(order);

    // await this.orderRepository.update(aggregate.order);

    // ✅ Use aggregate
    const aggregate = new OrderAggregate(order);
    aggregate.completeOrder();

    await this.orderRepository.update(aggregate.order);
    const event = new PaymentReleasedEvent({
      orderId,
      artisanId: order.artisanId,
      clientId: order.clientId,
      amount: order.price,
      deviceType: order.deviceType?.toString() || "",
      deviceBrand: order.deviceBrand?.toString() || "",
      deviceModel: order.deviceModel?.toString() || "",
      serviceRequired: order.serviceRequired?.toString() || "",
    });
    // await this.eventBus.publish("OrderPaymentReleased", event);
    await this.eventBus.publish("order_events", event);

    await publishActivity({
      action: ACTIVITY_ACTIONS.ORDER_COMPLETED,
      actorId: order.clientId,
      actorRole: "CLIENT",
      targetId: orderId,
      targetType: "ORDER",
      service: "order-service",
      metadata: { artisanId: order.artisanId },
    });
  }

  // Runs from the maintenance timer (index.ts). Disputed orders are not
  // WORK_COMPLETED any more, so they are never auto-released.
  async autoReleaseCompletedWork(limit = 50): Promise<number> {
    const cutoff = new Date(Date.now() - SAFEPAY_AUTO_RELEASE_HOURS * 60 * 60 * 1000);
    const due = await OrderModel.find(
      {
        status: "WORK_COMPLETED",
        statusHistory: {
          $elemMatch: { status: "WORK_COMPLETED", timestamp: { $lte: cutoff } },
        },
      },
      { _id: 1 },
    )
      .limit(limit)
      .lean();

    let released = 0;
    for (const { _id } of due) {
      try {
        await this.releasePayment(String(_id));
        released++;
        console.log(`⏱️ SafePay auto-released for order ${_id}`);
      } catch (error: any) {
        console.error(`Auto-release failed for order ${_id}:`, error.message);
      }
    }
    return released;
  }

  // Client or artisan of the order (or an admin), after work has started.
  // Stops the 24-hour auto-release; an admin resolves it.
  async markAsDisputed(
    orderId: string,
    actor: OrderActor,
    input: { disputeId?: string; reason?: string } = {},
  ): Promise<{ disputeId: string }> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) throw new BadRequestError("Order not found");
    assertOrderParty(order, actor);

    const disputeId = String(input.disputeId || uuidv4()).slice(0, 64);
    const reason = input.reason ? String(input.reason).trim().slice(0, 500) : undefined;
    const aggregate = new OrderAggregate(order);
    aggregate.markDisputed(disputeId, actor.role, reason);

    await this.orderRepository.update(aggregate.order);
    return { disputeId };
  }

  // New methods for artisan response
  async acceptOrder(
    orderId: string,
    artisanId: string,
    estimatedCompletionDate?: Date,
  ): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) throw new BadRequestError("Order not found");

    // Verify artisan ownership
    if (order.artisanId !== artisanId) {
      throw new BadRequestError(
        "You are not authorized to respond to this order",
      );
    }

    const aggregate = new OrderAggregate(order);
    aggregate.acceptOrder(estimatedCompletionDate);

    await this.orderRepository.update(aggregate.order);

    // Publish event
    const event = new OrderAcceptedEvent({
      orderId: order.id,
      artisanId: order.artisanId,
      clientId: order.clientId,
      acceptedAt: new Date().toISOString(),
      estimatedCompletionDate: estimatedCompletionDate?.toISOString(),
    });
    await this.eventBus.publish("order_events", event);

    await publishActivity({
      action: ACTIVITY_ACTIONS.ORDER_ACCEPTED,
      actorId: artisanId,
      actorRole: "ARTISAN",
      targetId: orderId,
      targetType: "ORDER",
      service: "order-service",
      metadata: {
        clientId: order.clientId,
        estimatedCompletionDate: estimatedCompletionDate?.toISOString(),
      },
    });
  }

  async rejectOrder(
    orderId: string,
    artisanId: string,
    reason: RejectionReason,
    note?: string,
  ): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) throw new BadRequestError("Order not found");

    // Verify artisan ownership
    if (order.artisanId !== artisanId) {
      throw new BadRequestError(
        "You are not authorized to respond to this order",
      );
    }

    const aggregate = new OrderAggregate(order);
    aggregate.rejectOrder(reason, note);

    await this.orderRepository.update(aggregate.order);

    // Release locked funds back to client since order is rejected
    await WalletClient.refundClient(order.id, order.clientId);

    // Publish event
    const event = new OrderRejectedEvent({
      orderId: order.id,
      artisanId: order.artisanId,
      clientId: order.clientId,
      rejectedAt: new Date().toISOString(),
      rejectionReason: reason,
      rejectionNote: note,
    });
    await this.eventBus.publish("order_events", event);

    await publishActivity({
      action: ACTIVITY_ACTIONS.ORDER_REJECTED,
      actorId: artisanId,
      actorRole: "ARTISAN",
      targetId: orderId,
      targetType: "ORDER",
      service: "order-service",
      metadata: { clientId: order.clientId, rejectionReason: reason },
    });
  }

  // startCode: the client's 4-digit code (required when the order has one —
  // all quote bookings do; see StartCodeService)
  async startWork(
    orderId: string,
    artisanId: string,
    startCode?: string,
  ): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) throw new BadRequestError("Order not found");

    if (order.artisanId !== artisanId) {
      throw new BadRequestError("You are not authorized to work on this order");
    }

    const aggregate = new OrderAggregate(order);
    aggregate.startWork(); // validates status first (in memory)

    // Then the code — so a wrong-status order never burns an attempt
    await this.startCodes.verifyForStart(orderId, startCode);

    await this.orderRepository.update(aggregate.order);

    // Publish work started event
    const event = new WorkStartedEvent({
      orderId: order.id,
      artisanId: order.artisanId,
      clientId: order.clientId,
      startedAt: new Date().toISOString(),
      deviceType: order.deviceType?.toString() || "",
      deviceBrand: order.deviceBrand?.toString() || "",
      deviceModel: order.deviceModel?.toString() || "",
      serviceRequired: order.serviceRequired?.toString() || "",
    });
    await this.eventBus.publish("order_events", event);

    await publishActivity({
      action: ACTIVITY_ACTIONS.ARTISAN_WORK_STARTED,
      actorId: artisanId,
      actorRole: "ARTISAN",
      targetId: orderId,
      targetType: "ORDER",
      service: "order-service",
      metadata: { clientId: order.clientId },
    });
  }

  // ---- 4-digit start code (client side) ----

  // Client's booking screen: shows the code (null if the order has none)
  async getStartCode(orderId: string, clientId: string) {
    const order = await this.orderRepository.findById(orderId);
    if (!order || order.clientId !== clientId) {
      throw new BadRequestError("Order not found");
    }
    return this.startCodes.getForClient(orderId, clientId);
  }

  // Client generates a (new) code — only before the job has started
  async issueStartCode(orderId: string, clientId: string): Promise<string> {
    const order = await this.orderRepository.findById(orderId);
    if (!order || order.clientId !== clientId) {
      throw new BadRequestError("Order not found");
    }
    if (order.status !== "ACCEPTED") {
      throw new BadRequestError(
        "A start code can only be generated before the job starts",
      );
    }
    return this.startCodes.issue(orderId, clientId);
  }

  async completeWork(orderId: string, artisanId: string): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) throw new BadRequestError("Order not found");

    if (order.artisanId !== artisanId) {
      throw new BadRequestError(
        "You are not authorized to complete this order",
      );
    }

    const aggregate = new OrderAggregate(order);
    aggregate.markWorkCompleted();

    await this.orderRepository.update(aggregate.order);

    // Publish work completed event
    const event = new WorkCompletedEvent({
      orderId: order.id,
      artisanId: order.artisanId,
      clientId: order.clientId,
      completedAt: new Date().toISOString(),
      deviceType: order.deviceType?.toString() || "",
      deviceBrand: order.deviceBrand?.toString() || "",
      deviceModel: order.deviceModel?.toString() || "",
      serviceRequired: order.serviceRequired?.toString() || "",
    });
    await this.eventBus.publish("order_events", event);

    await publishActivity({
      action: ACTIVITY_ACTIONS.ARTISAN_WORK_COMPLETED,
      actorId: artisanId,
      actorRole: "ARTISAN",
      targetId: orderId,
      targetType: "ORDER",
      service: "order-service",
      metadata: { clientId: order.clientId },
    });
  }

  async getArtisanOrders(artisanId: string, status?: string): Promise<Order[]> {
    return await this.orderRepository.findByArtisanId(artisanId, status);
  }

  async getClientOrders(clientId: string, status?: string): Promise<Order[]> {
    return await this.orderRepository.findByClientId(clientId, status);
  }

  async getPendingOrdersForArtisan(artisanId: string): Promise<Order[]> {
    return await this.orderRepository.findPendingOrdersForArtisan(artisanId);
  }

  // Background job to handle expired orders
  async handleExpiredOrders(): Promise<void> {
    const expiredOrders = await this.orderRepository.findExpiredPendingOrders();

    for (const order of expiredOrders) {
      const aggregate = new OrderAggregate(order);
      aggregate.expireOrder();

      await this.orderRepository.update(aggregate.order);

      // Release funds back to client
      await WalletClient.refundClient(order.id, order.clientId);

      // Publish event
      const event = new OrderExpiredEvent({
        orderId: order.id,
        artisanId: order.artisanId,
        clientId: order.clientId,
        expiredAt: new Date().toISOString(),
      });
      await this.eventBus.publish("order_events", event);
    }
  }
  //async testing(serviceId: string, clientId: string, userId: string) {
  //  const service = await getServiceById(serviceId);
  //  const client = await getClientById(clientId);
  //  const wallet = await WalletClient.getTransactionHistory(userId);
  //  return { service, client, wallet };
  //}
  async testing(serviceId: string, clientId: string, userId: string) {
    const results: any = {};
    const errors: any = {};

    // Fetch all services concurrently but handle errors individually
    const promises = [
      getServiceById(serviceId)
        .then((data) => ({ service: data }))
        .catch((err) => ({ serviceError: err.message })),
      getClientById(clientId)
        .then((data) => ({ client: data }))
        .catch((err) => ({ clientError: err.message })),
      WalletClient.getTransactionHistory(userId)
        .then((data) => ({ wallet: data }))
        .catch((err) => ({ walletError: err.message })),
    ];

    const responses = await Promise.allSettled(promises);

    responses.forEach((response, index) => {
      if (response.status === "fulfilled") {
        Object.assign(results, response.value);
      } else {
        const errorKey = ["serviceError", "clientError", "walletError"][index];
        errors[errorKey] = response.reason?.message || "Unknown error";
      }
    });

    // Log partial failures but don't throw unless everything failed
    if (Object.keys(errors).length > 0) {
      console.warn("⚠️ Some service calls failed:", errors);
    }

    // If we have at least some data, return it with error info
    if (Object.keys(results).length > 0) {
      return {
        ...results,
        ...(Object.keys(errors).length > 0 && { errors }),
      };
    }

    // All calls failed
    throw new BadRequestError(
      "Unable to fetch required data. Please try again later.",
    );
  }

  // Request repair (draftOrder)
  async createDraftOrder(
    clientId: string,
    uploadedProductId: string,
    deviceType: string,
    deviceBrand: string,
    deviceModel: string,
    serviceRequired: string,
  ): Promise<{ draftOrderId: string; matchingServices: any[] }> {
    const client = await getClientById(clientId);
    const matchedProduct = client.uploadedProducts.find(
      (prod: any) => prod.id === uploadedProductId,
    );
    if (!matchedProduct) {
      throw new BadRequestError(
        `Uploaded product with ID ${uploadedProductId} not found for this client`,
      );
    }

    //Create a draft order (temporary, not yet confirmed)
    const draftOrder = {
      id: uuidv4(),
      clientId: client.id,
      uploadedProducts: [matchedProduct],
      deviceType,
      deviceBrand,
      deviceModel,
      serviceRequired,
      status: "DRAFT", // Important: mark as draft
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000), // 30 min expiry
    };

    // Save draft order to repository or cache (Redis is perfect for this)
    // await this.draftOrderRepository.save(draftOrder);
    // OR use Redis for temporary storage:

    if (!redis) {
      throw new Error("Not Initialized");
    }
    await redis.set(
      `draft_order:${draftOrder.id}`,
      JSON.stringify(draftOrder),
      { EX: 1800 },
    );

    // Search for matching services based on what the client described.
    // Excludes the user's own services in the query itself (they may also be
    // an artisan and can't book themselves — see the guard in confirmOrder),
    // so they don't eat into the top-10 results.
    const matchingServices = await this.searchMatchingServices(
      serviceRequired,
      [deviceType, deviceBrand],
      clientId,
    );

    return { draftOrderId: draftOrder.id, matchingServices };
  }

  // Finds the best active services for a repair request.
  //  1. $text search on the "order_services_text" index (title, skillSet,
  //     description): any word order, plural/singular ("repairs" = "repair"),
  //     ranked by relevance, done inside MongoDB with a limit.
  //  2. If nothing matches, fall back to word-prefix regex
  //     ("plumber" -> /\bplumb/ matches "Plumbing").
  // deviceTerms (device type/brand) help ranking: an "iPhone screen" service
  // scores above a generic "screen" one.
  async searchMatchingServices(
    serviceRequired: string,
    deviceTerms: string[] = [],
    excludeArtisanId?: string,
    // createDraftOrder shows the top 10; job requests (JobRequestService)
    // need a wider pool of candidate artisans, so they pass a bigger limit.
    limit = 10,
    // Job requests: only services offered in that mode ("Where you fix it").
    // Services synced before serviceModes existed (null) still match.
    serviceMode?: "WORKSHOP_DROP_OFF" | "HOME_VISIT",
  ): Promise<any[]> {
    const LIMIT = limit;
    const searchText = [serviceRequired, ...deviceTerms]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200);
    if (!searchText) return [];

    const base: any = { isActive: true };
    if (excludeArtisanId) base.artisanId = { $ne: excludeArtisanId };
    if (serviceMode) base.serviceModes = { $in: [serviceMode, null] };

    let services: any[] = [];
    try {
      services = await ServiceModel.find(
        { ...base, $text: { $search: searchText } },
        { score: { $meta: "textScore" } },
      )
        .sort({ score: { $meta: "textScore" }, rating: -1 } as any)
        .limit(LIMIT)
        .lean();
    } catch (error: any) {
      // e.g. text index not built yet — the fallback below still works
      console.error("Service text search failed:", error.message);
    }

    if (!services.length) {
      const prefixes = searchText
        .toLowerCase()
        .split(" ")
        .filter((w) => w.length >= 3)
        .map((w) => new RegExp(`\\b${this.escapeRegex(w.slice(0, 5))}`, "i"));

      if (prefixes.length) {
        services = await ServiceModel.find({
          ...base,
          $or: ["title", "skillSet", "description"].flatMap((field) =>
            prefixes.map((rx) => ({ [field]: rx })),
          ),
        })
          .sort({ rating: -1 })
          .limit(LIMIT)
          .lean();
      }
    }

    return services.map(({ score, ...service }: any) => ({
      ...service,
      id: service._id,
      relevanceScore: score ?? 0,
    }));
  }

  // Escapes regex special characters in user input ("c++" -> "c\+\+")
  private escapeRegex(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  async confirmOrder(
    clientId: string,
    draftOrderId: string,
    selectedServiceId: string,
  ): Promise<Order> {
    // Retrieve draft order
    // const draftOrder = await this.draftOrderRepository.findById(draftOrderId);
    // OR from Redis:
    if (!redis) {
      throw new Error("Not Initialized");
    }
    const draftOrderData = await redis.get(`draft_order:${draftOrderId}`);
    const draftOrder = draftOrderData ? JSON.parse(draftOrderData) : null;

    if (!draftOrder) {
      throw new BadRequestError("Draft order not found or expired");
    }

    if (draftOrder.clientId !== clientId) {
      throw new BadRequestError("Unauthorized access to draft order");
    }

    // Get selected service details
    const service = await getServiceById(selectedServiceId);

    // Same guard as createOrder: no booking your own service
    if (service.artisanId === clientId) {
      throw new BadRequestError("You cannot book your own service");
    }
    assertDirectlyBookable(service);

    const client = await getClientById(clientId);

    console.log("service in confirmOrder:", service);
    console.log("client in confirmOrder:", client);

    // Create the actual order
    const orderAggregate = OrderAggregate.createNew(
      client.id,
      service.artisanId,
      service.id,
      service.details.price, // Use service price, not client-provided
      client.deliveryAddress,
      draftOrder.uploadedProducts,
      draftOrder.deviceType,
      draftOrder.deviceBrand,
      draftOrder.deviceModel,
      draftOrder.serviceRequired,
    );

    const savedOrder = await this.orderRepository.save(orderAggregate.order);

    // Lock funds in client wallet
    await WalletClient.lockFundsForOrder(
      client.id,
      savedOrder.id,
      savedOrder.price,
      { artisanId: savedOrder.artisanId, title: orderTitle(savedOrder) },
    );

    // Delete draft order after confirmation
    // await this.draftOrderRepository.delete(draftOrderId);
    // OR from Redis:
    await redis.del(`draft_order:${draftOrderId}`);

    // Publish Event
    const event = new OrderCreatedEvent({
      orderId: savedOrder.id,
      clientId: client.id,
      artisanId: service.artisanId,
      serviceId: service.id,
      price: service.details.price,
      title: service.details.title,
      clientAddress: client.deliveryAddress,
      createdAt: savedOrder.createdAt.toISOString(),
      source: "DRAFT", // notifications: ArtisanOrderNotification tells the artisan
    });
    await this.eventBus.publish("order_events", event);

    // NEW: Notify the specific artisan about the new order
    const artisanNotificationEvent = new ArtisanOrderNotificationEvent({
      orderId: savedOrder.id,
      artisanId: service.artisanId,
      clientId: client.id,
      serviceId: service.id,
      serviceTitle: service.details.title,
      price: service.details.price,
      clientAddress: client.deliveryAddress,
      deviceType: draftOrder.deviceType,
      deviceBrand: draftOrder.deviceBrand,
      deviceModel: draftOrder.deviceModel,
      serviceRequired: draftOrder.serviceRequired,
      createdAt: savedOrder.createdAt.toISOString(),
    });
    await this.eventBus.publish("order_events", artisanNotificationEvent);

    await publishActivity({
      action: ACTIVITY_ACTIONS.ORDER_CREATED,
      actorId: clientId,
      actorRole: "CLIENT",
      targetId: savedOrder.id,
      targetType: "ORDER",
      service: "order-service",
      metadata: {
        artisanId: service.artisanId,
        serviceId: service.id,
        price: service.details.price,
      },
    });

    return savedOrder;
  }

  // In orderService.ts — add this method
  async cancelOrder(orderId: string, clientId: string): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) throw new BadRequestError("Order not found");

    // Only the client who owns the order can cancel
    if (order.clientId !== clientId) {
      throw new BadRequestError("You are not authorized to cancel this order");
    }

    // Cannot cancel if work has started
    if (order.status === "IN_PROGRESS" || order.status === "WORK_COMPLETED") {
      throw new BadRequestError(
        "Cannot cancel an order after work has started. Please raise a dispute instead.",
      );
    }

    // Cannot cancel if already terminal
    if (
      order.status === "COMPLETED" ||
      order.status === "CANCELLED" ||
      order.status === "REJECTED"
    ) {
      throw new BadRequestError(
        `Order is already ${order.status.toLowerCase()}`,
      );
    }

    const aggregate = new OrderAggregate(order);
    aggregate.cancelOrder("CLIENT");
    await this.orderRepository.update(aggregate.order);

    // Refund locked funds back to client
    // Reuse your existing refundClient — same logic as artisan rejection
    try {
      await WalletClient.refundClient(order.id, order.clientId);
      console.log(
        `✅ Funds refunded to client ${order.clientId} for cancelled order ${orderId}`,
      );
    } catch (refundError: any) {
      // Log but don't fail the cancellation — order is already cancelled
      // You can add a retry mechanism or flag for manual review here
      console.error(
        `⚠️ Order ${orderId} cancelled but refund failed:`,
        refundError.message,
      );
    }

    // Publish cancellation event
    const event = new OrderCancelledEvent({
      orderId: order.id,
      clientId: order.clientId,
      artisanId: order.artisanId,
      cancelledAt: new Date().toISOString(),
      previousStatus: order.status,
      deviceType: order.deviceType?.toString() || "",
      deviceBrand: order.deviceBrand?.toString() || "",
      deviceModel: order.deviceModel?.toString() || "",
      serviceRequired: order.serviceRequired?.toString() || "",
    });
    await this.eventBus.publish("order_events", event);

    await publishActivity({
      action: ACTIVITY_ACTIONS.ORDER_CANCELLED,
      actorId: clientId, // or artisanId if artisan cancels
      actorRole: "CLIENT",
      targetId: orderId,
      targetType: "ORDER",
      service: "order-service",
    });
  }

  //Request history(order history)
  //async getOrderHistory(clientId: string): Promise<Order[]> {
  //  return this.orderRepository.findByClientId(clientId)
  //}

  async getDashboardStats(period: "today" | "week" | "month" = "today") {
    const [gmv, gmvAllTime, transactions, revenueBreakdown] = await Promise.all(
      [
        this.orderRepository.getGMV(period),
        this.orderRepository.getGMV("all"),
        this.orderRepository.getTransactionStats(period),
        this.orderRepository.getRevenueBreakdown(),
      ],
    );

    return {
      gmv: {
        thisPeriod: gmv,
        allTime: gmvAllTime,
      },
      transactions,
      revenueBreakdown,
    };
  }

  async getDisputeStats() {
    return this.orderRepository.getDisputeStats();
  }

  async resolveDispute(
    orderId: string,
    resolution: "REFUND_CLIENT" | "RELEASE_TO_ARTISAN",
    adminId: string,
    note?: string,
  ): Promise<void> {
    const order = await this.orderRepository.findById(orderId);
    if (!order) throw new BadRequestError("Order not found");

    if (order.status !== "DISPUTED") {
      throw new BadRequestError("Order is not in disputed state");
    }

    await this.orderRepository.resolveDispute(
      orderId,
      resolution,
      adminId,
      note,
    );

    // Handle wallet based on resolution
    if (resolution === "REFUND_CLIENT") {
      await WalletClient.refundClient(orderId, order.clientId);
      console.log(
        `✅ Dispute resolved — refunded to client: ${order.clientId}`,
      );
    } else {
      await WalletClient.releaseFundsToArtisan(orderId, order.artisanId);
      console.log(
        `✅ Dispute resolved — released to artisan: ${order.artisanId}`,
      );
    }

    // Publish event so notifications service can notify both parties
    const event = new DisputeResolvedEvent({
      orderId,
      clientId: order.clientId,
      artisanId: order.artisanId,
      resolution,
      resolvedBy: adminId,
      note: note || "",
      resolvedAt: new Date().toISOString(),
    });
    await this.eventBus.publish("order_events", event);
  }

  async getTopArtisans(limit = 10) {
    const artisans = await this.orderRepository.getTopArtisansBySales(limit);

    return Promise.all(
      artisans.map(async (artisan) => {
        const artisanInfo = await getUserById(artisan.artisanId, "ARTISAN");
        console.log("artisan:", artisanInfo);
        const validServiceIds = (artisan.services || []).filter(
          (id: string) => id && id !== "undefined",
        );

        const serviceNames = await Promise.all(
          validServiceIds.map(async (serviceId: string) => {
            try {
              const service = await getServiceById(serviceId);

              return {
                name: service?.details?.title || "Unknown Service",
                price: service?.details?.price || 0,
              };
            } catch {
              return "Unknown Service";
            }
          }),
        );

        console.log("serviceNames:", serviceNames);

        return {
          artisanId: artisan.artisanId,
          fullName: artisanInfo?.user?.fullName || artisanInfo?.fullName,

          rating: artisanInfo?.user?.rating || artisanInfo?.rating || 0,

          services: serviceNames,

          totalOrders: artisan.totalOrders,

          totalSales: artisan.totalSales,

          averageOrderValue: artisan.averageOrderValue,
        };
      }),
    );
  }
}
