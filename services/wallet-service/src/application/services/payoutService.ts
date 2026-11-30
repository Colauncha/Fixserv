import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";
import {
  BadRequestError,
  RedisEventBus,
  publishActivity,
  ACTIVITY_ACTIONS,
} from "@fixserv-colauncha/shared";
import { PaystackService } from "../../infrastructure/payments/paystackService";
import {
  WalletModel,
  WithdrawalRequestModel,
  walletTx,
} from "../../infrastructure/persistence/models/walletModel";
import { PayoutAccountModel } from "../../infrastructure/persistence/models/payoutModels";
import { UserManagementClient } from "../../infrastructure/reuseableWrapper/userManagementClient";
import { WalletWithdrawalEvent } from "../../events/walletEvent";
import {
  AUTO_PAYOUT,
  WITHDRAWAL,
  lagosNow,
  roundMoney,
  startOfLagosDay,
} from "../../domain/value-objects/walletRules";

const eventBus = RedisEventBus.instance(process.env.REDIS_URL);

// ---------- bank list (cached; used for bank names) ----------
let bankCache: { at: number; banks: { name: string; code: string }[] } | null = null;
async function getBanks() {
  if (!bankCache || Date.now() - bankCache.at > 24 * 60 * 60 * 1000) {
    const banks = await PaystackService.getBanks();
    bankCache = {
      at: Date.now(),
      banks: banks.filter((b) => b.active !== false).map((b) => ({ name: b.name, code: b.code })),
    };
  }
  return bankCache.banks;
}
async function bankNameOf(bankCode: string): Promise<string> {
  const bank = (await getBanks()).find((b) => b.code === bankCode);
  if (!bank) throw new BadRequestError("Unknown bank. Pick one from GET /api/wallet/withdrawal/banks");
  return bank.name;
}

// ---------- "Matches the name on your ID" ----------
function nameTokens(name: string): string[] {
  return String(name ?? "")
    .toUpperCase()
    .replace(/[^A-Z\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}
// Bank names come in any order and often include a middle name
// ("JOHNSON EMEKA CHUKWUDI" vs "Emeka Johnson"). Match when at least two
// of the user's names (or their only name) appear in the account name.
export function accountNameMatches(accountName: string, fullName: string): boolean {
  const account = new Set(nameTokens(accountName));
  const mine = [...new Set(nameTokens(fullName))];
  if (mine.length === 0) return false;
  const hits = mine.filter((t) => account.has(t)).length;
  return hits >= Math.min(2, mine.length);
}

function maskAccount(a: any) {
  return {
    id: a.id,
    bankName: a.bankName,
    bankCode: a.bankCode,
    accountLast4: a.accountNumber.slice(-4),
    accountName: a.accountName,
    isDefault: a.isDefault,
    createdAt: a.createdAt,
  };
}

// Paystack reference: lowercase a-z0-9-_ , 16-50 chars
function newWithdrawalReference(): string {
  return `wd_${uuidv4().replace(/-/g, "")}`;
}

export class PayoutService {
  static getBanks = getBanks;

  // ================= payout accounts =================

  // Step 1 of "Add Payout Bank account": shows ACCOUNT NAME + whether it matches
  static async resolveAccount(userId: string, bankCode: string, accountNumber: string) {
    const [bankName, resolved, user] = await Promise.all([
      bankNameOf(bankCode),
      PaystackService.resolveAccountNumber(accountNumber, bankCode).catch(() => {
        throw new BadRequestError("We couldn't find this account. Check the number and bank.");
      }),
      UserManagementClient.getUser(userId),
    ]);
    const matchesName = user ? accountNameMatches(resolved.account_name, user.fullName) : false;
    return {
      bankName,
      bankCode,
      accountNumber,
      accountName: resolved.account_name,
      matchesName,
      message: matchesName
        ? "Matches the name on your ID"
        : `This account is not in your name (${user?.fullName ?? "unknown"}). Payout accounts must be in your own name.`,
    };
  }

  static async addAccount(userId: string, input: { bankCode: string; accountNumber: string; makeDefault?: boolean }) {
    const count = await PayoutAccountModel.countDocuments({ userId });
    if (count >= WITHDRAWAL.MAX_PAYOUT_ACCOUNTS) {
      throw new BadRequestError(
        `You can have at most ${WITHDRAWAL.MAX_PAYOUT_ACCOUNTS} payout accounts. Remove one first.`,
      );
    }
    const exists = await PayoutAccountModel.findOne({
      userId,
      bankCode: input.bankCode,
      accountNumber: input.accountNumber,
    });
    if (exists) throw new BadRequestError("You've already added this account");

    const resolved = await this.resolveAccount(userId, input.bankCode, input.accountNumber);
    if (!resolved.matchesName) throw new BadRequestError(resolved.message);

    const recipient = await PaystackService.createTransferRecipient(
      input.accountNumber,
      input.bankCode,
      resolved.accountName,
    );

    const makeDefault = count === 0 || input.makeDefault === true;
    const account = await PayoutAccountModel.create({
      userId,
      bankCode: input.bankCode,
      bankName: resolved.bankName,
      accountNumber: input.accountNumber,
      accountName: resolved.accountName,
      recipientCode: recipient.recipient_code,
      isDefault: false,
    });
    if (makeDefault) await this.setDefault(userId, account.id);

    return {
      message: `${resolved.bankName} ••••${input.accountNumber.slice(-4)} has been added as one of your payout banks`,
      account: maskAccount({ ...account.toObject(), isDefault: makeDefault }),
    };
  }

  static async listAccounts(userId: string) {
    const [accounts, wallet] = await Promise.all([
      PayoutAccountModel.find({ userId }).sort({ isDefault: -1, createdAt: 1 }).lean(),
      WalletModel.findOne({ userId }, { payoutSettings: 1 }).lean<any>(),
    ]);
    return {
      accounts: accounts.map(maskAccount),
      autoWithdraw: wallet?.payoutSettings?.autoWithdraw !== false,
      autoWithdrawDay: "Friday",
      maxAccounts: WITHDRAWAL.MAX_PAYOUT_ACCOUNTS,
    };
  }

  static async setDefault(userId: string, accountId: string) {
    const target = await PayoutAccountModel.findOneAndUpdate(
      { userId, id: accountId },
      { $set: { isDefault: true } },
      { new: true },
    );
    if (!target) throw new BadRequestError("Payout account not found");
    await PayoutAccountModel.updateMany({ userId, id: { $ne: accountId } }, { $set: { isDefault: false } });
    return maskAccount(target);
  }

  static async removeAccount(userId: string, accountId: string) {
    const account = await PayoutAccountModel.findOne({ userId, id: accountId });
    if (!account) throw new BadRequestError("Payout account not found");
    const others = await PayoutAccountModel.countDocuments({ userId, id: { $ne: accountId } });
    if (account.isDefault && others > 0) {
      throw new BadRequestError("You can't remove your default account. Change the default first.");
    }
    await PayoutAccountModel.deleteOne({ userId, id: accountId });
    return { message: `${account.bankName} ••••${account.accountNumber.slice(-4)} removed` };
  }

  static async getSettings(userId: string) {
    const wallet = await WalletModel.findOne({ userId }, { payoutSettings: 1 }).lean<any>();
    return { autoWithdraw: wallet?.payoutSettings?.autoWithdraw !== false, day: "Friday", time: "10:00" };
  }

  static async updateSettings(userId: string, autoWithdraw: boolean) {
    const wallet = await WalletModel.findOneAndUpdate(
      { userId },
      { $set: { "payoutSettings.autoWithdraw": autoWithdraw } },
      { new: true },
    );
    if (!wallet) throw new BadRequestError("Wallet not found");
    return this.getSettings(userId);
  }

  // ================= withdraw to bank =================

  static async withdrawalsLeftToday(userId: string): Promise<number> {
    const used = await WithdrawalRequestModel.countDocuments({
      userId,
      auto: { $ne: true },
      status: { $in: ["PENDING", "PROCESSING", "COMPLETED"] },
      createdAt: { $gte: startOfLagosDay() },
    });
    return Math.max(0, WITHDRAWAL.FREE_PER_DAY - used);
  }

  // Earnings → bank. Free; "usually within 5 minutes".
  static async withdraw(
    userId: string,
    input: { amount: number; payoutAccountId?: string; auto?: boolean },
  ) {
    const amount = roundMoney(Number(input.amount));
    if (!Number.isFinite(amount) || amount < WITHDRAWAL.MIN_AMOUNT) {
      throw new BadRequestError(`Minimum withdrawal is ₦${WITHDRAWAL.MIN_AMOUNT}`);
    }

    const account = input.payoutAccountId
      ? await PayoutAccountModel.findOne({ userId, id: input.payoutAccountId })
      : await PayoutAccountModel.findOne({ userId, isDefault: true });
    if (!account) {
      throw new BadRequestError(
        input.payoutAccountId ? "Payout account not found" : "Add a payout bank account first",
      );
    }

    if (!input.auto && (await this.withdrawalsLeftToday(userId)) <= 0) {
      throw new BadRequestError(
        `You can make ${WITHDRAWAL.FREE_PER_DAY} withdrawals a day. Try again tomorrow.`,
      );
    }

    const reference = newWithdrawalReference();
    const description = `Withdrawal to ${account.bankName} ••••${account.accountNumber.slice(-4)}`;

    // 1) Move Earnings → pending, atomically (no overdraw, no race)
    const wallet = await WalletModel.findOneAndUpdate(
      { userId, status: "ACTIVE", earningsBalance: { $gte: amount } },
      {
        $inc: { earningsBalance: -amount, pendingWithdrawal: amount },
        $push: {
          transactions: walletTx({
            type: "DEBIT",
            purpose: "WITHDRAWAL_PENDING",
            account: "EARNINGS",
            amount,
            reference,
            description,
            status: "PENDING",
            metadata: {
              accountNumber: account.accountNumber.slice(-4),
              accountName: account.accountName,
              bankName: account.bankName,
            },
          }),
        },
        $set: { updatedAt: new Date() },
      },
      { new: true },
    );
    if (!wallet) {
      const current = await WalletModel.findOne({ userId }, { earningsBalance: 1, status: 1 }).lean<any>();
      if (!current) throw new BadRequestError("Wallet not found");
      if (current.status !== "ACTIVE") throw new BadRequestError("Your wallet is not active");
      throw new BadRequestError(
        `Not enough earnings. Available: ₦${(current.earningsBalance ?? 0).toLocaleString()}`,
      );
    }

    // 2) Record the request
    try {
      await WithdrawalRequestModel.create({
        userId,
        amount,
        recipientCode: account.recipientCode,
        accountNumber: account.accountNumber,
        bankCode: account.bankCode,
        bankName: account.bankName,
        accountName: account.accountName,
        reference,
        status: "PROCESSING",
        reason: input.auto ? "Fixserv weekly payout" : "Fixserv earnings withdrawal",
        source: "EARNINGS",
        payoutAccountId: account.id,
        auto: !!input.auto,
      });
    } catch (error) {
      // Put the money back if we couldn't even record it
      await WalletModel.updateOne(
        { userId },
        {
          $inc: { earningsBalance: amount, pendingWithdrawal: -amount },
          $pull: { transactions: { reference } },
        },
      );
      throw error;
    }

    // 3) Send via Paystack (outside any DB transaction)
    try {
      const transfer = await PaystackService.initializeTransfer(
        Math.round(amount * 100),
        account.recipientCode,
        input.auto ? "Fixserv weekly payout" : "Fixserv earnings withdrawal",
        reference,
      );
      await WithdrawalRequestModel.updateOne({ reference }, { $set: { transferCode: transfer.transfer_code } });

      await publishActivity({
        action: ACTIVITY_ACTIONS.WALLET_WITHDRAWAL,
        actorId: userId,
        actorRole: "ARTISAN",
        service: "wallet-service",
        metadata: { amount, reference, auto: !!input.auto },
      }).catch(() => undefined);

      return {
        message: "Withdrawal on its way. It usually arrives within 5 minutes.",
        reference,
        amount,
        fee: 0,
        to: maskAccount(account),
        status: "PROCESSING",
        leftInEarnings: wallet.earningsBalance,
      };
    } catch (transferError: any) {
      await this.handleWithdrawalFailure(reference, transferError.message || "Transfer failed");
      throw new BadRequestError(
        `Withdrawal failed: ${transferError.message}. The money is back in your earnings.`,
      );
    }
  }

  static async listWithdrawals(userId: string, page = 1, limit = 20) {
    const [items, total] = await Promise.all([
      WithdrawalRequestModel.find({ userId })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      WithdrawalRequestModel.countDocuments({ userId }),
    ]);
    return {
      withdrawals: items.map((w: any) => ({
        id: w.id,
        reference: w.reference,
        amount: w.amount,
        status: w.status,
        bankName: w.bankName,
        accountLast4: w.accountNumber?.slice(-4),
        accountName: w.accountName,
        auto: !!w.auto,
        failureReason: w.failureReason,
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  // ================= Paystack webhook outcomes =================

  private static findRequest(ref: string, session?: mongoose.ClientSession) {
    return WithdrawalRequestModel.findOne({
      $or: [{ reference: ref }, { transferCode: ref }],
    }).session(session ?? null);
  }

  // transfer.success
  static async handleWithdrawalSuccess(ref: string, transferCode?: string): Promise<void> {
    const session = await mongoose.startSession();
    let done: any = null;
    try {
      await session.withTransaction(async () => {
        done = null;
        const request =
          (await this.findRequest(ref, session)) ?? (transferCode ? await this.findRequest(transferCode, session) : null);
        if (!request) {
          console.error(`Withdrawal not found for transfer ${ref}`);
          return;
        }
        // Only PENDING/PROCESSING → COMPLETED (webhooks repeat)
        const moved = await WithdrawalRequestModel.findOneAndUpdate(
          { _id: request._id, status: { $in: ["PENDING", "PROCESSING"] } },
          { $set: { status: "COMPLETED" } },
          { session, new: true },
        );
        if (!moved) return;

        const inc =
          request.source === "EARNINGS"
            ? { pendingWithdrawal: -request.amount, totalWithdrawn: request.amount }
            : { lockedBalance: -request.amount, totalWithdrawn: request.amount }; // old flow
        await WalletModel.updateOne(
          { userId: request.userId },
          {
            $inc: inc,
            $set: {
              "transactions.$[t].status": "SUCCESS",
              "transactions.$[t].purpose": "WITHDRAWAL_COMPLETED",
              "transactions.$[t].description": `Withdrawal to ${request.bankName ?? request.accountName} ••••${request.accountNumber.slice(-4)}`,
              updatedAt: new Date(),
            },
          },
          {
            session,
            arrayFilters: [{ "t.reference": request.reference, "t.purpose": "WITHDRAWAL_PENDING" }],
          },
        );
        done = request;
      });
    } finally {
      await session.endSession();
    }

    if (done) {
      console.log(`✅ Withdrawal ${done.reference} completed: ₦${done.amount}`);
      await this.publishOutcome(done, "SUCCESS");
    }
  }

  // transfer.failed / transfer.reversed / Paystack refused the transfer
  static async handleWithdrawalFailure(ref: string, reason: string, opts: { reversed?: boolean } = {}): Promise<void> {
    const session = await mongoose.startSession();
    let done: any = null;
    try {
      await session.withTransaction(async () => {
        done = null;
        const request = await this.findRequest(ref, session);
        if (!request) {
          console.error(`Withdrawal not found for transfer ${ref}`);
          return;
        }
        const earnings = request.source === "EARNINGS";
        const amount = request.amount;

        // A transfer can be reversed AFTER it was reported successful
        const wasCompleted = request.status === "COMPLETED";
        if (wasCompleted && !opts.reversed) return;

        const moved = await WithdrawalRequestModel.findOneAndUpdate(
          {
            _id: request._id,
            status: wasCompleted ? "COMPLETED" : { $in: ["PENDING", "PROCESSING"] },
          },
          { $set: { status: wasCompleted ? "REVERSED" : "FAILED", failureReason: reason } },
          { session, new: true },
        );
        if (!moved) return; // already handled

        let inc: Record<string, number>;
        if (wasCompleted) {
          inc = earnings
            ? { earningsBalance: amount, totalWithdrawn: -amount }
            : { balance: amount, totalWithdrawn: -amount };
        } else {
          inc = earnings
            ? { earningsBalance: amount, pendingWithdrawal: -amount }
            : { balance: amount, lockedBalance: -amount }; // old flow
        }

        // (two updates: Mongo won't $set transactions.$[t] and $push transactions at once)
        await WalletModel.updateOne(
          { userId: request.userId },
          {
            $set: {
              "transactions.$[t].status": "FAILED",
              "transactions.$[t].purpose": "WITHDRAWAL_FAILED",
            },
          },
          {
            session,
            arrayFilters: [{ "t.reference": request.reference, "t.purpose": "WITHDRAWAL_PENDING" }],
          },
        );
        await WalletModel.updateOne(
          { userId: request.userId },
          {
            $inc: inc,
            $set: { updatedAt: new Date() },
            $push: {
              transactions: walletTx({
                type: "CREDIT",
                purpose: wasCompleted ? "WITHDRAWAL_REVERSED" : "WITHDRAWAL_REFUND",
                account: earnings ? "EARNINGS" : "WALLET",
                amount,
                reference: request.reference,
                description: `Withdrawal returned — ${reason}`,
              }),
            },
          },
          { session },
        );
        done = request;
      });
    } finally {
      await session.endSession();
    }

    if (done) {
      console.log(`↩️ Withdrawal ${done.reference} returned (${reason})`);
      await this.publishOutcome(done, "FAILED");
    }
  }

  private static async publishOutcome(request: any, status: "SUCCESS" | "FAILED") {
    try {
      await eventBus.publish(
        "wallet_events",
        new WalletWithdrawalEvent({
          userId: request.userId,
          amount: request.amount,
          accountNumber: request.accountNumber,
          reference: request.reference,
          status,
        }),
      );
    } catch (error: any) {
      console.error("Failed to publish WalletWithdrawal:", error.message);
    }
  }

  // ================= Friday auto-withdraw =================
  // Called every few minutes; does its work once per Friday after 10:00 Lagos.
  // Safe with several replicas: each wallet is claimed with lastAutoPayoutKey.
  static async runAutoPayouts(now = new Date()): Promise<void> {
    const lagos = lagosNow(now);
    if (lagos.weekday !== AUTO_PAYOUT.WEEKDAY || lagos.hour < AUTO_PAYOUT.HOUR) return;
    const key = lagos.dateKey;

    const candidates = await WalletModel.find(
      {
        status: "ACTIVE",
        earningsBalance: { $gte: AUTO_PAYOUT.MIN_AMOUNT },
        "payoutSettings.autoWithdraw": { $ne: false },
        "payoutSettings.lastAutoPayoutKey": { $ne: key },
      },
      { userId: 1 },
    )
      .limit(200)
      .lean<any[]>();

    for (const { userId } of candidates) {
      const claimed = await WalletModel.findOneAndUpdate(
        { userId, "payoutSettings.lastAutoPayoutKey": { $ne: key } },
        { $set: { "payoutSettings.lastAutoPayoutKey": key } },
        { new: true },
      );
      if (!claimed) continue; // another replica took it

      const account = await PayoutAccountModel.findOne({ userId, isDefault: true });
      if (!account) continue;

      const amount = Math.floor(claimed.earningsBalance ?? 0); // whole naira
      if (amount < AUTO_PAYOUT.MIN_AMOUNT) continue;
      try {
        await this.withdraw(userId, { amount, payoutAccountId: account.id, auto: true });
        console.log(`💸 Friday payout ₦${amount} → ${userId}`);
      } catch (error: any) {
        console.error(`Friday payout failed for ${userId}:`, error.message);
      }
    }
  }
}
