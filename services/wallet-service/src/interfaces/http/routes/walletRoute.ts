import axios from "axios";
import {
  AuthMiddleware,
  ValidateRequest,
  requireRole,
} from "@fixserv-colauncha/shared";
import { Router } from "express";
import { body, param, query } from "express-validator";
import express, { Request, Response } from "express";
import { WalletService } from "../../../application/services/walletService";
import { WalletController } from "../../../interfaces/controller/walletController";
import { internalOrAdmin, selfOrAdmin } from "../middlewares/accessGuards";
const authMiddleware = new AuthMiddleware();
const validate = new ValidateRequest();
const router = Router();

router.post(
  "/top-up",
  [
    body("amount").isNumeric().withMessage("Amount is required"),
    body("email").isEmail().withMessage("Valid email is required"),
  ],
  validate.validateRequest,
  async (req: Request, res: Response) => {
    const { amount, email } = req.body;
    const paymentUrl = await WalletService.initiateTopup(amount, email);
    res.status(200).json({
      success: true,
      message: "Payment URL generated successfully",
      data: {
        paymentUrl,
        instructions:
          "Complete payment at the provided URL. Your wallet will be automatically credited upon successful payment.",
      },
    });
  },
);

/////////////////////////////
// ==================== WITHDRAWAL ROUTES ====================

// Get banks list for withdrawal
router.get("/withdrawal/banks", WalletController.getBanksListHandler);

// Resolve account details
router.post(
  "/withdrawal/resolve-account",
  [
    body("accountNumber")
      .isLength({ min: 10, max: 10 })
      .withMessage("Account number must be 10 digits")
      .matches(/^\d+$/)
      .withMessage("Account number must contain only digits"),
    body("bankCode").notEmpty().withMessage("Bank code is required"),
  ],
  validate.validateRequest,
  WalletController.resolveAccountHandler,
);

// Initiate withdrawal
router.post(
  "/withdrawal/initiate",
  authMiddleware.protect,
  requireRole("CLIENT", "ARTISAN"),
  [
    // body("userId").notEmpty().withMessage("User ID is required"),
    body("amount")
      .isFloat({ min: 100 })
      .withMessage("Amount must be at least 100 NGN"),
    body("accountNumber")
      .isLength({ min: 10, max: 10 })
      .withMessage("Account number must be 10 digits")
      .matches(/^\d+$/)
      .withMessage("Account number must contain only digits"),
    body("bankCode").notEmpty().withMessage("Bank code is required"),
    body("pin")
      .optional()
      .isLength({ min: 4 })
      .withMessage("PIN must be at least 4 characters"),
  ],
  validate.validateRequest,
  WalletController.initiateWithdrawalHandler,
);

// Process withdrawal (admin/automated endpoint)
router.post(
  "/withdrawal/process/:withdrawalId",
  internalOrAdmin,
  [param("withdrawalId").notEmpty().withMessage("Withdrawal ID is required")],
  validate.validateRequest,
  // authMiddleware.requireAdmin, // Uncomment if you have admin middleware
  WalletController.processWithdrawalHandler,
);

// Get withdrawal history for a user
router.get(
  "/withdrawal/history/:userId",
  selfOrAdmin("userId"),
  [
    param("userId").notEmpty().withMessage("User ID is required"),
    query("page")
      .optional()
      .isInt({ min: 1 })
      .withMessage("Page must be a positive integer"),
    query("limit")
      .optional()
      .isInt({ min: 1, max: 100 })
      .withMessage("Limit must be between 1 and 100"),
  ],
  validate.validateRequest,
  WalletController.getWithdrawalHistoryHandler,
);

// Get pending withdrawals (admin endpoint)
router.get(
  "/withdrawal/pending",
  internalOrAdmin,
  // authMiddleware.requireAdmin, // Uncomment if you have admin middleware
  WalletController.getPendingWithdrawalsHandler,
);

// Cancel withdrawal
router.delete(
  "/withdrawal/cancel/:userId/:withdrawalId",
  selfOrAdmin("userId"),
  [
    param("userId").notEmpty().withMessage("User ID is required"),
    param("withdrawalId").notEmpty().withMessage("Withdrawal ID is required"),
  ],
  validate.validateRequest,
  WalletController.cancelWithdrawalHandler,
);
///////////////////////////////////////////////////////

// SafePay — only order-management (internal key) or an admin may move escrow
router.post(
  "/lock-funds",
  internalOrAdmin,
  WalletController.lockFundsForOrderHandler,
);

router.post(
  "/release-funds",
  internalOrAdmin,
  WalletController.releaseFundsToArtisanHandler,
);

router.post(
  "/refund-funds",
  internalOrAdmin,
  WalletController.refundFundsToClientHandler,
);

router.get("/top-up/verify/:reference", async (req: Request, res: Response) => {
  console.log(
    "⚠️ Manual verification endpoint called - should only be used for debugging",
  );
  const { reference } = req.params;
  const data = await WalletService.verifyTopup(reference);
  res.status(200).json(data);
});

router.get(
  "/get-balance/:userId",
  selfOrAdmin("userId"),
  WalletController.getWalletBalanceHandler,
);
router.get(
  "/get-transaction/:userId",
  selfOrAdmin("userId"),
  WalletController.getTransactionHistoryHandler,
);

// Health check for webhook
router.get("/webhook/health", WalletController.webhookHealthCheck);

// Referral and Fixpoints routes
// Signup + verification bonuses come from user_events; these HTTP doors are
// internal/admin only (they used to let anyone award themselves points).
router.post(
  "/signup",
  internalOrAdmin,
  WalletController.handleNewUserSignupHandler,
);
router.post(
  "/artisan/verify",
  internalOrAdmin,
  WalletController.handleArtisanVerificationHandler,
);
router.get(
  "/fixpoints/balance/:userId",
  selfOrAdmin("userId"),
  WalletController.getFixpointsBalanceHandler,
);

router.post(
  "/fixpoints/redeem",
  authMiddleware.protect,
  WalletController.redeemFixpointsHandler,
);

router.get(
  "/referral/info/:userId",
  selfOrAdmin("userId"),
  WalletController.getReferralInfoHandler,
);
router.get(
  "/fixpoints/history/:userId",
  selfOrAdmin("userId"),

  WalletController.getFixpointsTransactionHistoryHandler,
);
router.get(
  "/referral/validate/:code",
  WalletController.validateReferralCodeHandler,
);
router.get(
  "/referral/analytics",
  authMiddleware.protect,
  requireRole("ADMIN"),
  WalletController.getReferralAnalyticsHandler,
); // Admin only

router.post(
  "/lock",
  authMiddleware.protect,
  requireRole("CLIENT"),
  WalletController.manualLockFundsHandler,
);

router.post(
  "/unlock",
  authMiddleware.protect,
  requireRole("CLIENT"),
  WalletController.manualUnlockFundsHandler,
);

router.get(
  "/locked-breakdown/:userId",
  selfOrAdmin("userId"),
  WalletController.getLockedFundsBreakdownHandler,
);

router.get(
  "/admin/monitor-transactions",
  authMiddleware.protect,
  requireRole("ADMIN"),
  WalletController.monitorTransactionsHandler,
);

export { router as walletRouter };
