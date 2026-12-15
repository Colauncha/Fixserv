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

/**
 * @openapi
 * /api/wallet/me:
 *   get:
 *     tags: [Balances]
 *     summary: All my balances (Earnings screen and wallet card)
 *     description: |
 *       One call for the Earnings screen:
 *       - `earnings.balance`: "Earnings balance · Ready to use"
 *       - `safePay.total`: "+ ₦41,325 still in SafePay". This is what the artisan will receive, after Fixserv's 5%.
 *       - `wallet.balance`: "Fixserv wallet · For booking services yourself"
 *       - `fixpoints`: points and their naira worth
 *       - `withdraw`: free withdrawals left today, the default payout account, and the auto-withdraw setting
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Balances
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     earnings:
 *                       type: object
 *                       properties:
 *                         balance: { type: number, example: 85000 }
 *                         totalEarned: { type: number, example: 412500 }
 *                         onTheWayToBank: { type: number, example: 20000, description: Withdrawals sent to Paystack but not confirmed yet }
 *                     safePay:
 *                       type: object
 *                       properties:
 *                         total: { type: number, example: 41325, description: What you'll receive (after 5%) }
 *                         gross: { type: number, example: 43500, description: What clients paid }
 *                         jobs: { type: integer, example: 3 }
 *                     wallet:
 *                       type: object
 *                       properties:
 *                         balance: { type: number, example: 12000 }
 *                         lockedInBookings: { type: number, example: 15000, description: "Client side: money held in SafePay for jobs you booked" }
 *                     fixpoints:
 *                       type: object
 *                       properties:
 *                         points: { type: integer, example: 620 }
 *                         worth: { type: number, example: 1240 }
 *                     withdraw:
 *                       type: object
 *                       properties:
 *                         freeLeftToday: { type: integer, example: 3 }
 *                         fee: { type: number, example: 0 }
 *                         defaultAccount:
 *                           type: object
 *                           nullable: true
 *                           properties:
 *                             id: { type: string }
 *                             bankName: { type: string, example: Guaranty Trust Bank }
 *                             accountLast4: { type: string, example: "4821" }
 *                             accountName: { type: string, example: JOHNSON EMEKA CHUKWUDI }
 *                         autoWithdraw: { type: boolean, example: true }
 *                     status: { type: string, example: ACTIVE }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get("/me", C.summary); // balances: earnings, SafePay, Fixserv wallet, fixpoints

/**
 * @openapi
 * /api/wallet/me/safepay:
 *   get:
 *     tags: [Balances]
 *     summary: Jobs whose money is held in SafePay (artisan)
 *     description: |
 *       The "In SafePay" list: jobs clients have paid for that aren't released yet.
 *       `amount` is what the artisan will receive (job price minus Fixserv's 5%).
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: SafePay items, newest first (max 100)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     total: { type: number, example: 41325 }
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           orderId: { type: string }
 *                           title: { type: string, example: Samsung A54 screen replacement }
 *                           amount: { type: number, example: 14250, description: What you'll receive }
 *                           jobPrice: { type: number, example: 15000 }
 *                           fixservFee: { type: number, example: 750 }
 *                           orderStatus: { type: string, nullable: true, example: IN_PROGRESS }
 *                           heldSince: { type: string, format: date-time }
 *                           note: { type: string, example: Released when the client confirms, or 24 hours after you mark the job done }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get("/me/safepay", C.safePay); // "In SafePay" list

/**
 * @openapi
 * /api/wallet/me/transactions:
 *   get:
 *     tags: [Balances]
 *     summary: Transaction history
 *     description: Newest first. Filter by the balance that moved. Leave `account` out to get both.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: account
 *         schema: { type: string, enum: [EARNINGS, WALLET] }
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: A page of transactions
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     transactions:
 *                       type: array
 *                       items: { $ref: '#/components/schemas/WalletTransaction' }
 *                     pagination: { $ref: '#/components/schemas/Pagination' }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get(
  "/me/transactions", // History  ?account=EARNINGS|WALLET&page&limit
  [query("account").optional().isIn(["EARNINGS", "WALLET"])],
  validate.validateRequest,
  C.transactions,
);

/**
 * @openapi
 * /api/wallet/me/earnings/to-wallet:
 *   post:
 *     tags: [Send money]
 *     summary: Move money from Earnings to my Fixserv wallet
 *     description: '"Send Money → To my Fixserv wallet". Free and instant.'
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [amount]
 *             properties:
 *               amount: { type: number, minimum: 1, example: 5000 }
 *     responses:
 *       200:
 *         description: Moved
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     message: { type: string, example: ₦5,000 moved to your Fixserv wallet }
 *                     reference: { type: string, example: E2W_9a1c… }
 *                     earningsBalance: { type: number, example: 80000 }
 *                     walletBalance: { type: number, example: 17000 }
 *       400:
 *         description: "Not enough earnings. Available: ₦…"
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post("/me/earnings/to-wallet", [amount()], validate.validateRequest, C.earningsToWallet);

// ---------- payout accounts ----------

/**
 * @openapi
 * /api/wallet/banks:
 *   get:
 *     tags: [Payout accounts]
 *     summary: Nigerian banks (for the bank picker)
 *     description: From Paystack, cached for 24 hours. Send the `code` as `bankCode`.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Banks
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       name: { type: string, example: Guaranty Trust Bank }
 *                       code: { type: string, example: "058" }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get("/banks", C.banks);

/**
 * @openapi
 * /api/wallet/payout-accounts/resolve:
 *   post:
 *     tags: [Payout accounts]
 *     summary: Look up the account name before adding it
 *     description: |
 *       Step 1 of "Add payout bank account". Shows the ACCOUNT NAME from the bank
 *       and whether it matches the user's name ("Matches the name on your ID").
 *       Only accounts where `matchesName` is true can be added.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [bankCode, accountNumber]
 *             properties:
 *               bankCode: { type: string, example: "058" }
 *               accountNumber: { type: string, pattern: '^\d{10}$', example: "0123454821" }
 *     responses:
 *       200:
 *         description: Account found
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     bankName: { type: string, example: Guaranty Trust Bank }
 *                     bankCode: { type: string, example: "058" }
 *                     accountNumber: { type: string, example: "0123454821" }
 *                     accountName: { type: string, example: JOHNSON EMEKA CHUKWUDI }
 *                     matchesName: { type: boolean, example: true }
 *                     message: { type: string, example: Matches the name on your ID }
 *       400:
 *         description: Unknown bank, or "We couldn't find this account. Check the number and bank."
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post("/payout-accounts/resolve", accountFields, validate.validateRequest, C.resolveAccount);

/**
 * @openapi
 * /api/wallet/payout-accounts:
 *   get:
 *     tags: [Payout accounts]
 *     summary: My payout accounts
 *     description: Default account first. Account numbers are masked to the last 4 digits.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Accounts
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     accounts:
 *                       type: array
 *                       items: { $ref: '#/components/schemas/PayoutAccount' }
 *                     autoWithdraw: { type: boolean, example: true }
 *                     autoWithdrawDay: { type: string, example: Friday }
 *                     maxAccounts: { type: integer, example: 3 }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *   post:
 *     tags: [Payout accounts]
 *     summary: Add a payout account
 *     description: |
 *       The account name must match the user's name. Up to 3 accounts.
 *       The first account becomes the default automatically.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [bankCode, accountNumber]
 *             properties:
 *               bankCode: { type: string, example: "058" }
 *               accountNumber: { type: string, pattern: '^\d{10}$', example: "0123454821" }
 *               makeDefault: { type: boolean, example: false }
 *     responses:
 *       201:
 *         description: Added
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     message: { type: string, example: Guaranty Trust Bank ••••4821 has been added as one of your payout banks }
 *                     account: { $ref: '#/components/schemas/PayoutAccount' }
 *       400:
 *         description: Name doesn't match, already added, or already 3 accounts
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get("/payout-accounts", C.listAccounts);
router.post(
  "/payout-accounts",
  [...accountFields, body("makeDefault").optional().isBoolean().toBoolean()],
  validate.validateRequest,
  C.addAccount,
);

/**
 * @openapi
 * /api/wallet/payout-accounts/{id}/default:
 *   patch:
 *     tags: [Payout accounts]
 *     summary: Make an account the default
 *     description: Withdrawals and Friday auto-payouts go to the default account.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The account, now default
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data: { $ref: '#/components/schemas/PayoutAccount' }
 *       400:
 *         description: Payout account not found
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.patch("/payout-accounts/:id/default", [param("id").notEmpty()], validate.validateRequest, C.setDefaultAccount);

/**
 * @openapi
 * /api/wallet/payout-accounts/{id}:
 *   delete:
 *     tags: [Payout accounts]
 *     summary: Remove a payout account
 *     description: The default account can't be removed while there are others. Change the default first.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Removed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     message: { type: string, example: Guaranty Trust Bank ••••4821 removed }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.delete("/payout-accounts/:id", [param("id").notEmpty()], validate.validateRequest, C.removeAccount);

/**
 * @openapi
 * /api/wallet/payout-settings:
 *   get:
 *     tags: [Payout accounts]
 *     summary: Auto-withdraw setting
 *     description: When on (the default), Earnings of ₦1,000 or more go to the default account every Friday at 10:00 (Lagos time).
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Settings
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     autoWithdraw: { type: boolean, example: true }
 *                     day: { type: string, example: Friday }
 *                     time: { type: string, example: "10:00" }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *   patch:
 *     tags: [Payout accounts]
 *     summary: Turn auto-withdraw on or off
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [autoWithdraw]
 *             properties:
 *               autoWithdraw: { type: boolean, example: false }
 *     responses:
 *       200:
 *         description: Updated settings (same shape as GET)
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get("/payout-settings", C.getPayoutSettings);
router.patch(
  "/payout-settings",
  [body("autoWithdraw").isBoolean().withMessage("autoWithdraw must be true or false").toBoolean()],
  validate.validateRequest,
  C.updatePayoutSettings,
);

// ---------- withdraw to bank (from Earnings) ----------

/**
 * @openapi
 * /api/wallet/withdraw:
 *   post:
 *     tags: [Withdraw]
 *     summary: Withdraw Earnings to a bank account
 *     description: |
 *       Free. Minimum ₦100, 3 withdrawals a day (Friday auto-payouts don't count).
 *       Goes to the default payout account unless `payoutAccountId` is sent.
 *
 *       The response comes back with status `PROCESSING`. The money is "on the way" until Paystack confirms,
 *       usually within 5 minutes. If the transfer fails, the amount goes back to Earnings and the user gets a notification.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [amount]
 *             properties:
 *               amount: { type: number, minimum: 100, example: 20000 }
 *               payoutAccountId: { type: string, description: Leave out to use the default account }
 *     responses:
 *       200:
 *         description: Withdrawal sent to the bank
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     message: { type: string, example: Withdrawal on its way. It usually arrives within 5 minutes. }
 *                     reference: { type: string, example: wd_4b1d9c0e7a2f4e3c9d8b6a5f4e3d2c1b }
 *                     amount: { type: number, example: 20000 }
 *                     fee: { type: number, example: 0 }
 *                     to: { $ref: '#/components/schemas/PayoutAccount' }
 *                     status: { type: string, example: PROCESSING }
 *                     leftInEarnings: { type: number, example: 65000 }
 *       400:
 *         description: |
 *           Not enough earnings, no payout account ("Add a payout bank account first"),
 *           daily limit reached, or Paystack refused the transfer (money is back in Earnings).
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post(
  "/withdraw",
  [amount("amount", 100), body("payoutAccountId").optional().isString()],
  validate.validateRequest,
  C.withdraw,
);

/**
 * @openapi
 * /api/wallet/withdrawals:
 *   get:
 *     tags: [Withdraw]
 *     summary: My withdrawals
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: Newest first
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     withdrawals:
 *                       type: array
 *                       items: { $ref: '#/components/schemas/Withdrawal' }
 *                     pagination: { $ref: '#/components/schemas/Pagination' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get("/withdrawals", C.withdrawals);

// ---------- send to a person ----------

/**
 * @openapi
 * /api/wallet/transfers/recipients:
 *   get:
 *     tags: [Send money]
 *     summary: Find someone to send money to
 *     description: |
 *       The search box: name, phone, email, or `@FixservID` (their referral code, e.g. `@FX-EMJ123`).
 *       Suspended users and the sender are left out.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: q
 *         required: true
 *         schema: { type: string, minLength: 2 }
 *         example: ada
 *     responses:
 *       200:
 *         description: Up to 10 people
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     results:
 *                       type: array
 *                       items: { $ref: '#/components/schemas/Recipient' }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get("/transfers/recipients", [query("q").isString().isLength({ min: 2 })], validate.validateRequest, C.searchRecipients);

/**
 * @openapi
 * /api/wallet/transfers/recent:
 *   get:
 *     tags: [Send money]
 *     summary: People I sent money to recently
 *     description: The "Recent" row. Up to 8, most recent first.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Recent recipients
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     recent:
 *                       type: array
 *                       items: { $ref: '#/components/schemas/Recipient' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get("/transfers/recent", C.recentRecipients);

/**
 * @openapi
 * /api/wallet/transfers:
 *   post:
 *     tags: [Send money]
 *     summary: Send money to another Fixserv user
 *     description: |
 *       Instant and final. The money lands in the recipient's **Fixserv wallet**, and they get a notification.
 *       - `from`: which of my balances pays: `EARNINGS` or `WALLET`.
 *       - Limits: ₦100 to ₦200,000 per transfer, ₦500,000 per day.
 *       - `clientReference`: generate a new UUID each time the user taps **Send**, and reuse it on retries.
 *         A retry with the same value returns the first receipt instead of sending twice.
 *       - To move money to yourself, use `POST /api/wallet/me/earnings/to-wallet`.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [recipientId, amount, from]
 *             properties:
 *               recipientId: { type: string, description: "`id` from recipients search or recent" }
 *               amount: { type: number, minimum: 100, maximum: 200000, example: 5000 }
 *               from: { type: string, enum: [EARNINGS, WALLET], example: EARNINGS }
 *               note: { type: string, maxLength: 100, example: For the charger }
 *               clientReference: { type: string, minLength: 8, maxLength: 64, example: 0f8fad5b-d9cb-469f-a165-70867728950e }
 *     responses:
 *       200:
 *         description: Sent (or the earlier receipt, for a retry)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     message: { type: string, example: Transfer of ₦5,000 has been made to Ada Obi }
 *                     reference: { type: string, example: P2P_3f6c1a2e-… }
 *                     amount: { type: number, example: 5000 }
 *                     from: { type: string, example: EARNINGS }
 *                     to: { $ref: '#/components/schemas/Recipient' }
 *                     balanceAfter: { type: number, example: 80000, description: The paying balance after sending. Missing on a retry. }
 *                     createdAt: { type: string, format: date-time }
 *       400:
 *         description: Not enough balance, over a limit, unknown recipient, or sending to yourself
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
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

/**
 * @openapi
 * /api/wallet/fixpoints/me:
 *   get:
 *     tags: [Fixpoints & referrals]
 *     summary: Fixpoints & Referrals screen
 *     description: |
 *       Everything for the top of the screen and the "My Fixpoints" tab:
 *       referral code and link, points and their worth, progress to the next 500, and points from tasks this month.
 *       A referral code is created on the first call if the user has none.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Overview
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     referralCode: { type: string, example: FX-EMJ123 }
 *                     referralLink: { type: string, example: https://fixserv.co/sign-up?ref=FX-EMJ123 }
 *                     inviteReward: { type: integer, example: 150, description: Points per successful referral }
 *                     totalPoints: { type: integer, example: 620 }
 *                     worth: { type: number, example: 1240 }
 *                     referralsCompleted: { type: integer, example: 2 }
 *                     nextReward:
 *                       type: object
 *                       properties:
 *                         ready: { type: boolean, example: true }
 *                         label: { type: string, example: Ready now }
 *                         pointsToGo: { type: integer, description: Only when not ready }
 *                     myFixpoints:
 *                       type: object
 *                       properties:
 *                         rate: { type: string, example: 1000 pts = ₦2,000 }
 *                         canRedeem: { type: boolean, example: true }
 *                         redeemablePoints: { type: integer, example: 500 }
 *                         redeemableNaira: { type: number, example: 1000 }
 *                         progress:
 *                           type: object
 *                           properties:
 *                             current: { type: integer, example: 500 }
 *                             target: { type: integer, example: 500 }
 *                     tasksThisMonth:
 *                       type: object
 *                       properties:
 *                         points: { type: integer, example: 300 }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get("/fixpoints/me", C.fixpointsOverview);

/**
 * @openapi
 * /api/wallet/fixpoints/me/history:
 *   get:
 *     tags: [Fixpoints & referrals]
 *     summary: Fixpoints earned and spent
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: Newest first
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     transactions:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id: { type: string }
 *                           type: { type: string, enum: [CREDIT, DEBIT] }
 *                           points: { type: integer, example: 150 }
 *                           reason:
 *                             type: string
 *                             example: REFERRAL_REWARD
 *                             description: SIGNUP_BONUS, VERIFICATION_BONUS, REFERRAL_REWARD, PROFILE_COMPLETION_BONUS, FIRST_BOOKING_BONUS, FIRST_FEEDBACK_BONUS, LEADERBOARD_BONUS, REDEMPTION, …
 *                           metadata: { type: object }
 *                           createdAt: { type: string, format: date-time }
 *                     pagination: { $ref: '#/components/schemas/Pagination' }
 *                     summary:
 *                       type: object
 *                       properties:
 *                         currentBalance: { type: integer, example: 620 }
 *                         totalEarned: { type: integer, example: 1120 }
 *                         totalRedeemed: { type: integer, example: 500 }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get("/fixpoints/me/history", C.fixpointsHistory);

/**
 * @openapi
 * /api/wallet/fixpoints/me/redeem:
 *   post:
 *     tags: [Fixpoints & referrals]
 *     summary: Redeem Fixpoints into the Fixserv wallet
 *     description: |
 *       500 pts = ₦1,000. Redeem in blocks of 500 (500, 1000, 1500 …).
 *       Leave `points` out to redeem everything redeemable.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               points: { type: integer, minimum: 500, multipleOf: 500, example: 500 }
 *     responses:
 *       200:
 *         description: Redeemed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: 500 Fixpoints redeemed — ₦1,000 added to your Fixserv wallet }
 *                 data:
 *                   type: object
 *                   properties:
 *                     pointsRedeemed: { type: integer, example: 500 }
 *                     nairaAmount: { type: number, example: 1000 }
 *                     newPointsBalance: { type: integer, example: 120 }
 *                     walletBalance: { type: number, example: 13000 }
 *                     transactionReference: { type: string, example: FXP_7d2e… }
 *       400:
 *         description: Under 500 points, not a multiple of 500, or not enough points
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post(
  "/fixpoints/me/redeem",
  [body("points").optional().isInt({ min: 500 }).toInt()],
  validate.validateRequest,
  C.redeem,
);

/**
 * @openapi
 * /api/wallet/referral/me/referred:
 *   get:
 *     tags: [Fixpoints & referrals]
 *     summary: People I referred (Referred tab)
 *     description: |
 *       A referral is **PENDING** after the friend signs up. It becomes **SUCCESSFUL**, earning the referrer 150 pts,
 *       when the friend finishes their first job with someone other than the referrer.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema: { type: string, enum: [ALL, SUCCESSFUL, PENDING], default: ALL }
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: Referred people and tab counts
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     stats:
 *                       type: object
 *                       properties:
 *                         invited: { type: integer, example: 7 }
 *                         signedUp: { type: integer, example: 4 }
 *                         successful: { type: integer, example: 2 }
 *                         pending: { type: integer, example: 2 }
 *                         pointsEarned: { type: integer, example: 300 }
 *                     tabs:
 *                       type: object
 *                       properties:
 *                         all: { type: integer, example: 4 }
 *                         successful: { type: integer, example: 2 }
 *                         pending: { type: integer, example: 2 }
 *                     referred:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           userId: { type: string }
 *                           name: { type: string, example: Tunde Bakare }
 *                           role: { type: string, example: CLIENT }
 *                           status: { type: string, enum: [SUCCESSFUL, PENDING] }
 *                           points: { type: integer, example: 150 }
 *                           note: { type: string, example: Waiting for their first completed job }
 *                           signedUpAt: { type: string, format: date-time }
 *                           completedAt: { type: string, format: date-time, nullable: true }
 *                     pagination: { $ref: '#/components/schemas/Pagination' }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get(
  "/referral/me/referred",
  [query("status").optional().isIn(["ALL", "SUCCESSFUL", "PENDING", "all", "successful", "pending"])],
  validate.validateRequest,
  C.referred,
);

/**
 * @openapi
 * /api/wallet/referral/me/invites:
 *   post:
 *     tags: [Fixpoints & referrals]
 *     summary: Count an invite
 *     description: Call this after the share sheet closes, so "Invited" goes up. No body.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Updated referral stats (same shape as `data.stats` in the Referred tab)
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post("/referral/me/invites", C.recordInvite);

/**
 * @openapi
 * /api/wallet/referral/leaderboard:
 *   get:
 *     tags: [Fixpoints & referrals]
 *     summary: Monthly referral leaderboard
 *     description: |
 *       Ranked by successful referrals in the month (Lagos time). The top 3 get 1000, 500 and 250 bonus points on the 1st of the next month.
 *       `me` is the viewer's own rank, or null if they have no successful referrals that month.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: month
 *         schema: { type: string, pattern: '^\d{4}-\d{2}$', example: "2026-12" }
 *         description: Defaults to the current month
 *     responses:
 *       200:
 *         description: Top 20 and my rank
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     month: { type: string, example: "2026-12" }
 *                     endsAt: { type: string, format: date-time }
 *                     bonusPaidOn: { type: string, format: date-time }
 *                     banner: { type: string, example: December ends 2026-12-31 at 11:59pm. Winners get their bonus on 1 Jan. }
 *                     prizes:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           rank: { type: integer, example: 1 }
 *                           points: { type: integer, example: 1000 }
 *                     leaders:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           rank: { type: integer, example: 1 }
 *                           userId: { type: string }
 *                           name: { type: string, example: Chioma Eze }
 *                           referrals: { type: integer, example: 12 }
 *                           points: { type: integer, example: 1800 }
 *                           isMe: { type: boolean, example: false }
 *                     me:
 *                       type: object
 *                       nullable: true
 *                       properties:
 *                         rank: { type: integer, example: 7 }
 *                         referrals: { type: integer, example: 2 }
 *                         points: { type: integer, example: 300 }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get(
  "/referral/leaderboard",
  [query("month").optional().matches(/^\d{4}-\d{2}$/)],
  validate.validateRequest,
  C.leaderboard,
);

export { router as moneyRouter };
