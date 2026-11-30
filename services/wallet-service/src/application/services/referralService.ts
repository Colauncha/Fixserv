import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";
import {
  BadRequestError,
  RedisEventBus,
  publishActivity,
  ACTIVITY_ACTIONS,
} from "@fixserv-colauncha/shared";
import {
  WalletModel,
  walletTx,
} from "../../infrastructure/persistence/models/walletModel";
import {
  FixpointsBalanceModel,
  ReferralCodeModel,
  ReferralRewardModel,
  IFixpointsBalance,
  IReferralCode,
  IReferralReward,
} from "../../infrastructure/persistence/models/referralModel";
import {
  FIXPOINTS,
  FIXPOINTS_REWARDS,
  fixpointsWorth,
} from "../../domain/value-objects/walletRules";

const FIXPOINTS_CONFIG = FIXPOINTS_REWARDS;

// Referral codes look like the design: FX-EMELA482
// (first 5 letters of the name + 3 digits). Old FSVC/FSVA codes still work.
const NEW_CODE = /^FX-[A-Z]{2,5}\d{3,4}$/;
const OLD_CODE = /^FSV[CA][0-9A-Z]{8}$/;

export class ReferralService {
  private static eventBus = RedisEventBus.instance(process.env.REDIS_URL);
  /**
   * Create a new user with referral system integration
   * This should be called when a new user signs up
   */
  static async handleUserSignup(
    userId: string,
    userType: "CLIENT" | "ARTISAN",
    referralCode?: string,
    fullName?: string,
  ): Promise<{
    fixpointsBalance: IFixpointsBalance;
    referralCode: IReferralCode;
    referrerReward?: IReferralReward;
  }> {
    // Idempotent: the same UserCreated event can arrive twice, and adding a
    // second role must not create a second balance / bonus.
    const existingBalance = await FixpointsBalanceModel.findOne({ userId });
    if (existingBalance) {
      return {
        fixpointsBalance: existingBalance,
        referralCode: await this.ensureReferralCode(userId, userType, fullName),
      };
    }

    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      // console.log(
      // // `Processing signup for user ${userId} with referral code: ${referralCode}`,
      // );

      // 1. Create fixpoints balance with signup bonus
      let signupPoints = FIXPOINTS_CONFIG.SIGNUP_BONUS; // Base signup bonus
      const signupTransactions = [
        {
          id: uuidv4(),
          userId,
          type: "CREDIT" as const,
          points: signupPoints,
          reason: "SIGNUP_BONUS",
          createdAt: new Date(),
        },
      ];

      const fixpointsBalance = new FixpointsBalanceModel({
        userId,
        userType,
        points: signupPoints,
        totalEarned: signupPoints,
        totalRedeemed: 0,
        transactions: signupTransactions,
      });

      await fixpointsBalance.save({ session });

      /*
      // 2. Generate unique referral code for this user
      const generatedCode = this.generateUniqueReferralCode(userId, userType);
      let isCodeUnique = false;
      let attempts = 0;
      let finalCode = generatedCode;

      while (!isCodeUnique && attempts < 5) {
        const existingCode = await ReferralCodeModel.findOne({
          code: finalCode,
        }).session(session);
        if (!existingCode) {
          isCodeUnique = true;
        } else {
          attempts++;
          finalCode = this.generateUniqueReferralCode(userId, userType);
        }
      }

      if (!isCodeUnique) {
        throw new BadRequestError("Failed to generate unique referral code");
      }
      */
      // Generate unique referral code
      const userReferralCode =
        (await ReferralCodeModel.findOne({ userId }).session(session)) ??
        new ReferralCodeModel({
          userId,
          code: await this.pickFreeCode(fullName, session),
          userType,
          usageCount: 0,
          isActive: true,
        });

      await userReferralCode.save({ session });

      // 3. Handle referrer reward if user was referred
      let referrerReward: IReferralReward | undefined;
      if (referralCode) {
        try {
          referrerReward = await this.processReferralReward(
            userId,
            userType,
            referralCode,
            session,
          );
        } catch (referralError) {
          console.warn(
            "Failed to process referral reward, continuing with signup:",
            referralError,
          );
          // Don't fail the entire signup if referral processing fails
        }
      }

      await session.commitTransaction();
      console.log(`User ${userId} signup processed successfully`);

      // Notify new user about signup bonus
      await this.emitFixpointsNotification({
        userId,
        points: signupPoints,
        reason: "SIGNUP_BONUS",
        message: `Welcome to Fixserv! You've earned ${signupPoints} Fixpoints for signing up.`,
        title: "Signup Bonus Earned!",
        totalPoints: fixpointsBalance.points,
      });

      return {
        fixpointsBalance,
        referralCode: userReferralCode,
        referrerReward,
      };
    } catch (error) {
      await session.abortTransaction();
      console.error("Error in handleUserSignup:", error);
      throw error;
    } finally {
      session.endSession();
    }
  }

  /**
   * Handle artisan verification - award verification bonus
   */
  static async handleArtisanVerification(userId: string): Promise<void> {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      console.log(`Processing verification bonus for artisan ${userId}`);

      // Check if user already received verification bonus
      // (no userType filter: a client who added the artisan role keeps
      //  userType CLIENT on their balance)
      const fixpointsBalance = await FixpointsBalanceModel.findOne({
        userId,
      }).session(session);

      if (!fixpointsBalance) {
        throw new BadRequestError("Fixpoints balance not found for user");
      }

      // Check if already awarded (look in transactions)
      const hasVerificationBonus = fixpointsBalance.transactions.some(
        (tx) => tx.reason === "VERIFICATION_BONUS",
      );

      if (hasVerificationBonus) {
        console.log("Verification bonus already awarded");
        await session.commitTransaction();
        return;
      }

      // Award verification bonus
      const verificationPoints = FIXPOINTS_CONFIG.VERIFICATION_BONUS;
      const verificationTransaction = {
        id: uuidv4(),
        userId,
        type: "CREDIT" as const,
        points: verificationPoints,
        reason: "VERIFICATION_BONUS",
        createdAt: new Date(),
      };

      fixpointsBalance.points += verificationPoints;
      fixpointsBalance.totalEarned += verificationPoints;
      fixpointsBalance.transactions.push(verificationTransaction);
      fixpointsBalance.updatedAt = new Date();

      await fixpointsBalance.save({ session });
      await session.commitTransaction();

      await this.emitFixpointsNotification({
        userId,
        points: verificationPoints,
        reason: "VERIFICATION_BONUS",
        title: "Verification Bonus Earned!",
        message: `Your account has been verified! You've earned ${verificationPoints} Fixpoints.`,
        totalPoints: fixpointsBalance.points,
      });
      console.log(
        `Verification bonus of ${verificationPoints} points awarded to ${userId}`,
      );
    } catch (error) {
      await session.abortTransaction();
      console.error("Error in handleArtisanVerification:", error);
      throw error;
    } finally {
      session.endSession();
    }
  }

  /**
   * Process referral reward for the referrer
   */
  private static async processReferralReward(
    referredUserId: string,
    referredUserType: "CLIENT" | "ARTISAN",
    referralCode: string,
    session: mongoose.mongo.ClientSession,
  ): Promise<IReferralReward> {
    console.log(`Processing referral reward for code: ${referralCode}`);

    // 1. Find the referral code
    const referralCodeDoc = await ReferralCodeModel.findOne({
      code: String(referralCode).trim().toUpperCase(),
      isActive: true,
    }).session(session);

    if (!referralCodeDoc) {
      throw new BadRequestError("Invalid or inactive referral code");
    }

    // 2. Prevent self-referral
    if (referralCodeDoc.userId === referredUserId) {
      throw new BadRequestError("Cannot use your own referral code");
    }

    // 3. Check if referral reward already exists (prevent duplicates)
    const existingReward = await ReferralRewardModel.findOne({
      referrerId: referralCodeDoc.userId,
      referredUserId,
    }).session(session);

    if (existingReward) {
      console.log("Referral reward already exists for this pair");
      return existingReward;
    }

    // 4. Record the referral as PENDING. The referrer's 150 pts are paid when
    //    this friend finishes their first paid job (FixpointsService.qualifyReferral)
    //    — paying at signup let anyone farm points with fake accounts.
    const referralReward = new ReferralRewardModel({
      referrerId: referralCodeDoc.userId,
      referredUserId,
      referredUserType,
      referralCode: referralCodeDoc.code,
      pointsAwarded: FIXPOINTS_CONFIG.REFERRAL_REWARD, // paid on qualification
      status: "PENDING",
    });
    await referralReward.save({ session });

    // "Signed up" count
    referralCodeDoc.usageCount += 1;
    await referralCodeDoc.save({ session });

    setImmediate(async () => {
      await this.emitFixpointsNotification({
        userId: referralCodeDoc.userId,
        points: 0,
        reason: "REFERRAL_SIGNUP",
        title: "A friend joined Fixserv 🎉",
        message: `Someone signed up with your code. You'll get ${FIXPOINTS_CONFIG.REFERRAL_REWARD} Fixpoints when they finish their first job.`,
        totalPoints: 0,
        metadata: { referredUserId, referredUserType },
      });
    });

    return referralReward;
  }

  // ---------- referral codes ----------

  // FX-EMELA482: first 5 letters of the name (padded with X) + 3 digits
  private static buildCode(fullName?: string, digits = 3): string {
    const letters = String(fullName ?? "")
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .slice(0, 5)
      .padEnd(5, "X");
    const max = 10 ** digits;
    const number = Math.floor(Math.random() * (max - max / 10)) + max / 10;
    return `FX-${letters}${number}`;
  }

  private static async pickFreeCode(
    fullName?: string,
    session?: mongoose.mongo.ClientSession,
  ): Promise<string> {
    for (let attempt = 0; attempt < 15; attempt++) {
      const code = this.buildCode(fullName, attempt < 10 ? 3 : 4);
      const taken = await ReferralCodeModel.exists({ code }).session(session ?? null);
      if (!taken) return code;
    }
    throw new BadRequestError("Failed to generate unique referral code");
  }

  // Older users may have no code yet
  static async ensureReferralCode(
    userId: string,
    userType: "CLIENT" | "ARTISAN" = "CLIENT",
    fullName?: string,
  ): Promise<IReferralCode> {
    const existing = await ReferralCodeModel.findOne({ userId });
    if (existing) return existing;
    try {
      return await ReferralCodeModel.create({
        userId,
        code: await this.pickFreeCode(fullName),
        userType,
        usageCount: 0,
        isActive: true,
      });
    } catch (error: any) {
      // created concurrently
      const again = await ReferralCodeModel.findOne({ userId });
      if (again) return again;
      throw error;
    }
  }

  /**
   * Redeem fixpoints for wallet credit
   */
  // 500 pts = ₦1,000 (₦2 per point), in 500-pt blocks, into the Fixserv wallet.
  // points omitted → redeem everything redeemable.
  static async redeemFixpoints(
    userId: string,
    points?: number,
  ): Promise<{
    pointsRedeemed: number;
    nairaAmount: number;
    newPointsBalance: number;
    walletBalance: number;
    transactionReference: string;
  }> {
    const current = await FixpointsBalanceModel.findOne({ userId }, { points: 1, userType: 1 }).lean();
    if (!current) throw new BadRequestError("Fixpoints balance not found");

    const step = FIXPOINTS.REDEEM_STEP;
    const toRedeem = points ?? Math.floor(current.points / step) * step;
    if (!Number.isInteger(toRedeem) || toRedeem < step || toRedeem % step !== 0) {
      throw new BadRequestError(
        toRedeem === 0
          ? `You need at least ${step} Fixpoints to redeem (${step} pts = ₦${fixpointsWorth(step).toLocaleString()})`
          : `Redeem in blocks of ${step} Fixpoints (${step}, ${step * 2}, ${step * 3} …)`,
      );
    }

    const nairaAmount = fixpointsWorth(toRedeem);
    const reference = `FXP_${uuidv4()}`;
    const session = await mongoose.startSession();
    let result: { points: number; balance: number } | null = null;

    try {
      await session.withTransaction(async () => {
        // 1) Deduct points only if there are enough (atomic)
        const balance = await FixpointsBalanceModel.findOneAndUpdate(
          { userId, points: { $gte: toRedeem } },
          {
            $inc: { points: -toRedeem, totalRedeemed: toRedeem },
            $push: {
              transactions: {
                id: uuidv4(),
                userId,
                type: "DEBIT",
                points: toRedeem,
                reason: "REDEMPTION",
                createdAt: new Date(),
                metadata: { redemptionReference: reference },
              },
            },
          },
          { new: true, session },
        );
        if (!balance) {
          throw new BadRequestError(
            `Not enough Fixpoints. You have ${current.points.toLocaleString()} pts`,
          );
        }

        // 2) Credit the Fixserv wallet
        const wallet = await WalletModel.findOneAndUpdate(
          { userId },
          {
            $inc: { balance: nairaAmount },
            $push: {
              transactions: walletTx({
                type: "CREDIT",
                purpose: "FIXPOINTS_REDEMPTION",
                account: "WALLET",
                amount: nairaAmount,
                reference,
                description: `${toRedeem.toLocaleString()} Fixpoints redeemed`,
              }),
            },
            $set: { updatedAt: new Date() },
            $setOnInsert: {
              role: current.userType,
              lockedBalance: 0,
              earningsBalance: 0,
              status: "ACTIVE",
            },
          },
          { new: true, upsert: true, session },
        );
        result = { points: balance.points, balance: wallet!.balance };
      });
    } finally {
      await session.endSession();
    }

    await publishActivity({
      action: ACTIVITY_ACTIONS.FIXPOINTS_REDEEMED,
      actorId: userId,
      actorRole: current.userType,
      service: "wallet-service",
      metadata: { points: toRedeem, nairaAmount, reference },
    }).catch(() => undefined);

    return {
      pointsRedeemed: toRedeem,
      nairaAmount,
      newPointsBalance: result!.points,
      walletBalance: result!.balance,
      transactionReference: reference,
    };
  }

  /**
   * Get user's fixpoints balance and summary
   */
  static async getFixpointsBalance(userId: string) {
    try {
      const balance = await FixpointsBalanceModel.findOne({ userId });

      if (!balance) {
        throw new BadRequestError("Fixpoints balance not found");
      }

      const step = FIXPOINTS.REDEEM_STEP;
      const redeemablePoints = Math.floor(balance.points / step) * step;

      return {
        userId: balance.userId,
        userType: balance.userType,
        points: balance.points,
        worth: fixpointsWorth(balance.points),
        redeemablePoints,
        redeemableNaira: fixpointsWorth(redeemablePoints),
        totalEarned: balance.totalEarned,
        totalRedeemed: balance.totalRedeemed,
        canRedeem: redeemablePoints >= step,
        conversionOptions: {
          option500: {
            points: 500,
            naira: 1000,
            available: Math.floor(balance.points / 500),
          },
          option1000: {
            points: 1000,
            naira: 2000,
            available: Math.floor(balance.points / 1000),
          },
        },
        recentTransactions: balance.transactions
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, 10),
      };
    } catch (error) {
      console.error("Error getting fixpoints balance:", error);
      throw error;
    }
  }

  /**
   * Get user's referral information
   */
  static async getReferralInfo(userId: string) {
    try {
      const [referralCode, referralRewards, referredUsers] = await Promise.all([
        this.ensureReferralCode(userId),
        ReferralRewardModel.find({ referrerId: userId }).sort({
          createdAt: -1,
        }),
        ReferralRewardModel.find({ referredUserId: userId }),
      ]);

      return {
        myReferralCode: referralCode?.code,
        totalReferrals: referralCode?.usageCount || 0,
        referralRewards: referralRewards.map((reward) => ({
          id: reward.id,
          referredUserId: reward.referredUserId,
          pointsAwarded: reward.pointsAwarded,
          status: reward.status,
          createdAt: reward.createdAt,
          awardedAt: reward.awardedAt,
        })),
        referredBy:
          referredUsers.length > 0 ? referredUsers[0].referralCode : null,
        totalPointsFromReferrals: referralRewards
          .filter((r) => r.status === "AWARDED")
          .reduce((sum, r) => sum + r.pointsAwarded, 0),
      };
    } catch (error) {
      console.error("Error getting referral info:", error);
      throw error;
    }
  }

  /**
   * Get referral analytics (admin/stats)
   */
  static async getReferralAnalytics() {
    try {
      const [totalReferrals, activeReferralCodes, totalPointsAwarded] =
        await Promise.all([
          ReferralRewardModel.countDocuments({ status: "AWARDED" }),
          ReferralCodeModel.countDocuments({ isActive: true }),
          ReferralRewardModel.aggregate([
            { $match: { status: "AWARDED" } },
            { $group: { _id: null, total: { $sum: "$pointsAwarded" } } },
          ]),
        ]);

      return {
        totalSuccessfulReferrals: totalReferrals,
        activeReferralCodes,
        totalPointsAwarded: totalPointsAwarded[0]?.total || 0,
        averagePointsPerReferral:
          totalReferrals > 0
            ? Math.round((totalPointsAwarded[0]?.total || 0) / totalReferrals)
            : 0,
      };
    } catch (error) {
      console.error("Error getting referral analytics:", error);
      throw error;
    }
  }

  /**
   * Validate referral code format (FX-EMELA482, or old FSVC/FSVA codes)
   */
  static validateReferralCode(code: string): boolean {
    const upper = String(code ?? "").trim().toUpperCase();
    return NEW_CODE.test(upper) || OLD_CODE.test(upper);
  }

  /**
   * Get fixpoints transaction history
   */
  static async getTransactionHistory(userId: string, page = 1, limit = 20) {
    try {
      const skip = (page - 1) * limit;

      const balance = await FixpointsBalanceModel.findOne({ userId });
      if (!balance) {
        throw new BadRequestError("Fixpoints balance not found");
      }

      const transactions = balance.transactions
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(skip, skip + limit);

      return {
        transactions,
        pagination: {
          page,
          limit,
          total: balance.transactions.length,
          totalPages: Math.ceil(balance.transactions.length / limit),
        },
        summary: {
          currentBalance: balance.points,
          totalEarned: balance.totalEarned,
          totalRedeemed: balance.totalRedeemed,
        },
      };
    } catch (error) {
      console.error("Error getting transaction history:", error);
      throw error;
    }
  }

  /**
   * Enhanced wallet creation that integrates with referral system
   * Call this instead of creating wallet directly
   */
  static async createWalletWithReferral(
    userId: string,
    userType: "CLIENT" | "ARTISAN",
    referralCode?: string,
  ) {
    try {
      // 1. Process referral signup (creates fixpoints balance and handles referrals)
      const referralResult = await ReferralService.handleUserSignup(
        userId,
        userType,
        referralCode,
      );

      // 2. Create traditional wallet
      const wallet = new WalletModel({
        userId,
        role: userType,
        balance: 0,
        lockedBalance: 0,
        status: "ACTIVE",
        transactions: [],
        // Link to referral system
        referralCode: referralResult.referralCode.code,
        referredBy: referralCode || null,
      });

      await wallet.save();

      return {
        wallet,
        fixpointsBalance: referralResult.fixpointsBalance,
        referralInfo: {
          myReferralCode: referralResult.referralCode.code,
          referrerReward: referralResult.referrerReward,
        },
      };
    } catch (error) {
      console.error("Error creating wallet with referral:", error);
      throw error;
    }
  }

  /**
   * Enhanced verification that awards fixpoints bonus
   */
  static async verifyArtisanWithBonus(userId: string) {
    try {
      // Your existing verification logic here...

      // Award fixpoints verification bonus
      await ReferralService.handleArtisanVerification(userId);

      return { message: "Artisan verified and bonus awarded" };
    } catch (error) {
      console.error("Error verifying artisan with bonus:", error);
      throw error;
    }
  }

  // NEW: Profile Completion Bonus (CLIENT & ARTISAN)
  static async handleProfileCompletion(
    userId: string,
    userType: "CLIENT" | "ARTISAN",
  ): Promise<{ awarded: boolean; points: number; totalPoints: number }> {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const fixpointsBalance = await FixpointsBalanceModel.findOne({
        userId,
      }).session(session);
      if (!fixpointsBalance)
        throw new BadRequestError("Fixpoints balance not found");

      // Idempotency check — only award once
      const alreadyAwarded = fixpointsBalance.transactions.some(
        (tx) => tx.reason === "PROFILE_COMPLETION_BONUS",
      );
      if (alreadyAwarded) {
        await session.commitTransaction();
        return {
          awarded: false,
          points: 0,
          totalPoints: fixpointsBalance.points,
        };
      }

      const points = FIXPOINTS_CONFIG.PROFILE_COMPLETION_BONUS;
      fixpointsBalance.points += points;
      fixpointsBalance.totalEarned += points;
      fixpointsBalance.transactions.push({
        id: uuidv4(),
        userId,
        type: "CREDIT",
        points,
        reason: "PROFILE_COMPLETION_BONUS",
        createdAt: new Date(),
      });
      fixpointsBalance.updatedAt = new Date();
      await fixpointsBalance.save({ session });
      await session.commitTransaction();

      // Emit fixpoints notification
      await this.emitFixpointsNotification({
        userId,
        points,
        reason: "PROFILE_COMPLETION_BONUS",
        title: "Profile Complete! 🎉",
        message: `Great job completing your profile! You've earned ${points} Fixpoints.`,
        totalPoints: fixpointsBalance.points,
      });

      console.log(
        `✅ Profile completion bonus of ${points} awarded to ${userId}`,
      );
      return { awarded: true, points, totalPoints: fixpointsBalance.points };
    } catch (error) {
      await session.abortTransaction();
      console.error("Error in handleProfileCompletion:", error);
      throw error;
    } finally {
      session.endSession();
    }
  }

  // NEW: First Booking Bonus (CLIENT only)
  static async handleFirstBooking(
    clientId: string,
  ): Promise<{ awarded: boolean; points: number; totalPoints: number }> {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const fixpointsBalance = await FixpointsBalanceModel.findOne({
        userId: clientId,
      }).session(session);

      if (!fixpointsBalance)
        throw new BadRequestError("Fixpoints balance not found");

      // Idempotency check
      const alreadyAwarded = fixpointsBalance.transactions.some(
        (tx) => tx.reason === "FIRST_BOOKING_BONUS",
      );
      if (alreadyAwarded) {
        await session.commitTransaction();
        return {
          awarded: false,
          points: 0,
          totalPoints: fixpointsBalance.points,
        };
      }

      const points = FIXPOINTS_CONFIG.FIRST_BOOKING_BONUS;
      fixpointsBalance.points += points;
      fixpointsBalance.totalEarned += points;
      fixpointsBalance.transactions.push({
        id: uuidv4(),
        userId: clientId,
        type: "CREDIT",
        points,
        reason: "FIRST_BOOKING_BONUS",
        createdAt: new Date(),
      });
      fixpointsBalance.updatedAt = new Date();
      await fixpointsBalance.save({ session });
      await session.commitTransaction();

      await this.emitFixpointsNotification({
        userId: clientId,
        points,
        reason: "FIRST_BOOKING_BONUS",
        title: "First Booking Bonus! 🛠️",
        message: `You've earned ${points} Fixpoints for confirming your first repair booking!`,
        totalPoints: fixpointsBalance.points,
      });

      console.log(
        `✅ First booking bonus of ${points} awarded to client ${clientId}`,
      );
      return { awarded: true, points, totalPoints: fixpointsBalance.points };
    } catch (error) {
      await session.abortTransaction();
      console.error("Error in handleFirstBooking:", error);
      throw error;
    } finally {
      session.endSession();
    }
  }

  // NEW: First Feedback Bonus (CLIENT only)
  static async handleFirstFeedback1(
    clientId: string,
  ): Promise<{ awarded: boolean; points: number; totalPoints: number }> {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const fixpointsBalance = await FixpointsBalanceModel.findOne({
        userId: clientId,
      }).session(session);

      if (!fixpointsBalance)
        throw new BadRequestError("Fixpoints balance not found");

      // Idempotency check
      const alreadyAwarded = fixpointsBalance.transactions.some(
        (tx) => tx.reason === "FIRST_FEEDBACK_BONUS",
      );
      if (alreadyAwarded) {
        await session.commitTransaction();
        return {
          awarded: false,
          points: 0,
          totalPoints: fixpointsBalance.points,
        };
      }

      const points = FIXPOINTS_CONFIG.FIRST_FEEDBACK_BONUS;
      fixpointsBalance.points += points;
      fixpointsBalance.totalEarned += points;
      fixpointsBalance.transactions.push({
        id: uuidv4(),
        userId: clientId,
        type: "CREDIT",
        points,
        reason: "FIRST_FEEDBACK_BONUS",
        createdAt: new Date(),
      });
      fixpointsBalance.updatedAt = new Date();
      await fixpointsBalance.save({ session });
      await session.commitTransaction();

      await this.emitFixpointsNotification({
        userId: clientId,
        points,
        reason: "FIRST_FEEDBACK_BONUS",
        title: "Feedback Bonus! ⭐",
        message: `Thank you for your feedback! You've earned ${points} Fixpoints for your first review.`,
        totalPoints: fixpointsBalance.points,
      });

      console.log(
        `✅ First feedback bonus of ${points} awarded to client ${clientId}`,
      );
      return { awarded: true, points, totalPoints: fixpointsBalance.points };
    } catch (error) {
      await session.abortTransaction();
      console.error("Error in handleFirstFeedback:", error);
      throw error;
    } finally {
      session.endSession();
    }
  }

  static async handleFirstFeedback(
    clientId: string,
    reviewId: string,
    orderId: string,
  ): Promise<{ awarded: boolean; points: number; totalPoints: number }> {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const fixpointsBalance = await FixpointsBalanceModel.findOne({
        userId: clientId,
      }).session(session);

      if (!fixpointsBalance)
        throw new BadRequestError("Fixpoints balance not found");

      // Idempotency guard — one award per reviewId
      const alreadyAwarded = fixpointsBalance.transactions.some(
        (tx) =>
          // tx.reason === "FIRST_FEEDBACK_BONUS" &&
          // tx.metadata?.reviewId === reviewId,
          tx.reason === "FIRST_FEEDBACK_BONUS",
      );

      if (alreadyAwarded) {
        await session.commitTransaction();
        return {
          awarded: false,
          points: 0,
          totalPoints: fixpointsBalance.points,
        };
      }

      const points = FIXPOINTS_CONFIG.FIRST_FEEDBACK_BONUS;
      fixpointsBalance.points += points;
      fixpointsBalance.totalEarned += points;
      fixpointsBalance.transactions.push({
        id: uuidv4(),
        userId: clientId,
        type: "CREDIT",
        points,
        reason: "FIRST_FEEDBACK_BONUS",
        createdAt: new Date(),
        metadata: {
          reviewId, // idempotency key — one award per review
          orderId,
        },
      });
      fixpointsBalance.updatedAt = new Date();
      await fixpointsBalance.save({ session });
      await session.commitTransaction();

      // Emit notification
      await this.emitFixpointsNotification({
        userId: clientId,
        points,
        reason: "FIRST_FEEDBACK_BONUS",
        title: "First Feedback Bonus! 🎉",
        message: `You earned ${points} Fixpoints for your first review!`,
        totalPoints: fixpointsBalance.points,
        metadata: { reviewId, orderId },
      });

      console.log(
        `✅ First feedback bonus of ${points}pts awarded to client ${clientId} for review ${reviewId}`,
      );
      return { awarded: true, points, totalPoints: fixpointsBalance.points };
    } catch (error) {
      await session.abortTransaction();
      console.error("Error in handleCommentBonus:", error);
      throw error;
    } finally {
      session.endSession();
    }
  }

  // PRIVATE: Central notification emitter
  private static async emitFixpointsNotification(payload: {
    userId: string;
    points: number;
    reason: string;
    title: string;
    message: string;
    totalPoints: number;
    metadata?: Record<string, any>;
  }) {
    try {
      await this.eventBus.publish("fixpoints_events", {
        eventName: "FixpointsAwarded",
        payload: {
          ...payload,
          timestamp: new Date(),
        },
      });
      console.log(
        `📢 FixpointsAwarded event emitted for user ${payload.userId} [${payload.reason}]`,
      );
    } catch (error) {
      // Never let notification failure break core logic
      console.error("Failed to emit fixpoints notification:", error);
    }
  }
}
