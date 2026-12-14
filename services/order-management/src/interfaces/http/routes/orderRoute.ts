import express, { Router, Request, Response } from "express";
import axios from "axios";
import { OrderController } from "../../controller/orderController";
import { AuthMiddleware } from "@fixserv-colauncha/shared";
import {
  requireRole, // local version: the shared one lets the request through
  requireInternalKey,
  internalOrRole,
} from "../middlewares/accessGuards";
import { OrderService } from "../../../application/services/orderService";
import { orderRepositoryImpls } from "../../../infrastructure/persistence/orderRepositoryImpl";
import { OrderModel } from "../../../infrastructure/persistence/models/orderModel";
import { PaymentService } from "../../../domain/services/paymentService";
import { ServiceRepositoryImpl } from "../../../modules_from_other_services/infrastructure/serviceRepositoryImpls";

const router = Router();
const authMiddleware = new AuthMiddleware();
const orderRepo = new orderRepositoryImpls(OrderModel);
const paymentRepo = new PaymentService();
const serviceRepo = new ServiceRepositoryImpl();
const orderService = new OrderService(serviceRepo, orderRepo);
const orderController = new OrderController(orderService);

/*
const service = `${process.env.ORDER_MANAGEMENT_URL}/
api/orders/health`;
setInterval(async () => {
  const ENV = process.env.ENV?.toLowerCase();
  console.log(ENV);
  if (ENV !== "development") {
    console.log("Skipping health check pings in non-development environment");
    return;
  }
  for (const url of [service]) {
    try {
      await axios.get(url, { timeout: 5000 });
      console.log(`✅ Pinged ${url}`);
    } catch (error: any) {
      console.error(`❌ Failed to ping ${url}:`, error.message);
    }
  }
}, 2 * 60 * 1000); // every 5 minutes
router.get("/health", (req: Request, res: Response) => {
  res.status(200).json({
    status: "OK",
    timestamp: new Date().toISOString(),
    service: "order-management-service",
  });
});
*/

/**
 * @openapi
 * /api/orders/create:
 *   post:
 *     tags: ["Orders: client"]
 *     summary: Book a fixed-price service directly
 *     description: |
 *       For services with a fixed price. A "quote after inspection" service can't be booked this way; post a repair request instead.
 *       The price comes from the service and the address from the client's profile.
 *       The price is locked in SafePay straight away, and the artisan has 24 hours to accept or reject.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [serviceId, uploadedProductId, deviceType, deviceBrand, deviceModel, serviceRequired]
 *             properties:
 *               serviceId: { type: string }
 *               uploadedProductId: { type: string }
 *               deviceType: { type: string, example: Phone }
 *               deviceBrand: { type: string, example: Samsung }
 *               deviceModel: { type: string, example: Galaxy A54 }
 *               serviceRequired: { type: string, example: Screen replacement }
 *     responses:
 *       201:
 *         description: The new order (PENDING_ARTISAN_RESPONSE)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Order'
 *       400:
 *         description: Own service, quote-only service, photo not found, or not enough money in the wallet
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post(
  "/create",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.createOrder.bind(orderController),
);

// Every order (with client addresses): admins / our services only
router.get(
  "/public",
  internalOrRole("ADMIN"),
  orderController.getPublicOrders.bind(orderController),
);

router.get(
  "/test/:serviceId/:clientId/:userId",
  authMiddleware.protect,
  requireRole("ADMIN"),
  orderController.testing.bind(orderController),
);

/**
 * @openapi
 * /api/orders/{orderId}/getOrder:
 *   get:
 *     tags: ["Orders"]
 *     summary: Get one order
 *     description: Only the order's client, its artisan, or an admin. Anyone else gets "Order not found".
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     responses:
 *       200:
 *         description: The order
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Order'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get(
  "/:orderId/getOrder",
  authMiddleware.protect,
  orderController.getAnOrder.bind(orderController),
);
// Sets COMPLETED without moving money: admins / our services only.
// Clients confirm a job with POST /:orderId/release-payment.
router.patch(
  "/:orderId/complete",
  internalOrRole("ADMIN"),
  orderController.markCompleted.bind(orderController),
);
/**
 * @openapi
 * /api/orders/{orderId}/release-payment:
 *   post:
 *     tags: ["Orders: client"]
 *     summary: Confirm the job is done (release payment)
 *     description: |
 *       The client's "Confirm" button after the artisan marks the work done. Only the order's client (or an admin).
 *       The order must be `WORK_COMPLETED`.
 *       Moves the SafePay money to the artisan's Earnings (minus Fixserv's 5%) and the order becomes `COMPLETED`.
 *       If the client does nothing, this happens automatically 24 hours after `WORK_COMPLETED`.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     responses:
 *       200:
 *         description: Released
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: Payment released to artisan }
 *       400:
 *         description: Order not found, or not WORK_COMPLETED yet
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post(
  "/:orderId/release-payment",
  authMiddleware.protect,
  requireRole("CLIENT", "ADMIN"), // the order's client (checked in the service) or an admin
  orderController.releasePayment.bind(orderController),
);
/**
 * @openapi
 * /api/orders/{orderId}/dispute:
 *   patch:
 *     tags: [Orders]
 *     summary: Raise a dispute
 *     description: |
 *       The order's client or artisan, once work has started (IN_PROGRESS or WORK_COMPLETED).
 *       The order becomes DISPUTED: the money stays in SafePay (no 24-hour auto-release) until an admin resolves it.
 *       Before work starts, the client cancels instead.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reason: { type: string, maxLength: 500, example: The screen still flickers after the repair }
 *     responses:
 *       200:
 *         description: Disputed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: Order marked as disputed }
 *                 orderId: { type: string }
 *                 disputeId: { type: string }
 *       400:
 *         description: Not a party to the order, already disputed, or work hasn't started
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.patch(
  "/:orderId/dispute",
  authMiddleware.protect,
  requireRole("CLIENT", "ARTISAN", "ADMIN"), // a party to the order, or an admin
  orderController.markDisputed.bind(orderController),
);
router.post(
  "/:orderId/initiate-payment",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.initiatePayment.bind(orderController),
);

/**
 * @openapi
 * /api/orders/{orderId}:
 *   delete:
 *     tags: ["Orders"]
 *     summary: Delete a finished order from my list
 *     description: Only my own orders that are REJECTED, CANCELLED or COMPLETED.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: Order deleted successfully }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.delete(
  "/:orderId",
  authMiddleware.protect,
  requireRole("CLIENT", "ARTISAN"),
  orderController.deleteOrder.bind(orderController),
);

/**
 * @openapi
 * /api/orders/artisan/{artisanId}/work-stats:
 *   get:
 *     tags: ["Orders"]
 *     summary: An artisan's completed-jobs count (profile badge)
 *     description: No login needed.
 *     parameters:
 *       - in: path
 *         name: artisanId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Stats
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     artisanId: { type: string }
 *                     completedOrders: { type: integer, example: 37 }
 *                     description: { type: string, example: 37 repairs completed }
 */
router.get(
  "/artisan/:artisanId/work-stats",
  orderController.getArtisanWorkStatsHandler.bind(orderController),
);

// NEW ARTISAN RESPONSE ROUTES
/**
 * @openapi
 * /api/orders/{orderId}/accept:
 *   post:
 *     tags: ["Orders: artisan"]
 *     summary: Accept a direct booking
 *     description: Within 24 hours of the booking (`artisanResponseDeadline`). Orders from accepted quotes are already ACCEPTED.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               estimatedCompletionDate: { type: string, format: date-time, example: "2026-12-13T15:00:00.000Z" }
 *     responses:
 *       200:
 *         description: Accepted
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: Order accepted successfully }
 *                 orderId: { type: string }
 *                 estimatedCompletionDate: { type: string, format: date-time, nullable: true }
 *       400:
 *         $ref: '#/components/responses/SimpleError'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post(
  "/:orderId/accept",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.acceptOrder.bind(orderController),
);

/**
 * @openapi
 * /api/orders/{orderId}/reject:
 *   post:
 *     tags: ["Orders: artisan"]
 *     summary: Reject a direct booking
 *     description: Within 24 hours of the booking. The client's money is refunded to their Fixserv wallet.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reason: { $ref: '#/components/schemas/RejectionReason' }
 *               note: { type: string, example: I'm fully booked this week }
 *     responses:
 *       200:
 *         description: Rejected
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: Order rejected successfully }
 *                 orderId: { type: string }
 *                 reason: { type: string }
 *                 note: { type: string }
 *       400:
 *         $ref: '#/components/responses/SimpleError'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post(
  "/:orderId/reject",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.rejectOrder.bind(orderController),
);

/**
 * @openapi
 * /api/orders/{orderId}/start-code:
 *   get:
 *     tags: ["Orders: client"]
 *     summary: See my start code
 *     description: |
 *       The 4-digit code the client gives the artisan when they meet. The artisan enters it to start the job,
 *       which proves the job started with the client present. `startCode` is null if the order has none.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     responses:
 *       200:
 *         description: The code
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 startCode:
 *                   type: object
 *                   nullable: true
 *                   properties:
 *                     code: { type: string, example: "0427" }
 *                     used: { type: boolean, example: false }
 *                     issuedAt: { type: string, format: date-time }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *   post:
 *     tags: ["Orders: client"]
 *     summary: Generate a new start code
 *     description: Only while the order is ACCEPTED (before work starts). The old code stops working.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     responses:
 *       201:
 *         description: New code
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 startCode:
 *                   type: object
 *                   properties:
 *                     code: { type: string, example: "8153" }
 *                     used: { type: boolean, example: false }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
// 4-digit start code — client views / regenerates it on the booking screen
router.get(
  "/:orderId/start-code",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.getStartCode,
);
router.post(
  "/:orderId/start-code",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.issueStartCode,
);

/**
 * @openapi
 * /api/orders/{orderId}/start-work:
 *   patch:
 *     tags: ["Orders: artisan"]
 *     summary: Start the job (enter the client's start code)
 *     description: |
 *       The order must be ACCEPTED. `code` is required when the order has a start code (all orders from quotes do).
 *       After 5 wrong codes, starting is locked for 15 minutes. The order becomes IN_PROGRESS.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               code: { type: string, pattern: '^\d{4}$', example: "0427" }
 *     responses:
 *       200:
 *         description: Started
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: Work started on order }
 *                 orderId: { type: string }
 *       400:
 *         description: Wrong or missing code ("Wrong code. 3 attempt(s) left."), locked, not my order, or not ACCEPTED
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
// body: { code } — required when the order has a start code
router.patch(
  "/:orderId/start-work",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.startWork.bind(orderController),
);

/**
 * @openapi
 * /api/orders/{orderId}/complete-work:
 *   patch:
 *     tags: ["Orders: artisan"]
 *     summary: Mark the work done
 *     description: |
 *       The order must be IN_PROGRESS and becomes WORK_COMPLETED. The client is asked to confirm.
 *       Payment is released when the client confirms, or automatically after 24 hours.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     responses:
 *       200:
 *         description: Marked done
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: Work completed successfully }
 *                 orderId: { type: string }
 *       400:
 *         $ref: '#/components/responses/SimpleError'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.patch(
  "/:orderId/complete-work",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.completeWork.bind(orderController),
);

/**
 * @openapi
 * /api/orders/artisan/orders:
 *   get:
 *     tags: ["Orders: artisan"]
 *     summary: My jobs (Booked / Done tabs)
 *     description: Newest first. Use `status=ACCEPTED`, `IN_PROGRESS` or `WORK_COMPLETED` for Booked, and `COMPLETED` for Done.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderStatusFilter'
 *     responses:
 *       200:
 *         description: Orders
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/OrderList'
 *                 - type: object
 *                   properties:
 *                     artisanId: { type: string }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
// ORDER LISTING ROUTES
router.get(
  "/artisan/orders",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.getArtisanOrders.bind(orderController),
);

/**
 * @openapi
 * /api/orders/artisan/pending:
 *   get:
 *     tags: ["Orders: artisan"]
 *     summary: Direct bookings waiting for my answer
 *     description: PENDING_ARTISAN_RESPONSE orders, with the time left to accept or reject.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Pending orders
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 artisanId: { type: string }
 *                 pendingOrders: { type: integer, example: 1 }
 *                 orders:
 *                   type: array
 *                   items:
 *                     allOf:
 *                       - $ref: '#/components/schemas/Order'
 *                       - type: object
 *                         properties:
 *                           timeLeft: { type: integer, description: Milliseconds left, example: 52000000 }
 *                           timeLeftHours: { type: integer, example: 15 }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/artisan/pending",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.getPendingOrdersForArtisan.bind(orderController),
);

/**
 * @openapi
 * /api/orders/client/orders:
 *   get:
 *     tags: ["Orders: client"]
 *     summary: My bookings
 *     description: Newest first.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderStatusFilter'
 *     responses:
 *       200:
 *         description: Orders
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/OrderList'
 *                 - type: object
 *                   properties:
 *                     clientId: { type: string }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/client/orders",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.getClientOrders.bind(orderController),
);

/**
 * @openapi
 * /api/orders/draft:
 *   post:
 *     tags: ["Orders: client"]
 *     summary: Direct booking step 1 (find matching services)
 *     description: |
 *       Saves a draft for 30 minutes and returns matching services, best match first.
 *       Then call `POST /api/orders/confirm` with the chosen service.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [uploadedProductId, deviceType, deviceBrand, deviceModel, serviceRequired]
 *             properties:
 *               uploadedProductId: { type: string }
 *               deviceType: { type: string, example: Phone }
 *               deviceBrand: { type: string, example: Samsung }
 *               deviceModel: { type: string, example: Galaxy A54 }
 *               serviceRequired: { type: string, example: Screen replacement }
 *     responses:
 *       200:
 *         description: Draft saved
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: Draft order created. Please select a service to continue. }
 *                 draftOrderId: { type: string }
 *                 matchingServices:
 *                   type: array
 *                   description: Service documents from service-management, plus relevanceScore
 *                   items: { type: object }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
//DRAFT ORDER ROUTES
router.post(
  "/draft",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.createDraftOrder.bind(orderController),
);

/**
 * @openapi
 * /api/orders/confirm:
 *   post:
 *     tags: ["Orders: client"]
 *     summary: Direct booking step 2 (book the chosen service)
 *     description: Same result as `POST /api/orders/create`. The price is locked in SafePay and the artisan has 24 hours to respond.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [draftOrderId, serviceId]
 *             properties:
 *               draftOrderId: { type: string }
 *               serviceId: { type: string }
 *     responses:
 *       201:
 *         description: Booked
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: Order created successfully }
 *                 order: { $ref: '#/components/schemas/Order' }
 *       400:
 *         description: Draft expired (30 min), not my draft, own service, quote-only service, or not enough money in the wallet
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post(
  "/confirm",
  authMiddleware.protect,
  orderController.confirmOrder.bind(orderController),
);

/**
 * @openapi
 * /api/orders/client-history:
 *   get:
 *     tags: ["Orders: client"]
 *     summary: My bookings (same as /client/orders)
 *     description: Newest first.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderStatusFilter'
 *     responses:
 *       200:
 *         description: Orders
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/OrderList'
 *                 - type: object
 *                   properties:
 *                     clientId: { type: string }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
//Client orders
router.get(
  "/client-history",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.getClientOrders.bind(orderController),
);

/**
 * @openapi
 * /api/orders/artisan-history:
 *   get:
 *     tags: ["Orders: artisan"]
 *     summary: My jobs (same as /artisan/orders)
 *     description: Newest first.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderStatusFilter'
 *     responses:
 *       200:
 *         description: Orders
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/OrderList'
 *                 - type: object
 *                   properties:
 *                     artisanId: { type: string }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/artisan-history",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.getArtisanOrders.bind(orderController),
);

/**
 * @openapi
 * /api/orders/{orderId}/cancel:
 *   patch:
 *     tags: ["Orders: client"]
 *     summary: Cancel a booking
 *     description: |
 *       Only before work starts (PENDING_ARTISAN_RESPONSE or ACCEPTED). The money goes back to the client's Fixserv wallet.
 *       Once work has started, the client must raise a dispute instead.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     responses:
 *       200:
 *         description: Cancelled
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: Order cancelled successfully.  Your funds will be refunded. }
 *                 orderId: { type: string }
 *       400:
 *         $ref: '#/components/responses/SimpleError'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.patch(
  "/:orderId/cancel",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.cancelOrder.bind(orderController),
);

/**
 * @openapi
 * /api/orders/dashboard/stats:
 *   get:
 *     tags: ["Admin"]
 *     summary: Order stats for the dashboard
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: period
 *         schema: { type: string, enum: [today, week, month], default: today }
 *     responses:
 *       200:
 *         description: Stats
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/dashboard/stats",
  authMiddleware.protect,
  requireRole("ADMIN"),
  orderController.getDashboardStats.bind(orderController),
);

/**
 * @openapi
 * /api/orders/dashboard/disputes:
 *   get:
 *     tags: ["Admin"]
 *     summary: Dispute stats
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Stats
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/dashboard/disputes",
  authMiddleware.protect,
  requireRole("ADMIN"),
  orderController.getDisputeStats.bind(orderController),
);

/**
 * @openapi
 * /api/orders/{orderId}/resolve-dispute:
 *   patch:
 *     tags: ["Admin"]
 *     summary: Resolve a disputed order
 *     description: |
 *       - `REFUND_CLIENT`: SafePay money goes back to the client
 *       - `RELEASE_TO_ARTISAN`: it goes to the artisan's Earnings (minus 5%)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/orderId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [resolution]
 *             properties:
 *               resolution: { type: string, enum: [REFUND_CLIENT, RELEASE_TO_ARTISAN] }
 *               note: { type: string, example: Client sent photos showing the screen still flickers }
 *     responses:
 *       200:
 *         description: Resolved
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: "Dispute resolved: REFUND_CLIENT" }
 *                 orderId: { type: string }
 *                 resolution: { type: string }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.patch(
  "/:orderId/resolve-dispute",
  authMiddleware.protect,
  requireRole("ADMIN"),
  orderController.resolveDispute.bind(orderController),
);

/**
 * @openapi
 * /api/orders/dashboard/top-artisans:
 *   get:
 *     tags: ["Admin"]
 *     summary: Top artisans by orders
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 10 }
 *     responses:
 *       200:
 *         description: Ranking
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/dashboard/top-artisans",
  authMiddleware.protect,
  requireRole("ADMIN"),
  orderController.getTopArtisans.bind(orderController),
);

// Service-to-service only (user-management, wallet-service send x-internal-key)
router.get(
  "/internal/lifetime-spend/:userId",
  requireInternalKey,
  orderController.getLifetimeSpend.bind(orderController),
);

router.post(
  "/internal/bulk-lifetime-spend",
  requireInternalKey,
  orderController.getBulkLifetimeSpend.bind(orderController),
);

router.post(
  "/internal/bulk-order-details",
  requireInternalKey,
  orderController.getBulkOrderDetails.bind(orderController),
);

export { router as orderRouter, orderService };
