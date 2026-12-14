import express, { Request, Response } from "express";
import crypto from "crypto";
import {
  OrderService,
  assertOrderParty,
} from "../../application/services/orderService";
import { BadRequestError } from "@fixserv-colauncha/shared";
import { PaystackClient } from "../../infrastructure/reuseableWrapper/paystackClient";
import { OrderModel } from "../../infrastructure/persistence/models/orderModel";

// Change this import to import the enum/object, not just the type
import { RejectionReason } from "../../domain/entities/order";

export class OrderController {
  constructor(private orderService: OrderService) {}

  async createOrder(req: Request, res: Response): Promise<void> {
    try {
      const {
        artisanId,
        serviceId,
        price,
        clientAdress,
        uploadedProductId,
        deviceType,
        deviceBrand,
        deviceModel,
        serviceRequired,
      } = req.body;

      const order = await this.orderService.createOrder(
        req.currentUser!.id,
        artisanId,
        serviceId,
        price,
        clientAdress,
        uploadedProductId,
        deviceType,
        deviceBrand,
        deviceModel,
        serviceRequired,
      );

      res.status(201).json(order);
    } catch (error: any) {
      if (error instanceof BadRequestError) {
        res.status(400).json({ error: error.message });
      } else {
        console.error("Unexpected error:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  }

  // The order's client or artisan, or an admin
  async getAnOrder(req: Request, res: Response): Promise<void> {
    const order = await this.orderService.getOrder(req.params.orderId);
    if (!order) throw new BadRequestError("Order not found");
    assertOrderParty(order, req.currentUser!);
    res.send(order);
  }

  deleteOrder = async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId } = req.params;
      const currentUser = req.currentUser!.id;
      const role = req.currentUser!.role;
      const order = await this.orderService.getOrder(orderId);
      if (!order) {
        throw new BadRequestError("Order not found");
      }

      // Check authorization based on role
      if (role === "CLIENT" && order.clientId !== currentUser) {
        throw new BadRequestError(
          "You are not authorized to delete this order",
        );
      }

      if (role === "ARTISAN" && order.artisanId !== currentUser) {
        throw new BadRequestError(
          "You are not authorized to delete this order",
        );
      }

      // Optional: restrict deletion based on order status
      const deletableStatuses = ["REJECTED", "CANCELLED", "COMPLETED"];
      if (!deletableStatuses.includes(order.status)) {
        throw new BadRequestError(
          `Cannot delete an order with status: ${order.status}. Only REJECTED, CANCELLED, or COMPLETED orders can be deleted`,
        );
      }

      await this.orderService.deleteOrder(orderId);
      res.status(200).json({ message: "Order deleted successfully" });
    } catch (error: any) {
      throw new BadRequestError(error.message);
    }
  };

  async getArtisanWorkStatsHandler(req: Request, res: Response): Promise<void> {
    try {
      const { artisanId } = req.params;

      if (!artisanId) {
        res
          .status(400)
          .json({ success: false, message: "artisanId is required" });
        return;
      }

      const stats = await this.orderService.getArtisanWorkStats(artisanId);

      res.status(200).json({ success: true, data: stats });
    } catch (error: any) {
      res.status(400).json({ success: false, message: error.message });
    }
  }

  getPublicOrders = async (req: Request, res: Response): Promise<void> => {
    const orders = await this.orderService.getPublicOrders();
    res.status(200).json(orders);
  };

  markCompleted = async (req: Request, res: Response): Promise<void> => {
    const { orderId } = req.params;

    await this.orderService.markOrderAsCompleted(orderId);
    res.status(200).json({ message: "Order marked as completed" });
  };

  releasePayment = async (req: Request, res: Response): Promise<void> => {
    const { orderId } = req.params;

    await this.orderService.releasePayment(orderId, req.currentUser!);
    res.status(200).json({ message: "Payment released to artisan" });
  };

  markDisputed = async (req: Request, res: Response): Promise<void> => {
    const { orderId } = req.params;
    const { disputeId, reason } = req.body ?? {};

    const result = await this.orderService.markAsDisputed(orderId, req.currentUser!, {
      disputeId,
      reason,
    });
    res.status(200).json({ message: "Order marked as disputed", orderId, ...result });
  };

  initiatePayment = async (req: Request, res: Response): Promise<void> => {
    const { orderId } = req.params;

    const order = await this.orderService.getOrder(orderId);
    if (!order) throw new BadRequestError("Order not found");
    assertOrderParty(order, req.currentUser!, ["CLIENT"]);

    const reference: string = await this.orderService.initiatePayment(orderId);
    const result = await PaystackClient.initializeTransaction({
      email: req.currentUser!.email,
      amount: order.price * 100, // Paystack expects amount in kobo,
      reference,
      callback_url: "http://order-management-srv:4004/api/orders/callback",
    });
    console.log(result);
    // await this.orderService.initiatePayment(orderId);
    res.status(200).json({
      message: "Payment initiated and funds held in escrow",
      authorization_url: result.data.authorization_url,
    });
  };

  // NEW METHODS FOR ARTISAN RESPONSE

  acceptOrder = async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId } = req.params;
      const { estimatedCompletionDate } = req.body;
      const artisanId = req.currentUser!.id;

      const completionDate = estimatedCompletionDate
        ? new Date(estimatedCompletionDate)
        : undefined;

      await this.orderService.acceptOrder(orderId, artisanId, completionDate);

      res.status(200).json({
        message: "Order accepted successfully",
        orderId,
        estimatedCompletionDate: completionDate,
      });
    } catch (error: any) {
      if (error instanceof BadRequestError) {
        res.status(400).json({ error: error.message });
      } else {
        console.error("Error accepting order:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  };

  rejectOrder = async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId } = req.params;
      const { reason, note } = req.body;
      const artisanId = req.currentUser!.id;

      //if (!reason || !Object.values(RejectionReason).includes(reason)) {
      //  res.status(400).json({
      //    error: "Valid rejection reason is required",
      //    validReasons: Object.values(RejectionReason),
      //  });
      //}
      await this.orderService.rejectOrder(orderId, artisanId, reason, note);

      res.status(200).json({
        message: "Order rejected successfully",
        orderId,
        reason,
        note,
      });
    } catch (error: any) {
      if (error instanceof BadRequestError) {
        res.status(400).json({ error: error.message });
      } else {
        console.error("Error rejecting order:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  };

  startWork = async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId } = req.params;
      const artisanId = req.currentUser!.id;

      // body: { code: "0427" } — the client's 4-digit start code
      await this.orderService.startWork(orderId, artisanId, req.body?.code);

      res.status(200).json({
        message: "Work started on order",
        orderId,
      });
    } catch (error: any) {
      if (error instanceof BadRequestError) {
        res.status(400).json({ error: error.message });
      } else {
        console.error("Error starting work:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  };

  // GET /api/orders/:orderId/start-code  (client)
  getStartCode = async (req: Request, res: Response): Promise<void> => {
    const startCode = await this.orderService.getStartCode(
      req.params.orderId,
      req.currentUser!.id,
    );
    res.status(200).json({ startCode });
  };

  // POST /api/orders/:orderId/start-code  (client) — new code, old one stops working
  issueStartCode = async (req: Request, res: Response): Promise<void> => {
    const code = await this.orderService.issueStartCode(
      req.params.orderId,
      req.currentUser!.id,
    );
    res.status(201).json({ startCode: { code, used: false } });
  };

  completeWork = async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId } = req.params;
      const artisanId = req.currentUser!.id;

      await this.orderService.completeWork(orderId, artisanId);

      res.status(200).json({
        message: "Work completed successfully",
        orderId,
      });
    } catch (error: any) {
      if (error instanceof BadRequestError) {
        res.status(400).json({ error: error.message });
      } else {
        console.error("Error completing work:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  };

  getArtisanOrders = async (req: Request, res: Response): Promise<void> => {
    try {
      const artisanId = req.currentUser!.id;
      const { status } = req.query;

      const orders = await this.orderService.getArtisanOrders(
        artisanId,
        status as string,
      );

      res.status(200).json({
        artisanId,
        totalOrders: orders.length,
        status: status || "all",
        orders,
      });
    } catch (error: any) {
      console.error("Error fetching artisan orders:", error);
      res.status(500).json({ error: "Internal Server Error" });
    }
  };

  getClientOrders = async (req: Request, res: Response): Promise<void> => {
    try {
      const clientId = req.currentUser!.id;
      const { status } = req.query;

      const orders = await this.orderService.getClientOrders(
        clientId,
        status as string,
      );

      res.status(200).json({
        clientId,
        totalOrders: orders.length,
        status: status || "all",
        orders,
      });
    } catch (error: any) {
      console.error("Error fetching client orders:", error);
      res.status(500).json({ error: "Internal Server Error" });
    }
  };

  getPendingOrdersForArtisan = async (
    req: Request,
    res: Response,
  ): Promise<void> => {
    try {
      const artisanId = req.currentUser!.id;

      const orders =
        await this.orderService.getPendingOrdersForArtisan(artisanId);

      res.status(200).json({
        artisanId,
        pendingOrders: orders.length,
        orders: orders.map((order) => ({
          ...order,
          timeLeft:
            order.artisanResponseDeadline.getTime() - new Date().getTime(),
          timeLeftHours: Math.max(
            0,
            Math.ceil(
              (order.artisanResponseDeadline.getTime() - new Date().getTime()) /
                (1000 * 60 * 60),
            ),
          ),
        })),
      });
    } catch (error: any) {
      console.error("Error fetching pending orders:", error);
      res.status(500).json({ error: "Internal Server Error" });
    }
  };
  async testing(req: Request, res: Response): Promise<void> {
    const { serviceId, clientId, userId } = req.params;
    const result = await this.orderService.testing(serviceId, clientId, userId);
    res.status(200).json(result);
  }

  //draft order
  async createDraftOrder(req: Request, res: Response): Promise<void> {
    // try{
    const {
      uploadedProductId,
      deviceType,
      deviceBrand,
      deviceModel,
      serviceRequired,
    } = req.body;
    const result = await this.orderService.createDraftOrder(
      req.currentUser!.id,
      uploadedProductId,
      deviceType,
      deviceBrand,
      deviceModel,
      serviceRequired,
    );
    res.status(200).json({
      message: "Draft order created. Please select a service to continue.",
      draftOrderId: result.draftOrderId,
      matchingServices: result.matchingServices,
    });
    // } catch (error: any) {
    //   if (error instanceof BadRequestError) {
    //     res.status(400).json({ error: error.//message });
    //   } else {
    //     console.error("Unexpected error:", error);
    //     res.status(500).json({ error: "Internal //Server Error" });
    //   }
    // }
  }

  async confirmOrder(req: Request, res: Response): Promise<void> {
    try {
      const { draftOrderId, serviceId } = req.body;
      const order = await this.orderService.confirmOrder(
        req.currentUser!.id,
        draftOrderId,
        serviceId,
      );

      res.status(201).json({
        message: "Order created successfully",
        order,
      });
    } catch (error: any) {
      if (error instanceof BadRequestError) {
        res.status(400).json({ error: error.message });
      } else {
        console.error("Unexpected error:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  }

  async cancelOrder(req: Request, res: Response): Promise<void> {
    try {
      const { orderId } = req.params;
      const clientId = req.currentUser!.id;
      const role = req.currentUser!.role;

      if (role !== "CLIENT") {
        throw new BadRequestError("Only clients can cancel orders");
      }
      await this.orderService.cancelOrder(orderId, clientId);

      res.status(200).json({
        message: "Order cancelled successfully.  Your funds will be refunded.",
        orderId,
      });
    } catch (error: any) {
      if (error instanceof BadRequestError) {
        res.status(400).json({ error: error.message });
      } else {
        console.error("Unexpected error:", error);
        res.status(500).json({ error: "Internal Server Error" });
      }
    }
  }

  getDashboardStats = async (req: Request, res: Response): Promise<void> => {
    const period = (req.query.period as "today" | "week" | "month") || "today";

    const stats = await this.orderService.getDashboardStats(period);

    res.status(200).json({
      success: true,
      data: stats,
      generatedAt: new Date().toISOString(),
    });
  };

  getDisputeStats = async (req: Request, res: Response): Promise<void> => {
    const stats = await this.orderService.getDisputeStats();

    res.status(200).json({
      success: true,
      data: stats,
      generatedAt: new Date().toISOString(),
    });
  };

  resolveDispute = async (req: Request, res: Response): Promise<void> => {
    const { orderId } = req.params;
    const { resolution, note } = req.body;
    const adminId = req.currentUser!.id;

    if (
      !resolution ||
      !["REFUND_CLIENT", "RELEASE_TO_ARTISAN"].includes(resolution)
    ) {
      throw new BadRequestError(
        "resolution must be either REFUND_CLIENT or RELEASE_TO_ARTISAN",
      );
    }

    await this.orderService.resolveDispute(orderId, resolution, adminId, note);

    res.status(200).json({
      success: true,
      message: `Dispute resolved: ${resolution}`,
      orderId,
      resolution,
    });
  };

  // In orderController.ts
  getLifetimeSpend = async (req: Request, res: Response): Promise<void> => {
    const { userId } = req.params;

    const result = await OrderModel.aggregate([
      { $match: { clientId: userId } },
      {
        $group: {
          _id: null,
          totalSpent: { $sum: "$price" },
          orderCount: { $sum: 1 },
          completedOrders: {
            $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
          },
        },
      },
    ]);

    res.status(200).json({
      success: true,
      data: {
        totalSpent: result[0]?.totalSpent || 0,
        orderCount: result[0]?.orderCount || 0,
        completedOrders: result[0]?.completedOrders || 0,
      },
    });
  };

  getBulkLifetimeSpend = async (req: Request, res: Response): Promise<void> => {
    const { userIds } = req.body;

    if (!userIds || !Array.isArray(userIds)) {
      throw new BadRequestError("userIds array is required");
    }

    const result = await OrderModel.aggregate([
      { $match: { clientId: { $in: userIds } } },
      {
        $group: {
          _id: "$clientId",
          totalSpent: { $sum: "$price" },
          orderCount: { $sum: 1 },
          completedOrders: {
            $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
          },
        },
      },
    ]);

    // Build map keyed by userId
    const spendMap = result.reduce((acc: any, item: any) => {
      acc[item._id] = {
        totalSpent: item.totalSpent,
        orderCount: item.orderCount,
        completedOrders: item.completedOrders,
      };
      return acc;
    }, {});

    // Fill in zeros for users with no orders
    userIds.forEach((id: string) => {
      if (!spendMap[id]) {
        spendMap[id] = { totalSpent: 0, orderCount: 0, completedOrders: 0 };
      }
    });

    res.status(200).json({ success: true, data: spendMap });
  };

  getBulkOrderDetails = async (req: Request, res: Response): Promise<void> => {
    const { orderIds } = req.body;

    if (!orderIds || !Array.isArray(orderIds)) {
      throw new BadRequestError("orderIds array is required");
    }

    const orders = await OrderModel.find({
      _id: { $in: orderIds },
    })
      .select(
        "_id clientId artisanId serviceId price status uploadedProducts createdAt",
      )
      .lean();

    res.status(200).json({ success: true, data: orders });
  };

  async getTopArtisans(req: Request, res: Response) {
    try {
      const limit = Number(req.query.limit) || 10;

      const result = await this.orderService.getTopArtisans(limit);

      res.status(200).json({
        success: true,
        count: result.length,
        data: result,
      });
    } catch (error) {
      res.status(500).json({ error: "Internal Server Error" });
    }
  }
}
