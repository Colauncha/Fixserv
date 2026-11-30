import express, { Router, Request, Response } from "express";
import axios from "axios";
import { OrderController } from "../../controller/orderController";
import { AuthMiddleware, requireRole } from "@fixserv-colauncha/shared";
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

router.post(
  "/create",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.createOrder.bind(orderController),
);

router.get("/public", orderController.getPublicOrders.bind(orderController));

router.get(
  "/test/:serviceId/:clientId/:userId",
  orderController.testing.bind(orderController),
);

router.get(
  "/:orderId/getOrder",
  authMiddleware.protect,
  orderController.getAnOrder.bind(orderController),
);
router.patch(
  "/:orderId/complete",
  authMiddleware.protect,
  orderController.markCompleted.bind(orderController),
);
router.post(
  "/:orderId/release-payment",
  authMiddleware.protect,
  orderController.releasePayment.bind(orderController),
);
router.patch(
  "/:orderId/dispute",
  orderController.markDisputed.bind(orderController),
);
router.post(
  "/:orderId/initiate-payment",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.initiatePayment.bind(orderController),
);

router.delete(
  "/:orderId",
  authMiddleware.protect,
  requireRole("CLIENT", "ARTISAN"),
  orderController.deleteOrder.bind(orderController),
);

router.get(
  "/artisan/:artisanId/work-stats",
  orderController.getArtisanWorkStatsHandler.bind(orderController),
);

// NEW ARTISAN RESPONSE ROUTES
router.post(
  "/:orderId/accept",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.acceptOrder.bind(orderController),
);

router.post(
  "/:orderId/reject",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.rejectOrder.bind(orderController),
);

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

// body: { code } — required when the order has a start code
router.patch(
  "/:orderId/start-work",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.startWork.bind(orderController),
);

router.patch(
  "/:orderId/complete-work",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.completeWork.bind(orderController),
);

// ORDER LISTING ROUTES
router.get(
  "/artisan/orders",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.getArtisanOrders.bind(orderController),
);

router.get(
  "/artisan/pending",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.getPendingOrdersForArtisan.bind(orderController),
);

router.get(
  "/client/orders",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.getClientOrders.bind(orderController),
);

//DRAFT ORDER ROUTES
router.post(
  "/draft",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.createDraftOrder.bind(orderController),
);

router.post(
  "/confirm",
  authMiddleware.protect,
  orderController.confirmOrder.bind(orderController),
);

//Client orders
router.get(
  "/client-history",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.getClientOrders.bind(orderController),
);

router.get(
  "/artisan-history",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  orderController.getArtisanOrders.bind(orderController),
);

router.patch(
  "/:orderId/cancel",
  authMiddleware.protect,
  requireRole("CLIENT"),
  orderController.cancelOrder.bind(orderController),
);

router.get(
  "/dashboard/stats",
  authMiddleware.protect,
  requireRole("ADMIN"),
  orderController.getDashboardStats.bind(orderController),
);

router.get(
  "/dashboard/disputes",
  authMiddleware.protect,
  requireRole("ADMIN"),
  orderController.getDisputeStats.bind(orderController),
);

router.patch(
  "/:orderId/resolve-dispute",
  authMiddleware.protect,
  requireRole("ADMIN"),
  orderController.resolveDispute.bind(orderController),
);

router.get(
  "/dashboard/top-artisans",
  authMiddleware.protect,
  requireRole("ADMIN"),
  orderController.getTopArtisans.bind(orderController),
);

// In orderRoute.ts — internal routes, no auth needed (internal service only)
router.get(
  "/internal/lifetime-spend/:userId",
  orderController.getLifetimeSpend.bind(orderController),
);

router.post(
  "/internal/bulk-lifetime-spend",
  orderController.getBulkLifetimeSpend.bind(orderController),
);

router.post(
  "/internal/bulk-order-details",
  orderController.getBulkOrderDetails.bind(orderController),
);

export { router as orderRouter, orderService };
