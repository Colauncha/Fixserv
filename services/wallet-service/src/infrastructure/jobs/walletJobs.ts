import {
  WalletModel,
  WalletTransactionModel,
  walletTx,
} from "../persistence/models/walletModel";
import { OrderClient } from "../reuseableWrapper/orderManagementClient";
import { PayoutService } from "../../application/services/payoutService";
import { FixpointsService } from "../../application/services/fixpointsService";
import { roundMoney } from "../../domain/value-objects/walletRules";

// =====================================================================
// One-time data fixes (safe to run on every start — each is idempotent)
// =====================================================================
export async function runWalletMigrations(): Promise<void> {
  await splitEarningsFromWallet();
  await backfillSafePayArtisans();
}

// Before Earnings existed, released job money went into `balance`.
// For each wallet without earningsBalance: move the job money that was never
// withdrawn (job credits − withdrawals, capped by the current balance) into
// Earnings. Top-ups / refunds stay in the Fixserv wallet.
async function splitEarningsFromWallet() {
  const cursor = WalletModel.find(
    { earningsBalance: { $exists: false } },
    { userId: 1, balance: 1, transactions: 1 },
  )
    .lean<any>()
    .cursor();

  let moved = 0;
  let touched = 0;
  for await (const w of cursor) {
    const txs: any[] = w.transactions ?? [];
    const earned = txs
      .filter((t) => t.type === "CREDIT" && t.purpose === "PAYMENT_RECEIVED")
      .reduce((s, t) => s + (t.amount ?? 0), 0);
    const withdrawn = txs
      .filter(
        (t) =>
          t.type === "DEBIT" &&
          ["WITHDRAWAL_PENDING", "WITHDRAWAL_COMPLETED"].includes(t.purpose) &&
          t.status !== "FAILED",
      )
      .reduce((s, t) => s + (t.amount ?? 0), 0);
    const amount = roundMoney(Math.max(0, Math.min(w.balance ?? 0, earned - withdrawn)));

    const update: any = {
      $set: {
        earningsBalance: amount,
        totalEarned: roundMoney(earned),
        pendingWithdrawal: 0,
      },
    };
    if (amount > 0) {
      update.$inc = { balance: -amount };
      update.$push = {
        transactions: {
          $each: [
            walletTx({
              type: "DEBIT",
              purpose: "ADMIN_DEBIT",
              account: "WALLET",
              amount,
              reference: "MIGRATION_EARNINGS_SPLIT",
              description: "Job earnings moved to your Earnings balance",
            }),
            walletTx({
              type: "CREDIT",
              purpose: "ADMIN_CREDIT",
              account: "EARNINGS",
              amount,
              reference: "MIGRATION_EARNINGS_SPLIT",
              description: "Job earnings moved from your Fixserv wallet",
            }),
          ],
        },
      };
    }
    // Condition repeated so two replicas can't both apply it
    const res = await WalletModel.updateOne(
      { _id: w._id, earningsBalance: { $exists: false }, balance: { $gte: amount } },
      update,
    );
    if (res.modifiedCount) {
      touched++;
      moved += amount;
    }
  }
  if (touched) {
    console.log(`🔀 Earnings split: ${touched} wallet(s) updated, ₦${roundMoney(moved)} moved to Earnings`);
  }
}

// SafePay rows created before we stored artisanId/title
async function backfillSafePayArtisans() {
  const rows = await WalletTransactionModel.find(
    { status: "LOCKED", artisanId: { $exists: false } },
    { orderId: 1 },
  )
    .limit(500)
    .lean();
  if (!rows.length) return;

  const orders = await OrderClient.getBulkOrderDetails(rows.map((r) => r.orderId));
  let fixed = 0;
  for (const r of rows) {
    const order: any = (orders as any)[r.orderId];
    if (!order?.artisanId) continue;
    await WalletTransactionModel.updateOne(
      { _id: (r as any)._id, artisanId: { $exists: false } },
      { $set: { artisanId: order.artisanId, title: order.item } },
    );
    fixed++;
  }
  if (fixed) console.log(`🔀 SafePay backfill: ${fixed} held payment(s) linked to their artisan`);
}

// =====================================================================
// Timers: Friday auto-withdraw + monthly leaderboard bonus.
// Every 10 minutes; each job decides itself whether there is work.
// =====================================================================
export function startWalletJobs(): NodeJS.Timeout {
  const tick = async () => {
    await PayoutService.runAutoPayouts().catch((e) =>
      console.error("Auto payouts failed:", e.message),
    );
    await FixpointsService.payLeaderboardBonuses().catch((e) =>
      console.error("Leaderboard payout failed:", e.message),
    );
  };
  setTimeout(tick, 60 * 1000).unref(); // shortly after start
  const timer = setInterval(tick, 10 * 60 * 1000);
  timer.unref();
  return timer;
}
