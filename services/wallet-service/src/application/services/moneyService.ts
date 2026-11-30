import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";
import { BadRequestError, RedisEventBus } from "@fixserv-colauncha/shared";
import {
  WalletModel,
  WalletTransactionModel,
  walletTx,
} from "../../infrastructure/persistence/models/walletModel";
import {
  MoneyTransferModel,
  PayoutAccountModel,
} from "../../infrastructure/persistence/models/payoutModels";
import {
  FixpointsBalanceModel,
  ReferralCodeModel,
} from "../../infrastructure/persistence/models/referralModel";
import { UserManagementClient, UserSummary } from "../../infrastructure/reuseableWrapper/userManagementClient";
import { OrderClient } from "../../infrastructure/reuseableWrapper/orderManagementClient";
import { PayoutService } from "./payoutService";
import {
  TRANSFER,
  artisanShare,
  fixpointsWorth,
  roundMoney,
  startOfLagosDay,
} from "../../domain/value-objects/walletRules";

const eventBus = RedisEventBus.instance(process.env.REDIS_URL);

const BALANCE_FIELD = { EARNINGS: "earningsBalance", WALLET: "balance" } as const;

function initials(name: string): string {
  return String(name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}
function maskEmail(email?: string) {
  if (!email) return undefined;
  const [user, domain] = email.split("@");
  return `${user.slice(0, 2)}•••@${domain}`;
}
function maskPhone(phone?: string) {
  return phone ? `•••• ${String(phone).slice(-4)}` : undefined;
}
function publicUser(u: UserSummary) {
  return {
    id: u.id,
    name: u.fullName,
    initials: initials(u.fullName),
    profilePicture: u.profilePicture ?? null,
    isArtisan: u.role === "ARTISAN" || u.role === "BOTH" || !!u.businessName,
    hint: maskPhone(u.phoneNumber) ?? maskEmail(u.email), // so the sender can tell people apart
  };
}

export class MoneyService {
  // =====================================================================
  // "Earnings" screen (and the client-side wallet card)
  // GET /api/wallet/me
  // =====================================================================
  static async getSummary(userId: string) {
    const [wallet, safePay, fixpoints, defaultAccount, withdrawalsLeft] = await Promise.all([
      WalletModel.findOne(
        { userId },
        { balance: 1, earningsBalance: 1, lockedBalance: 1, pendingWithdrawal: 1, totalEarned: 1, status: 1, payoutSettings: 1 },
      ).lean<any>(),
      this.safePayTotals(userId),
      FixpointsBalanceModel.findOne({ userId }, { points: 1 }).lean(),
      PayoutAccountModel.findOne({ userId, isDefault: true }).lean(),
      PayoutService.withdrawalsLeftToday(userId),
    ]);
    if (!wallet) throw new BadRequestError("Wallet not found");

    const points = fixpoints?.points ?? 0;
    return {
      // "Earnings balance · Ready to use"
      earnings: {
        balance: wallet.earningsBalance ?? 0,
        totalEarned: wallet.totalEarned ?? 0,
        onTheWayToBank: wallet.pendingWithdrawal ?? 0,
      },
      // "+ ₦41,325 still in SafePay" (what you'll receive, after Fixserv's 5%)
      safePay: safePay,
      // "Fixserv wallet · For booking services yourself"
      wallet: {
        balance: wallet.balance ?? 0,
        // client side: money held in SafePay for jobs you booked
        lockedInBookings: wallet.lockedBalance ?? 0,
      },
      // "FixCoins ₦1,240 · Worth ₦1,240"
      fixpoints: { points, worth: fixpointsWorth(points) },
      withdraw: {
        freeLeftToday: withdrawalsLeft,
        fee: 0,
        defaultAccount: defaultAccount
          ? {
              id: defaultAccount.id,
              bankName: defaultAccount.bankName,
              accountLast4: defaultAccount.accountNumber.slice(-4),
              accountName: defaultAccount.accountName,
            }
          : null,
        autoWithdraw: wallet.payoutSettings?.autoWithdraw !== false,
      },
      status: wallet.status,
    };
  }

  // Money clients have paid for this artisan's jobs, not yet released
  static async safePayTotals(artisanId: string) {
    const rows = await WalletTransactionModel.find(
      { artisanId, status: "LOCKED" },
      { amount: 1 },
    ).lean();
    const gross = roundMoney(rows.reduce((s, r) => s + r.amount, 0));
    return { total: artisanShare(gross).net, gross, jobs: rows.length };
  }

  // "In SafePay" list
  static async getSafePay(artisanId: string) {
    const rows = await WalletTransactionModel.find({ artisanId, status: "LOCKED" })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const orders = rows.length ? await OrderClient.getBulkOrderDetails(rows.map((r) => r.orderId)) : {};
    const items = rows.map((r) => {
      const { fee, net } = artisanShare(r.amount);
      const order: any = (orders as any)[r.orderId];
      return {
        orderId: r.orderId,
        title: r.title ?? order?.item ?? "Service",
        amount: net, // what you'll receive
        jobPrice: r.amount,
        fixservFee: fee,
        orderStatus: order?.status ?? null,
        heldSince: r.createdAt,
        note: "Released when the client confirms, or 24 hours after you mark the job done",
      };
    });
    return { total: roundMoney(items.reduce((s, i) => s + i.amount, 0)), items };
  }

  // =====================================================================
  // History  (GET /api/wallet/me/transactions?account=EARNINGS|WALLET)
  // =====================================================================
  static async getTransactions(userId: string, opts: { account?: string; page?: number; limit?: number }) {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
    const match: any = {};
    if (opts.account === "EARNINGS") match["transactions.account"] = "EARNINGS";
    if (opts.account === "WALLET") match["transactions.account"] = { $ne: "EARNINGS" }; // old rows = wallet

    const [result] = await WalletModel.aggregate([
      { $match: { userId } },
      { $unwind: "$transactions" },
      ...(Object.keys(match).length ? [{ $match: match }] : []),
      { $sort: { "transactions.createdAt": -1 } },
      {
        $facet: {
          rows: [{ $skip: (page - 1) * limit }, { $limit: limit }],
          total: [{ $count: "n" }],
        },
      },
    ]);
    const total = result?.total?.[0]?.n ?? 0;
    return {
      transactions: (result?.rows ?? []).map((r: any) => ({
        ...r.transactions,
        account: r.transactions.account ?? "WALLET",
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  // =====================================================================
  // "Send Money → To my Fixserv wallet": Earnings → Fixserv wallet.
  // Free and instant (one document, one atomic update).
  // =====================================================================
  static async moveEarningsToWallet(userId: string, rawAmount: number) {
    const amount = roundMoney(Number(rawAmount));
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestError("Enter an amount");
    const reference = `E2W_${uuidv4()}`;

    const wallet = await WalletModel.findOneAndUpdate(
      { userId, status: "ACTIVE", earningsBalance: { $gte: amount } },
      {
        $inc: { earningsBalance: -amount, balance: amount },
        $push: {
          transactions: {
            $each: [
              walletTx({
                type: "DEBIT",
                purpose: "EARNINGS_TO_WALLET",
                account: "EARNINGS",
                amount,
                reference,
                description: "Moved to your Fixserv wallet",
              }),
              walletTx({
                type: "CREDIT",
                purpose: "EARNINGS_TO_WALLET",
                account: "WALLET",
                amount,
                reference,
                description: "From your earnings",
              }),
            ],
          },
        },
        $set: { updatedAt: new Date() },
      },
      { new: true },
    );
    if (!wallet) {
      const current = await WalletModel.findOne({ userId }, { earningsBalance: 1 }).lean<any>();
      if (!current) throw new BadRequestError("Wallet not found");
      throw new BadRequestError(
        `Not enough earnings. Available: ₦${(current.earningsBalance ?? 0).toLocaleString()}`,
      );
    }
    return {
      message: `₦${amount.toLocaleString()} moved to your Fixserv wallet`,
      reference,
      earningsBalance: wallet.earningsBalance,
      walletBalance: wallet.balance,
    };
  }

  // =====================================================================
  // "Send to a person"
  // =====================================================================

  // Search box: "Name, phone, email, or @FixservID" (Fixserv ID = referral code)
  static async searchRecipients(senderId: string, rawQuery: string) {
    const q = String(rawQuery ?? "").trim();
    if (q.length < 2) return { results: [] };

    let users: UserSummary[] = [];
    const asCode = q.replace(/^@/, "").toUpperCase();
    if (q.startsWith("@") || /^FX-|^FSV[CA]/.test(asCode)) {
      const code = await ReferralCodeModel.findOne({ code: asCode, isActive: true }).lean();
      if (code) {
        const user = await UserManagementClient.getUser(code.userId);
        if (user) users = [user];
      }
    } else {
      users = await UserManagementClient.searchUsers(q, 10);
    }
    return {
      results: users.filter((u) => u.id !== senderId).map(publicUser),
    };
  }

  // "Recent" row
  static async recentRecipients(senderId: string, limit = 8) {
    const recent = await MoneyTransferModel.aggregate([
      { $match: { senderId } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: "$recipientId", last: { $first: "$createdAt" } } },
      { $sort: { last: -1 } },
      { $limit: limit },
    ]);
    if (!recent.length) return { recent: [] };
    const users = await UserManagementClient.getBulkUserDetails(recent.map((r: any) => r._id));
    return {
      recent: recent
        .filter((r: any) => (users as any)[r._id])
        .map((r: any) => publicUser({ id: r._id, ...(users as any)[r._id] })),
    };
  }

  // Instant and final. Lands in the recipient's Fixserv wallet.
  // clientReference: a UUID the app generates per "Send" tap — retrying the
  // same request never sends twice.
  static async sendToPerson(
    senderId: string,
    input: {
      recipientId: string;
      amount: number;
      from: "EARNINGS" | "WALLET";
      note?: string;
      clientReference?: string;
    },
  ) {
    const amount = roundMoney(Number(input.amount));
    const from = input.from === "WALLET" ? "WALLET" : input.from === "EARNINGS" ? "EARNINGS" : null;
    if (!from) throw new BadRequestError('from must be "EARNINGS" or "WALLET"');
    if (!input.recipientId) throw new BadRequestError("Choose who to send to");
    if (input.recipientId === senderId) {
      throw new BadRequestError("To move money to yourself use \"To my Fixserv wallet\"");
    }
    if (!Number.isFinite(amount) || amount < TRANSFER.MIN_AMOUNT) {
      throw new BadRequestError(`Minimum transfer is ₦${TRANSFER.MIN_AMOUNT}`);
    }
    if (amount > TRANSFER.MAX_AMOUNT) {
      throw new BadRequestError(`Maximum per transfer is ₦${TRANSFER.MAX_AMOUNT.toLocaleString()}`);
    }
    const note = input.note ? String(input.note).trim().slice(0, 100) : undefined;
    const clientReference = String(input.clientReference ?? uuidv4()).slice(0, 64);

    // Retry of a transfer that already went through → same answer
    const already = await MoneyTransferModel.findOne({ senderId, clientReference }).lean();
    if (already) return this.transferReceipt(already, null);

    const [recipient, sender] = await Promise.all([
      UserManagementClient.getUser(input.recipientId),
      UserManagementClient.getUser(senderId),
    ]);
    if (!recipient) throw new BadRequestError("You can only send to people with a Fixserv account");

    // Daily limit
    const [today] = await MoneyTransferModel.aggregate([
      { $match: { senderId, createdAt: { $gte: startOfLagosDay() } } },
      { $group: { _id: null, sum: { $sum: "$amount" } } },
    ]);
    if ((today?.sum ?? 0) + amount > TRANSFER.DAILY_LIMIT) {
      throw new BadRequestError(
        `Daily send limit is ₦${TRANSFER.DAILY_LIMIT.toLocaleString()}. You have ₦${(TRANSFER.DAILY_LIMIT - (today?.sum ?? 0)).toLocaleString()} left today.`,
      );
    }

    const reference = `P2P_${uuidv4()}`;
    const field = BALANCE_FIELD[from];
    const session = await mongoose.startSession();
    let senderAfter: any = null;
    let transfer: any = null;

    try {
      await session.withTransaction(async () => {
        // 1) Debit sender only if they have enough (atomic)
        senderAfter = await WalletModel.findOneAndUpdate(
          { userId: senderId, status: "ACTIVE", [field]: { $gte: amount } },
          {
            $inc: { [field]: -amount },
            $push: {
              transactions: walletTx({
                type: "DEBIT",
                purpose: "TRANSFER_SENT",
                account: from,
                amount,
                reference,
                description: `Sent to ${recipient.fullName}`,
                metadata: { counterpartyId: recipient.id, counterpartyName: recipient.fullName, note },
              }),
            },
            $set: { updatedAt: new Date() },
          },
          { new: true, session },
        );
        if (!senderAfter) {
          const current = await WalletModel.findOne({ userId: senderId }, { [field]: 1, status: 1 })
            .session(session)
            .lean<any>();
          if (!current) throw new BadRequestError("Wallet not found");
          if (current.status && current.status !== "ACTIVE") throw new BadRequestError("Your wallet is not active");
          throw new BadRequestError(
            `Not enough in your ${from === "EARNINGS" ? "earnings" : "Fixserv wallet"}. Available: ₦${(current[field] ?? 0).toLocaleString()}`,
          );
        }

        // 2) Credit recipient's Fixserv wallet
        await WalletModel.updateOne(
          { userId: recipient.id },
          {
            $inc: { balance: amount },
            $push: {
              transactions: walletTx({
                type: "CREDIT",
                purpose: "TRANSFER_RECEIVED",
                account: "WALLET",
                amount,
                reference,
                description: `From ${sender?.fullName ?? "a Fixserv user"}`,
                metadata: { counterpartyId: senderId, counterpartyName: sender?.fullName, note },
              }),
            },
            $set: { updatedAt: new Date() },
            $setOnInsert: {
              role: recipient.role === "ARTISAN" ? "ARTISAN" : "CLIENT",
              lockedBalance: 0,
              earningsBalance: 0,
              pendingWithdrawal: 0,
              status: "ACTIVE",
              createdAt: new Date(),
            },
          },
          { upsert: true, session },
        );

        // 3) Receipt (unique senderId+clientReference = no double send)
        [transfer] = await MoneyTransferModel.create(
          [{ senderId, recipientId: recipient.id, amount, from, note, clientReference, reference }],
          { session },
        );
      });
    } catch (error: any) {
      if (error?.code === 11000) {
        // Two identical taps raced; the other one won
        const won = await MoneyTransferModel.findOne({ senderId, clientReference }).lean();
        if (won) return this.transferReceipt(won, null);
      }
      throw error;
    } finally {
      await session.endSession();
    }

    try {
      await eventBus.publish("wallet_events", {
        eventName: "WalletTransferReceived",
        payload: {
          userId: recipient.id,
          senderId,
          senderName: sender?.fullName ?? "A Fixserv user",
          amount,
          reference,
          note,
        },
      } as any);
    } catch (error: any) {
      console.error("Failed to publish WalletTransferReceived:", error.message);
    }

    return this.transferReceipt(transfer, senderAfter, recipient);
  }

  private static async transferReceipt(t: any, senderAfter: any, recipient?: UserSummary | null) {
    const to = recipient ?? (await UserManagementClient.getUser(t.recipientId));
    const field = BALANCE_FIELD[t.from as "EARNINGS" | "WALLET"];
    return {
      message: `Transfer of ₦${t.amount.toLocaleString()} has been made to ${to?.fullName ?? "the recipient"}`,
      reference: t.reference,
      amount: t.amount,
      from: t.from,
      to: to ? publicUser(to) : { id: t.recipientId },
      balanceAfter: senderAfter ? senderAfter[field] : undefined,
      createdAt: t.createdAt,
    };
  }
}
