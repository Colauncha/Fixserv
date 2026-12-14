import { Router } from "express";
import { PlatformWalletController } from "../../controller/platformWalletController";
import { AuthMiddleware } from "@fixserv-colauncha/shared";
import { requireRole } from "../middlewares/accessGuards"; // the shared one lets requests through

 const router = Router();

const authMiddleware = new AuthMiddleware();

// All routes are ADMIN-only
router.use(authMiddleware.protect, requireRole("ADMIN"));

/**
 * @openapi
 * /api/wallet/platform-wallet/balance:
 *   get:
 *     tags: [Admin]
 *     summary: Fixserv's own wallet (the 5% fees)
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Platform balance
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
// GET  /api/admin/platform-wallet/balance
router.get("/balance", PlatformWalletController.getBalance);

/**
 * @openapi
 * /api/wallet/platform-wallet/transactions:
 *   get:
 *     tags: [Admin]
 *     summary: Platform wallet transactions
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: A page of transactions
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
// GET  /api/admin/platform-wallet/transactions?page=1&limit=20
router.get(
  "/transactions",
  PlatformWalletController.getTransactions,
);

/**
 * @openapi
 * /api/wallet/platform-wallet/withdraw:
 *   post:
 *     tags: [Admin]
 *     summary: Withdraw platform fees to a bank account
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [amount, accountNumber, bankCode]
 *             properties:
 *               amount: { type: number, example: 100000 }
 *               accountNumber: { type: string, pattern: '^\d{10}$', example: "0123456789" }
 *               bankCode: { type: string, example: "058" }
 *     responses:
 *       200:
 *         description: Withdrawal started
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
// POST /api/admin/platform-wallet/withdraw
router.post(
  "/withdraw",
  PlatformWalletController.initiateWithdrawal,
);

export {router as platformWalletRouter};
