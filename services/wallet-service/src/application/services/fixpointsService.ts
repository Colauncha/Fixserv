import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";
import { BadRequestError, RedisEventBus } from "@fixserv-colauncha/shared";
import {
  FixpointsBalanceModel,
  LeaderboardPayoutModel,
  ReferralCodeModel,
  ReferralRewardModel,
} from "../../infrastructure/persistence/models/referralModel";
import { UserManagementClient } from "../../infrastructure/reuseableWrapper/userManagementClient";
import { ReferralService } from "./referralService";
import {
  FIXPOINTS,
  FIXPOINTS_REWARDS,
  LEADERBOARD_BONUS,
  fixpointsWorth,
  lagosMonthRange,
  monthKeyOf,
  previousMonthKey,
} from "../../domain/value-objects/walletRules";

const eventBus = RedisEventBus.instance(process.env.REDIS_URL);

// Points that count as "from tasks" (everything earned except referrals/leaderboard)
const TASK_REASONS = [
  "SIGNUP_BONUS",
  "VERIFICATION_BONUS",
  "PROFILE_COMPLETION_BONUS",
  "FIRST_BOOKING_BONUS",
  "FIRST_FEEDBACK_BONUS",
  "BONUS",
];

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

async function notify(payload: {
  userId: string;
  points: number;
  reason: string;
  title: string;
  message: string;
  totalPoints: number;
  metadata?: Record<string, any>;
}) {
  try {
    await eventBus.publish("fixpoints_events", {
      eventName: "FixpointsAwarded",
      payload: { ...payload, timestamp: new Date() },
    } as any);
  } catch (error: any) {
    console.error("Failed to emit fixpoints notification:", error.message);
  }
}

// =====================================================================
// "Fixpoints & Referrals" screen: My Fixpoints / Referred / Leader board
// =====================================================================
export class FixpointsService {
  // ---------- top cards + "My Fixpoints" tab ----------
  static async getOverview(userId: string, fullName?: string) {
    const [balance, code, referralStats] = await Promise.all([
      FixpointsBalanceModel.findOne({ userId }).lean(),
      ReferralService.ensureReferralCode(userId, "CLIENT", fullName),
      this.referralStats(userId),
    ]);
    const points = balance?.points ?? 0;
    const step = FIXPOINTS.REDEEM_STEP;
    const redeemablePoints = Math.floor(points / step) * step;

    const { start, end } = lagosMonthRange(monthKeyOf());
    const tasksThisMonth = (balance?.transactions ?? [])
      .filter(
        (t: any) =>
          t.type === "CREDIT" &&
          TASK_REASONS.includes(t.reason) &&
          new Date(t.createdAt) >= start &&
          new Date(t.createdAt) < end,
      )
      .reduce((sum: number, t: any) => sum + t.points, 0);

    return {
      referralCode: code.code,
      referralLink: `${process.env.FIXSERV_FRONTEND ?? "https://fixserv.co"}/sign-up?ref=${code.code}`,
      inviteReward: FIXPOINTS_REWARDS.REFERRAL_REWARD, // "earn 150 each"
      totalPoints: points,
      worth: fixpointsWorth(points), // ₦
      referralsCompleted: referralStats.successful,
      nextReward: redeemablePoints >= step
        ? { ready: true, label: "Ready now" }
        : { ready: false, label: `${step - points} pts to go`, pointsToGo: step - points },
      myFixpoints: {
        rate: `${step * 2} pts = ₦${fixpointsWorth(step * 2).toLocaleString()}`,
        canRedeem: redeemablePoints >= step,
        redeemablePoints,
        redeemableNaira: fixpointsWorth(redeemablePoints),
        // progress bar towards the next redeemable block
        progress: {
          current: points >= step ? step : points,
          target: step,
        },
      },
      tasksThisMonth: { points: tasksThisMonth },
    };
  }

  // ---------- "Referred" tab ----------
  static async referralStats(userId: string) {
    const [code, counts] = await Promise.all([
      ReferralCodeModel.findOne({ userId }, { invitesSent: 1, usageCount: 1 }).lean(),
      ReferralRewardModel.aggregate([
        { $match: { referrerId: userId, status: { $in: ["PENDING", "AWARDED"] } } },
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
            points: { $sum: "$pointsAwarded" },
          },
        },
      ]),
    ]);
    const awarded = counts.find((c: any) => c._id === "AWARDED");
    const pending = counts.find((c: any) => c._id === "PENDING");
    const signedUp = (awarded?.count ?? 0) + (pending?.count ?? 0);
    return {
      invited: Math.max(code?.invitesSent ?? 0, signedUp),
      signedUp,
      successful: awarded?.count ?? 0,
      pending: pending?.count ?? 0,
      pointsEarned: awarded?.points ?? 0,
    };
  }

  // status: ALL | SUCCESSFUL | PENDING
  static async listReferred(userId: string, status = "ALL", page = 1, limit = 20) {
    const filter: any = { referrerId: userId };
    if (status === "SUCCESSFUL") filter.status = "AWARDED";
    else if (status === "PENDING") filter.status = "PENDING";
    else filter.status = { $in: ["PENDING", "AWARDED"] };

    const [rows, total, stats] = await Promise.all([
      ReferralRewardModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ReferralRewardModel.countDocuments(filter),
      this.referralStats(userId),
    ]);
    const users = rows.length
      ? await UserManagementClient.getBulkUserDetails(rows.map((r) => r.referredUserId))
      : {};

    return {
      stats,
      tabs: { all: stats.signedUp, successful: stats.successful, pending: stats.pending },
      referred: rows.map((r: any) => ({
        userId: r.referredUserId,
        name: (users as any)[r.referredUserId]?.fullName ?? "Fixserv user",
        role: r.referredUserType ?? (users as any)[r.referredUserId]?.role,
        status: r.status === "AWARDED" ? "SUCCESSFUL" : "PENDING",
        points: r.status === "AWARDED" ? r.pointsAwarded : 0,
        note:
          r.status === "AWARDED"
            ? `+${r.pointsAwarded} pts`
            : "Waiting for their first completed job",
        signedUpAt: r.createdAt,
        completedAt: r.awardedAt ?? null,
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  // App calls this when the user taps "Invite friends" and shares
  static async recordInvite(userId: string) {
    const code = await ReferralService.ensureReferralCode(userId);
    await ReferralCodeModel.updateOne({ _id: (code as any)._id }, { $inc: { invitesSent: 1 } });
    return this.referralStats(userId);
  }

  // =====================================================================
  // A referral becomes "Successful" (referrer gets 150 pts) when the
  // referred friend finishes their first paid job — as client or artisan.
  // Called by WalletService.releaseFundsToArtisan for both sides.
  // Jobs between the referrer and the friend themselves don't count.
  // =====================================================================
  static async qualifyReferral(referredUserId: string, ctx: { orderId: string; counterpartyId: string }) {
    const pending = await ReferralRewardModel.findOne({ referredUserId, status: "PENDING" }).lean();
    if (!pending) return;
    if (pending.referrerId === ctx.counterpartyId) {
      console.log(`Referral ${pending.id}: job ${ctx.orderId} was with the referrer — not counted`);
      return;
    }

    const session = await mongoose.startSession();
    let referrerPoints: number | null = null;
    try {
      await session.withTransaction(async () => {
        referrerPoints = null;
        const reward = await ReferralRewardModel.findOneAndUpdate(
          { _id: (pending as any)._id, status: "PENDING" },
          {
            $set: {
              status: "AWARDED",
              awardedAt: new Date(),
              qualifiedOrderId: ctx.orderId,
              reason: "FIRST_COMPLETED_JOB",
            },
          },
          { new: true, session },
        );
        if (!reward) return; // already awarded

        const balance = await FixpointsBalanceModel.findOneAndUpdate(
          { userId: reward.referrerId },
          {
            $inc: { points: reward.pointsAwarded, totalEarned: reward.pointsAwarded },
            $push: {
              transactions: {
                id: uuidv4(),
                userId: reward.referrerId,
                type: "CREDIT",
                points: reward.pointsAwarded,
                reason: "REFERRAL_REWARD",
                createdAt: new Date(),
                metadata: {
                  referredUserId,
                  referredUserType: reward.referredUserType,
                  referralCode: reward.referralCode,
                  orderId: ctx.orderId,
                },
              },
            },
          },
          { new: true, session },
        );
        if (!balance) throw new Error(`Referrer ${reward.referrerId} has no fixpoints balance`);
        referrerPoints = balance.points;
      });
    } finally {
      await session.endSession();
    }

    if (referrerPoints !== null) {
      await notify({
        userId: pending.referrerId,
        points: pending.pointsAwarded,
        reason: "REFERRAL_REWARD",
        title: "Referral Bonus Earned! 🎁",
        message: `Your friend finished their first job on Fixserv. You've earned ${pending.pointsAwarded} Fixpoints.`,
        totalPoints: referrerPoints,
        metadata: { referredUserId },
      });
    }
  }

  // ---------- "Leader board" tab ----------
  // Ranked by successful referrals in the month (ties: points, then who got there first)
  static async leaderboard(month = monthKeyOf(), viewerId?: string, top = 20) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new BadRequestError("month must be YYYY-MM");
    const { start, end } = lagosMonthRange(month);

    const ranking = await ReferralRewardModel.aggregate([
      { $match: { status: "AWARDED", awardedAt: { $gte: start, $lt: end } } },
      {
        $group: {
          _id: "$referrerId",
          referrals: { $sum: 1 },
          points: { $sum: "$pointsAwarded" },
          lastAt: { $max: "$awardedAt" },
        },
      },
      { $sort: { referrals: -1, points: -1, lastAt: 1 } },
    ]);

    const leaders = ranking.slice(0, top);
    const users = leaders.length
      ? await UserManagementClient.getBulkUserDetails(leaders.map((r: any) => r._id))
      : {};
    const myIndex = viewerId ? ranking.findIndex((r: any) => r._id === viewerId) : -1;

    const [, m] = month.split("-").map(Number);
    const lastDay = new Date(end.getTime() - 1);
    return {
      month,
      // "October ends tonight at 11:59pm. Winners get their bonus on 1 Nov."
      endsAt: lastDay,
      bonusPaidOn: end,
      banner: `${MONTH_NAMES[m - 1]} ends ${end.toISOString().slice(0, 10)} at 11:59pm. Winners get their bonus on 1 ${MONTH_NAMES[m % 12].slice(0, 3)}.`,
      prizes: LEADERBOARD_BONUS.map((points, i) => ({ rank: i + 1, points })),
      leaders: leaders.map((r: any, i: number) => ({
        rank: i + 1,
        userId: r._id,
        name: (users as any)[r._id]?.fullName ?? "Fixserv user",
        referrals: r.referrals,
        points: r.points,
        isMe: r._id === viewerId,
      })),
      me:
        myIndex >= 0
          ? { rank: myIndex + 1, referrals: ranking[myIndex].referrals, points: ranking[myIndex].points }
          : null,
    };
  }

  // Pays last month's top 3 once (runs from the wallet jobs timer)
  static async payLeaderboardBonuses(now = new Date()) {
    const month = previousMonthKey(now);
    // First run ever: don't pay months from before the leaderboard existed
    if ((await LeaderboardPayoutModel.estimatedDocumentCount()) === 0) {
      await LeaderboardPayoutModel.create({ month, status: "DONE", winners: [] }).catch(() => undefined);
      return;
    }
    try {
      await LeaderboardPayoutModel.create({ month, status: "PROCESSING", winners: [] });
    } catch (error: any) {
      if (error?.code === 11000) return; // already paid / being paid
      throw error;
    }

    const board = await this.leaderboard(month, undefined, LEADERBOARD_BONUS.length);
    const winners: any[] = [];
    for (const leader of board.leaders) {
      const bonus = LEADERBOARD_BONUS[leader.rank - 1];
      if (!bonus) continue;
      const balance = await FixpointsBalanceModel.findOneAndUpdate(
        { userId: leader.userId, "transactions.metadata.month": { $ne: month } },
        {
          $inc: { points: bonus, totalEarned: bonus },
          $push: {
            transactions: {
              id: uuidv4(),
              userId: leader.userId,
              type: "CREDIT",
              points: bonus,
              reason: "LEADERBOARD_BONUS",
              createdAt: new Date(),
              metadata: { month, rank: leader.rank },
            },
          },
        },
        { new: true },
      );
      if (!balance) continue;
      winners.push({ userId: leader.userId, rank: leader.rank, referrals: leader.referrals, points: bonus });
      await notify({
        userId: leader.userId,
        points: bonus,
        reason: "LEADERBOARD_BONUS",
        title: `You placed #${leader.rank} on the leaderboard! 🏆`,
        message: `You earned ${bonus} Fixpoints for your referrals in ${month}.`,
        totalPoints: balance.points,
        metadata: { month, rank: leader.rank },
      });
    }

    await LeaderboardPayoutModel.updateOne({ month }, { $set: { status: "DONE", winners } });
    console.log(`🏆 Leaderboard ${month} paid: ${winners.length} winner(s)`);
  }
}
