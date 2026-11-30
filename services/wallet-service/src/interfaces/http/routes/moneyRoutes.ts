import { Router } from "express";
import { body, param, query } from "express-validator";
import { AuthMiddleware, ValidateRequest } from "@fixserv-colauncha/shared";
import { MoneyController as C } from "../../controller/moneyController";

// Mounted at /api/wallet (expressApp.ts). All routes act on the logged-in user.
const auth = new AuthMiddleware();
const validate = new ValidateRequest();
const router = Router();
router.use(
  [
    "/me",
    "/banks",
    "/payout-accounts",
    "/payout-settings",
    "/withdraw",
    "/withdrawals",
    "/transfers",
    "/fixpoints/me",
    "/referral/me",
    "/referral/leaderboard",
  ],
  auth.protect,
);

const amount = (field = "amount", min = 1) =>
  body(field).isFloat({ min }).withMessage(`${field} must be a number ≥ ${min}`).toFloat();
const accountFields = [
  body("bankCode").isString().notEmpty().withMessage("bankCode is required"),
  body("accountNumber").matches(/^\d{10}$/).withMessage("Account number must be 10 digits"),
];

// ---------- Earnings screen ----------
router.get("/me", C.summary); // balances: earnings, SafePay, Fixserv wallet, fixpoints
router.get("/me/safepay", C.safePay); // "In SafePay" list
router.get(
  "/me/transactions", // History  ?account=EARNINGS|WALLET&page&limit
  [query("account").optional().isIn(["EARNINGS", "WALLET"])],
  validate.validateRequest,
  C.transactions,
);
router.post("/me/earnings/to-wallet", [amount()], validate.validateRequest, C.earningsToWallet);

// ---------- payout accounts ----------
router.get("/banks", C.banks);
router.post("/payout-accounts/resolve", accountFields, validate.validateRequest, C.resolveAccount);
router.get("/payout-accounts", C.listAccounts);
router.post(
  "/payout-accounts",
  [...accountFields, body("makeDefault").optional().isBoolean().toBoolean()],
  validate.validateRequest,
  C.addAccount,
);
router.patch("/payout-accounts/:id/default", [param("id").notEmpty()], validate.validateRequest, C.setDefaultAccount);
router.delete("/payout-accounts/:id", [param("id").notEmpty()], validate.validateRequest, C.removeAccount);
router.get("/payout-settings", C.getPayoutSettings);
router.patch(
  "/payout-settings",
  [body("autoWithdraw").isBoolean().withMessage("autoWithdraw must be true or false").toBoolean()],
  validate.validateRequest,
  C.updatePayoutSettings,
);

// ---------- withdraw to bank (from Earnings) ----------
router.post(
  "/withdraw",
  [amount("amount", 100), body("payoutAccountId").optional().isString()],
  validate.validateRequest,
  C.withdraw,
);
router.get("/withdrawals", C.withdrawals);

// ---------- send to a person ----------
router.get("/transfers/recipients", [query("q").isString().isLength({ min: 2 })], validate.validateRequest, C.searchRecipients);
router.get("/transfers/recent", C.recentRecipients);
router.post(
  "/transfers",
  [
    body("recipientId").isString().notEmpty(),
    amount("amount", 100),
    body("from").isIn(["EARNINGS", "WALLET"]).withMessage('from must be "EARNINGS" or "WALLET"'),
    body("note").optional().isString().isLength({ max: 100 }),
    body("clientReference").optional().isString().isLength({ min: 8, max: 64 }),
  ],
  validate.validateRequest,
  C.send,
);

// ---------- Fixpoints & Referrals ----------
router.get("/fixpoints/me", C.fixpointsOverview);
router.get("/fixpoints/me/history", C.fixpointsHistory);
router.post(
  "/fixpoints/me/redeem",
  [body("points").optional().isInt({ min: 500 }).toInt()],
  validate.validateRequest,
  C.redeem,
);
router.get(
  "/referral/me/referred",
  [query("status").optional().isIn(["ALL", "SUCCESSFUL", "PENDING", "all", "successful", "pending"])],
  validate.validateRequest,
  C.referred,
);
router.post("/referral/me/invites", C.recordInvite);
router.get(
  "/referral/leaderboard",
  [query("month").optional().matches(/^\d{4}-\d{2}$/)],
  validate.validateRequest,
  C.leaderboard,
);

export { router as moneyRouter };
