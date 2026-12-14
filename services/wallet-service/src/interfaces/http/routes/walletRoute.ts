import axios from "axios";
import { AuthMiddleware, ValidateRequest } from "@fixserv-colauncha/shared";
import { Router } from "express";
import { body, param, query } from "express-validator";
import express, { Request, Response } from "express";
import { WalletService } from "../../../application/services/walletService";
import { WalletController } from "../../../interfaces/controller/walletController";
import {
  internalOrAdmin,
  selfOrAdmin,
  requireRole, // local version: the shared one lets the request through
} from "../middlewares/accessGuards";
const authMiddleware = new AuthMiddleware();
const validate = new ValidateRequest();
const router = Router();

/**
 * @openapi
 * /api/wallet/top-up:
 *   post:
 *     tags: [Balances]
 *     summary: Top up the Fixserv wallet (Paystack checkout)
 *     description: |
 *       Returns a Paystack checkout link. Open `authorization_url` in a webview or browser.
 *       The wallet of the user with this **email** is credited automatically when Paystack confirms the payment (webhook).
 *       Refresh `GET /api/wallet/me` afterwards.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [amount, email]
 *             properties:
 *               amount: { type: number, example: 10000, description: Naira }
 *               email: { type: string, format: email, description: The account's email }
 *     responses:
 *       200:
 *         description: Checkout link created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: Payment URL generated successfully }
 *                 data:
 *                   type: object
 *                   properties:
 *                     paymentUrl:
 *                       type: object
 *                       description: Paystack's initialize response
 *                       properties:
 *                         authorization_url: { type: string, example: https://checkout.paystack.com/0peioxfhpn }
 *                         access_code: { type: string }
 *                         reference: { type: string }
 *                     instructions: { type: string }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 */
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

/**
 * @openapi
 * /api/wallet/withdrawal/banks:
 *   get:
 *     tags: [Legacy]
 *     summary: Banks list
 *     deprecated: true
 *     description: "Use `GET /api/wallet/banks` instead."
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
// Get banks list for withdrawal
router.get("/withdrawal/banks", WalletController.getBanksListHandler);

/**
 * @openapi
 * /api/wallet/withdrawal/resolve-account:
 *   post:
 *     tags: [Legacy]
 *     summary: Resolve an account number
 *     deprecated: true
 *     description: "Use `POST /api/wallet/payout-accounts/resolve` instead."
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               accountNumber: { type: string, example: "0123454821" }
 *               bankCode: { type: string, example: "058" }
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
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

/**
 * @openapi
 * /api/wallet/withdrawal/initiate:
 *   post:
 *     tags: [Legacy]
 *     summary: Withdraw to a bank account
 *     deprecated: true
 *     description: "Use `POST /api/wallet/withdraw` instead."
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [amount, accountNumber, bankCode]
 *             properties:
 *               amount: { type: number, minimum: 100, example: 20000 }
 *               accountNumber: { type: string, example: "0123454821" }
 *               bankCode: { type: string, example: "058" }
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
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

/**
 * @openapi
 * /api/wallet/withdrawal/history/{userId}:
 *   get:
 *     tags: [Legacy]
 *     summary: Withdrawal history
 *     deprecated: true
 *     description: "Use `GET /api/wallet/withdrawals` instead."
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string }
 *         description: Must be the logged-in user (or an admin)
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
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

/**
 * @openapi
 * /api/wallet/withdrawal/pending:
 *   get:
 *     tags: [Admin]
 *     summary: Withdrawals still waiting on Paystack
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Pending withdrawals
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     withdrawals: { type: array, items: { type: object } }
 *                     count: { type: integer, example: 2 }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
// Get pending withdrawals (admin endpoint)
router.get(
  "/withdrawal/pending",
  internalOrAdmin,
  // authMiddleware.requireAdmin, // Uncomment if you have admin middleware
  WalletController.getPendingWithdrawalsHandler,
);

/**
 * @openapi
 * /api/wallet/withdrawal/cancel/{userId}/{withdrawalId}:
 *   delete:
 *     tags: [Legacy]
 *     summary: Cancel a pending withdrawal
 *     deprecated: true
 *     description: "Withdrawals from `POST /api/wallet/withdraw` go straight to Paystack and can't be cancelled."
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string }
 *         description: Must be the logged-in user (or an admin)
 *       - in: path
 *         name: withdrawalId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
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

/**
 * @openapi
 * /api/wallet/get-balance/{userId}:
 *   get:
 *     tags: [Legacy]
 *     summary: Wallet balance
 *     deprecated: true
 *     description: "Use `GET /api/wallet/me` instead."
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string }
 *         description: Must be the logged-in user (or an admin)
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get(
  "/get-balance/:userId",
  selfOrAdmin("userId"),
  WalletController.getWalletBalanceHandler,
);
/**
 * @openapi
 * /api/wallet/get-transaction/{userId}:
 *   get:
 *     tags: [Legacy]
 *     summary: Transaction history
 *     deprecated: true
 *     description: "Use `GET /api/wallet/me/transactions` instead."
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string }
 *         description: Must be the logged-in user (or an admin)
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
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
/**
 * @openapi
 * /api/wallet/fixpoints/balance/{userId}:
 *   get:
 *     tags: [Legacy]
 *     summary: Fixpoints balance
 *     deprecated: true
 *     description: "Use `GET /api/wallet/fixpoints/me` instead."
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string }
 *         description: Must be the logged-in user (or an admin)
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get(
  "/fixpoints/balance/:userId",
  selfOrAdmin("userId"),
  WalletController.getFixpointsBalanceHandler,
);

/**
 * @openapi
 * /api/wallet/fixpoints/redeem:
 *   post:
 *     tags: [Legacy]
 *     summary: Redeem Fixpoints
 *     deprecated: true
 *     description: "Use `POST /api/wallet/fixpoints/me/redeem` instead."
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               points: { type: integer, example: 500 }
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post(
  "/fixpoints/redeem",
  authMiddleware.protect,
  WalletController.redeemFixpointsHandler,
);

/**
 * @openapi
 * /api/wallet/referral/info/{userId}:
 *   get:
 *     tags: [Legacy]
 *     summary: Referral code and stats
 *     deprecated: true
 *     description: "Use `GET /api/wallet/fixpoints/me` instead."
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string }
 *         description: Must be the logged-in user (or an admin)
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get(
  "/referral/info/:userId",
  selfOrAdmin("userId"),
  WalletController.getReferralInfoHandler,
);
/**
 * @openapi
 * /api/wallet/fixpoints/history/{userId}:
 *   get:
 *     tags: [Legacy]
 *     summary: Fixpoints history
 *     deprecated: true
 *     description: "Use `GET /api/wallet/fixpoints/me/history` instead."
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string }
 *         description: Must be the logged-in user (or an admin)
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get(
  "/fixpoints/history/:userId",
  selfOrAdmin("userId"),

  WalletController.getFixpointsTransactionHistoryHandler,
);
/**
 * @openapi
 * /api/wallet/referral/validate/{code}:
 *   get:
 *     tags: [Fixpoints & referrals]
 *     summary: Check a referral code (sign-up screen)
 *     description: No login needed. Use it to show a tick next to the code before the user registers.
 *     parameters:
 *       - in: path
 *         name: code
 *         required: true
 *         schema: { type: string, example: FX-EMJ123 }
 *         description: Case doesn't matter
 *     responses:
 *       200:
 *         description: Valid
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: Valid referral code }
 *                 isValid: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     code: { type: string, example: FX-EMJ123 }
 *                     userType: { type: string, example: ARTISAN }
 *                     usageCount: { type: integer, example: 4 }
 *       400:
 *         description: Wrong format
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: false }
 *                 message: { type: string, example: Invalid referral code format }
 *                 isValid: { type: boolean, example: false }
 *       404:
 *         description: Not found or inactive (same body shape, isValid false)
 */
router.get(
  "/referral/validate/:code",
  WalletController.validateReferralCodeHandler,
);
/**
 * @openapi
 * /api/wallet/referral/analytics:
 *   get:
 *     tags: [Admin]
 *     summary: Referral programme analytics
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Analytics
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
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

/**
 * @openapi
 * /api/wallet/locked-breakdown/{userId}:
 *   get:
 *     tags: [Legacy]
 *     summary: Money held in SafePay, per order
 *     deprecated: true
 *     description: "Use `GET /api/wallet/me` (`wallet.lockedInBookings`) instead."
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string }
 *         description: Must be the logged-in user (or an admin)
 *     responses:
 *       200:
 *         description: OK
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get(
  "/locked-breakdown/:userId",
  selfOrAdmin("userId"),
  WalletController.getLockedFundsBreakdownHandler,
);

/**
 * @openapi
 * /api/wallet/admin/monitor-transactions:
 *   get:
 *     tags: [Admin]
 *     summary: Search wallet transactions across all users
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: startDate
 *         schema: { type: string, format: date, example: "2026-12-01" }
 *       - in: query
 *         name: endDate
 *         schema: { type: string, format: date, example: "2026-12-31" }
 *       - in: query
 *         name: status
 *         schema: { type: string, enum: [PENDING, SUCCESS, FAILED] }
 *       - in: query
 *         name: purpose
 *         schema: { type: string, example: TRANSFER_SENT }
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: Matching transactions
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/admin/monitor-transactions",
  authMiddleware.protect,
  requireRole("ADMIN"),
  WalletController.monitorTransactionsHandler,
);

export { router as walletRouter };
