import { Router } from "express";
import { body } from "express-validator";
import { AuthMiddleware, ValidateRequest } from "@fixserv-colauncha/shared";
import { requireRole } from "../middlewares/accessGuards"; // the shared one lets requests through
import { JobRequestController } from "../../controller/jobRequestController";
import { JobRequestService } from "../../../application/services/jobRequestService";
import { JobRequestRepositoryImpl } from "../../../infrastructure/persistence/jobRequestRepositoryImpl";
import { orderRepositoryImpls } from "../../../infrastructure/persistence/orderRepositoryImpl";
import { OrderModel } from "../../../infrastructure/persistence/models/orderModel";
import { OrderService } from "../../../application/services/orderService";
import { ServiceRepositoryImpl } from "../../../modules_from_other_services/infrastructure/serviceRepositoryImpls";
import { ChatRepositoryImpl } from "../../../infrastructure/persistence/chatRepositoryImpl";
import { StartCodeService } from "../../../application/services/startCodeService";
import {
  REPAIR_DURATIONS,
  SERVICE_MODES,
  MAX_QUOTE_ITEMS,
} from "../../../domain/entities/jobRequest";

// Mounted at /api/orders/requests (expressApp.ts) — the existing ingress
// rule for /api/orders already routes it here.

const router = Router();
const auth = new AuthMiddleware();
const validate = new ValidateRequest();

const orderRepo = new orderRepositoryImpls(OrderModel);
const orderService = new OrderService(new ServiceRepositoryImpl(), orderRepo);
export const jobRequestService = new JobRequestService(
  new JobRequestRepositoryImpl(),
  orderRepo,
  orderService,
  new ChatRepositoryImpl(), // links the questions chat to the new order
  new StartCodeService(), // 4-digit code issued when a quote is accepted
);
const controller = new JobRequestController(jobRequestService);

const quoteValidation = [
  body("items").isArray({ min: 1, max: MAX_QUOTE_ITEMS }),
  body("items.*.label").isString().trim().isLength({ min: 1, max: 80 }),
  body("items.*.amount").isFloat({ gt: 0 }),
  body("duration").isIn(REPAIR_DURATIONS),
  body("note").optional().isString().isLength({ max: 500 }),
];

// ===================== CLIENT =====================

/**
 * @openapi
 * /api/orders/requests:
 *   post:
 *     tags: ["Requests: client"]
 *     summary: Post a repair request
 *     description: |
 *       Sends the request to nearby artisans (within 10 km of `location`) who offer a matching service.
 *       Each artisan has 12 hours to quote, and each quote is valid for 4 hours.
 *
 *       - Upload the device photo first (user-management upload routes) and send its id as `uploadedProductId`.
 *       - `location` is where the device is now. Artisans only ever see `area` and their distance, never the coordinates.
 *       - At most 5 open requests per client.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [uploadedProductId, title, deviceType, deviceBrand, deviceModel, serviceMode, location]
 *             properties:
 *               uploadedProductId: { type: string }
 *               title: { type: string, minLength: 3, maxLength: 120, example: iPhone 12 Pro screen cracked }
 *               description: { type: string, maxLength: 1000, example: Dropped it, touch still works on the top half }
 *               deviceType: { type: string, example: Phone }
 *               deviceBrand: { type: string, example: Apple }
 *               deviceModel: { type: string, example: iPhone 12 Pro }
 *               serviceMode: { $ref: '#/components/schemas/ServiceMode' }
 *               preferredWindow:
 *                 type: object
 *                 properties:
 *                   start: { type: string, format: date-time, example: "2026-12-12T09:00:00.000Z" }
 *                   end: { type: string, format: date-time, example: "2026-12-12T13:00:00.000Z" }
 *               budget: { type: number, example: 20000 }
 *               location:
 *                 type: object
 *                 required: [latitude, longitude]
 *                 properties:
 *                   latitude: { type: number, example: 6.5095 }
 *                   longitude: { type: number, example: 3.3711 }
 *                   area: { type: string, maxLength: 100, example: Yaba }
 *     responses:
 *       201:
 *         description: Request sent to artisans
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/RequestForClient'
 *       400:
 *         description: |
 *           Validation error, too many open requests, photo not found,
 *           "No artisans offer this kind of repair yet", or no matching artisans nearby (the message explains)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post(
  "/",
  auth.protect,
  requireRole("CLIENT"),
  [
    body("uploadedProductId").isString().notEmpty(),
    body("title").isString().trim().isLength({ min: 3, max: 120 }),
    body("description").optional().isString().isLength({ max: 1000 }),
    body("deviceType").isString().notEmpty(),
    body("deviceBrand").isString().notEmpty(),
    body("deviceModel").isString().notEmpty(),
    body("serviceMode").isIn(SERVICE_MODES),
    body("preferredWindow.start").optional().isISO8601(),
    body("preferredWindow.end").optional().isISO8601(),
    body("budget").optional().isFloat({ gt: 0 }),
    body("location.latitude").isFloat({ min: -90, max: 90 }),
    body("location.longitude").isFloat({ min: -180, max: 180 }),
    body("location.area").optional().isString().isLength({ max: 100 }),
  ],
  validate.validateRequest,
  controller.create.bind(controller),
);

/**
 * @openapi
 * /api/orders/requests/mine:
 *   get:
 *     tags: ["Requests: client"]
 *     summary: My repair requests
 *     description: Newest first. Each request includes its live quotes, so this can drive the "Requests" list.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: A page of requests
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/RequestPage'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: array
 *                       items: { $ref: '#/components/schemas/RequestForClient' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/mine",
  auth.protect,
  requireRole("CLIENT"),
  controller.listMine.bind(controller),
);

/**
 * @openapi
 * /api/orders/requests/mine/{id}:
 *   get:
 *     tags: ["Requests: client"]
 *     summary: One of my requests, with its quotes
 *     description: Poll this (or refresh on the QuoteReceived push) to show new quotes and the countdowns.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/requestId'
 *     responses:
 *       200:
 *         description: The request
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/RequestForClient'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/mine/:id",
  auth.protect,
  requireRole("CLIENT"),
  controller.getMine.bind(controller),
);

/**
 * @openapi
 * /api/orders/requests/{id}/quotes/{artisanId}/accept:
 *   post:
 *     tags: ["Requests: client"]
 *     summary: Accept a quote (book the artisan)
 *     description: |
 *       Creates the order (status `ACCEPTED`), locks the quote total in SafePay from the client's Fixserv wallet,
 *       and issues the 4-digit **start code**. Show the code to the client; the artisan needs it to start the job.
 *       Every other artisan on the request is marked NOT_SELECTED.
 *
 *       If the wallet balance is too low, nothing is booked and the request stays open: top up and try again.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/requestId'
 *       - in: path
 *         name: artisanId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       201:
 *         description: Booked
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 order: { $ref: '#/components/schemas/Order' }
 *                 startCode:
 *                   type: object
 *                   properties:
 *                     code: { type: string, example: "0427" }
 *                     used: { type: boolean, example: false }
 *                 request: { $ref: '#/components/schemas/RequestForClient' }
 *       400:
 *         description: Quote expired, no active quote from this artisan, request already booked or closed, or not enough money in the wallet
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post(
  "/:id/quotes/:artisanId/accept",
  auth.protect,
  requireRole("CLIENT"),
  controller.acceptQuote.bind(controller),
);

/**
 * @openapi
 * /api/orders/requests/{id}/quotes/{artisanId}/reject:
 *   post:
 *     tags: ["Requests: client"]
 *     summary: Reject one quote
 *     description: The request stays open for the other quotes.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/requestId'
 *       - in: path
 *         name: artisanId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The updated request
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/RequestForClient'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post(
  "/:id/quotes/:artisanId/reject",
  auth.protect,
  requireRole("CLIENT"),
  controller.rejectQuote.bind(controller),
);

/**
 * @openapi
 * /api/orders/requests/{id}/cancel:
 *   post:
 *     tags: ["Requests: client"]
 *     summary: Cancel my request
 *     description: Only while it is OPEN (not booked). The artisans it was sent to are notified.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/requestId'
 *     responses:
 *       200:
 *         description: The cancelled request
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/RequestForClient'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post(
  "/:id/cancel",
  auth.protect,
  requireRole("CLIENT"),
  controller.cancel.bind(controller),
);

// ===================== ARTISAN =====================

// ?tab=requested|quoted  (Booked/Done tabs use the existing artisan orders endpoints)
/**
 * @openapi
 * /api/orders/requests/incoming:
 *   get:
 *     tags: ["Requests: artisan"]
 *     summary: Requests sent to me
 *     description: |
 *       - `tab=requested`: waiting for my quote (the "Requested" tab)
 *       - `tab=quoted`: I've quoted and the client hasn't decided yet (the "Quoted" tab)
 *
 *       The Booked and Done tabs come from `GET /api/orders/artisan/orders`.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: tab
 *         schema: { type: string, enum: [requested, quoted], default: requested }
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: A page of requests
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/RequestPage'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: array
 *                       items: { $ref: '#/components/schemas/RequestForArtisan' }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/incoming",
  auth.protect,
  requireRole("ARTISAN"),
  controller.listIncoming.bind(controller),
);

/**
 * @openapi
 * /api/orders/requests/incoming/{id}:
 *   get:
 *     tags: ["Requests: artisan"]
 *     summary: One request sent to me
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/requestId'
 *     responses:
 *       200:
 *         description: The request, with my status and my quote
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/RequestForArtisan'
 *       400:
 *         description: Request not found, or it wasn't sent to me
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/incoming/:id",
  auth.protect,
  requireRole("ARTISAN"),
  controller.getIncoming.bind(controller),
);

/**
 * @openapi
 * /api/orders/requests/{id}/quote:
 *   post:
 *     tags: ["Requests: artisan"]
 *     summary: Send a quote
 *     description: |
 *       One quote per artisan per request. The total is the sum of the items; Fixserv's 5% comes out of it on payout
 *       (`myQuote.artisanReceives` in the response). The quote is valid for 4 hours.
 *       If the artisan offers a workmanship guarantee, it's attached to the quote automatically.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/requestId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/QuoteInput'
 *     responses:
 *       201:
 *         description: Quote sent, and the client is notified
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/RequestForArtisan'
 *       400:
 *         description: Already quoted (edit instead), the 12-hour window closed, the request is closed, or validation failed
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *   patch:
 *     tags: ["Requests: artisan"]
 *     summary: Edit my quote
 *     description: Replaces the items, duration and note, and restarts the 4-hour validity. The client is notified.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/requestId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/QuoteInput'
 *     responses:
 *       200:
 *         description: Quote updated
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/RequestForArtisan'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *   delete:
 *     tags: ["Requests: artisan"]
 *     summary: Withdraw my quote
 *     description: I can send a new one later, while the request is still open.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/requestId'
 *     responses:
 *       200:
 *         description: Quote withdrawn
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/RequestForArtisan'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post(
  "/:id/quote",
  auth.protect,
  requireRole("ARTISAN"),
  quoteValidation,
  validate.validateRequest,
  controller.submitQuote.bind(controller),
);

router.patch(
  "/:id/quote",
  auth.protect,
  requireRole("ARTISAN"),
  quoteValidation,
  validate.validateRequest,
  controller.editQuote.bind(controller),
);

router.delete(
  "/:id/quote",
  auth.protect,
  requireRole("ARTISAN"),
  controller.withdrawQuote.bind(controller),
);

/**
 * @openapi
 * /api/orders/requests/{id}/decline:
 *   post:
 *     tags: ["Requests: artisan"]
 *     summary: Decline a request
 *     description: Only before quoting. If I already quoted, withdraw the quote instead.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/requestId'
 *     responses:
 *       200:
 *         description: Declined
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/RequestForArtisan'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post(
  "/:id/decline",
  auth.protect,
  requireRole("ARTISAN"),
  controller.decline.bind(controller),
);

export { router as jobRequestRouter };
