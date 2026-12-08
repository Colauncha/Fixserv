import { Router } from "express";
import { body } from "express-validator";
import {
  AuthMiddleware,
  requireRole,
  ValidateRequest,
} from "@fixserv-colauncha/shared";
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

router.get(
  "/mine",
  auth.protect,
  requireRole("CLIENT"),
  controller.listMine.bind(controller),
);

router.get(
  "/mine/:id",
  auth.protect,
  requireRole("CLIENT"),
  controller.getMine.bind(controller),
);

router.post(
  "/:id/quotes/:artisanId/accept",
  auth.protect,
  requireRole("CLIENT"),
  controller.acceptQuote.bind(controller),
);

router.post(
  "/:id/quotes/:artisanId/reject",
  auth.protect,
  requireRole("CLIENT"),
  controller.rejectQuote.bind(controller),
);

router.post(
  "/:id/cancel",
  auth.protect,
  requireRole("CLIENT"),
  controller.cancel.bind(controller),
);

// ===================== ARTISAN =====================

// ?tab=requested|quoted  (Booked/Done tabs use the existing artisan orders endpoints)
router.get(
  "/incoming",
  auth.protect,
  requireRole("ARTISAN"),
  controller.listIncoming.bind(controller),
);

router.get(
  "/incoming/:id",
  auth.protect,
  requireRole("ARTISAN"),
  controller.getIncoming.bind(controller),
);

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

router.post(
  "/:id/decline",
  auth.protect,
  requireRole("ARTISAN"),
  controller.decline.bind(controller),
);

export { router as jobRequestRouter };
