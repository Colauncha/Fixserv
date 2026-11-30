import axios from "axios";
import { v4 as uuidv4 } from "uuid";
import mongoose from "mongoose";
import { PaystackService } from "../../infrastructure/payments/paystackService";
import {
  BadRequestError,
  RedisEventBus,
  publishActivity,
  ACTIVITY_ACTIONS,
} from "@fixserv-colauncha/shared";
import {
  WalletModel,
  WalletTransactionModel,
  WithdrawalRequestModel,
  walletTx,
} from "../../infrastructure/persistence/models/walletModel";
import { PayoutAccountModel } from "../../infrastructure/persistence/models/payoutModels";
import { UserManagementClient } from "../../infrastructure/reuseableWrapper/userManagementClient";
import { OrderClient } from "../../infrastructure/reuseableWrapper/orderManagementClient";
import { WalletTopUpEvent } from "../../events/walletEvent";
import { PlatformWalletService } from "./platformWalletService";
import { PayoutService } from "./payoutService";
import { FixpointsService } from "./fixpointsService";
import { artisanShare, roundMoney } from "../../domain/value-objects/walletRules";

const userCache = new Map<string, { user: any; timestamp: number }>();
const CACHE_TTL = 10 * 60 * 1000; // 10 minutes
const verificationInProgress = new Map<string, Promise<any>>();

const eventBus = RedisEventBus.instance(process.env.REDIS_URL);
export class WalletService {
  static async initiateTopup(amount: number, email: string) {
    try {
      const paymentData = await PaystackService.initializePayment(
        amount * 100,
        email,
      );

      return paymentData;
    } catch (error) {
      console.error("Error initiating topup:", error);
      throw new Error("Failed to initiate topup");
    }
  }
  /*
  static async verifyTopup(reference: string) {
    try {
      const result = await PaystackService.verifyPayment(reference);
      const { amount, customer, status } = result;
      if (status !== "success") {
        throw new BadRequestError(
          `Payment status is '${status}', expected 'success'`
        );
      }
      const email = customer.email;

      const user = await this.getUserByEmail(email);
      if (!user) {
        throw new BadRequestError("User not found");
      }

      const wallet = await WalletModel.findOneAndUpdate(
        { userId: user.id },
        {
          $inc: { balance: amount / 100 },
          $push: {
            transactions: {
              type: "CREDIT",
              amount: amount / 100,
              reference,
              createdAt: new Date(),
            },
          },
        },
        { new: true }
      );
      return {
        message: "Topup successful",
        wallet,
      };
    } catch (error) {
      console.error("Error verifying topup:", error);
      throw new Error("Failed to verify topup");
    }
  }
    */
  // Add this to prevent duplicate verification attempts

  static async verifyTopup(reference: string) {
    try {
      console.log(`Starting payment verification for reference: ${reference}`);

      // Check if verification is already in progress
      if (verificationInProgress.has(reference)) {
        console.log(
          `Verification already in progress for ${reference}, waiting...`,
        );
        return await verificationInProgress.get(reference);
      }

      // Create verification promise
      const verificationPromise = this.performVerification(reference);
      verificationInProgress.set(reference, verificationPromise);

      try {
        const result = await verificationPromise;
        return result;
      } finally {
        // Clean up after completion
        verificationInProgress.delete(reference);
      }
    } catch (error: any) {
      verificationInProgress.delete(reference);
      throw error;
    }
  }

  private static async performVerification(reference: string) {
    const result = await PaystackService.verifyPayment(reference);
    const { amount, customer, status } = result;

    console.log(`Payment verification result:`, {
      amount,
      status,
      email: customer.email,
    });

    if (status !== "success") {
      throw new BadRequestError(
        `Payment status is '${status}', expected 'success'`,
      );
    }

    const email = customer.email;

    // Enhanced user fetching with retry logic
    let user;
    try {
      user = await this.getUserByEmail(email);
      console.log(`User found:`, { id: user.id, email: user.email });
    } catch (userError: any) {
      console.error(
        `Failed to fetch user for email ${email}:`,
        userError.message,
      );

      // Provide more specific error messages
      if (userError.message.includes("Rate limited")) {
        throw new BadRequestError(
          "User service is temporarily unavailable due to rate limiting. Please try again in a few minutes.",
        );
      }

      if (userError.message.includes("User not found")) {
        throw new BadRequestError(`No user found with email: ${email}`);
      }

      throw new BadRequestError(
        "Unable to verify user information. Please try again later.",
      );
    }

    if (!user) {
      throw new BadRequestError("User not found");
    }

    // Check if this payment has already been processed
    const existingWallet = await WalletModel.findOne({
      userId: user.id,
      "transactions.reference": reference,
    });

    if (existingWallet) {
      console.log(`Payment ${reference} already processed for user ${user.id}`);
      return {
        message: "Payment already processed",
        wallet: existingWallet,
      };
    }

    // Proceed with wallet update
    const wallet = await WalletModel.findOneAndUpdate(
      { userId: user.id },
      {
        $inc: { balance: amount / 100, totalDeposited: amount / 100 },
        $push: {
          transactions: walletTx({
            type: "CREDIT",
            purpose: "TOP_UP",
            account: "WALLET",
            amount: amount / 100,
            reference,
            description: "Wallet top-up",
            metadata: { source: "paystack" },
          }),
        },
        $setOnInsert: {
          userId: user.id,
          role: user.role,
          lockedBalance: 0,
          status: "ACTIVE",
          createdAt: new Date(),
        },
      },
      { new: true, upsert: true },
    );

    console.log(`✅ Wallet credited for user ${user.id}: ₦${amount / 100}`);

    // Publish WalletTopUpEvent AFTER successful wallet credit
    // This triggers notification in notification-service
    try {
      await eventBus.publish(
        "wallet_events",
        new WalletTopUpEvent({
          userId: user.id,
          email,
          amount: amount / 100,
          reference,
        }),
      );
      console.log(`✅ WalletTopUpEvent published for user ${user.id}`);
      await publishActivity({
        action: ACTIVITY_ACTIONS.WALLET_TOPUP,
        actorId: user.id,
        actorRole: wallet.role,
        service: "wallet-service",
        metadata: { amount: amount / 100, reference },
      });
    } catch (eventError: any) {
      // Non-fatal — wallet is credited, only notification fails
      console.error("Failed to publish WalletTopUpEvent:", eventError.message);
    }

    return {
      message: "Topup successful",
      wallet,
    };
  }

  /*
  static async getUserByEmail(email: string) {
    try {
      const response = await axios.get(
        `${process.env.USER_MANAGEMENT_URL}/users/email/${email}`
        //{
        //  headers: {
        //    Authorization: `Bearer ${process.env.JWT_SECRET}`,
        //  },
        //}
      );
      return response.data;
    } catch (error) {
      console.error("Error fetching user by email:", error);
      throw new Error("Failed to fetch user by email");
    }
  }
    */
  public static async getUserByEmail(email: string, maxRetries = 3) {
    // Check cache first
    const cached = userCache.get(email);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
      console.log(`Returning cached user for ${email}`);
      return cached.user;
    }

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        // Fix the URL construction - make sure it matches your actual endpoint
        const url = `${process.env.USER_MANAGEMENT_URL}/users/email/${email}`;
        console.log(`Attempt ${attempt} - Fetching user from: ${url}`);

        const response = await axios.get(url, {
          timeout: 15000, // 15 second timeout
          headers: {
            "User-Agent": "WalletService/1.0",
            Accept: "application/json",
            "X-Internal-Service": "true",
            "X-Service-Name": "wallet-service",
            // If you have service-to-service authentication, add it here:
            // 'Authorization': `Bearer ${process.env.INTERNAL_SERVICE_TOKEN}`
          },
        });

        // Cache the successful response
        userCache.set(email, {
          user: response.data,
          timestamp: Date.now(),
        });

        console.log(`Successfully fetched user for ${email}`);
        return response.data;
      } catch (error: any) {
        console.error(`Attempt ${attempt} - Error fetching user by email:`, {
          status: error.response?.status,
          statusText: error.response?.statusText,
          data: error.response?.data,
          url: error.config?.url,
          email: email,
        });

        // Handle rate limiting specifically
        if (error.response?.status === 429) {
          if (attempt < maxRetries) {
            // Exponential backoff: 2^attempt * 2 seconds
            const delayMs = Math.pow(2, attempt) * 2000;
            console.log(`Rate limited. Retrying in ${delayMs}ms...`);
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            continue;
          } else {
            // Check if we have any cached data, even if expired
            const expiredCache = userCache.get(email);
            if (expiredCache) {
              console.log(
                `Using expired cache for ${email} due to persistent rate limiting`,
              );
              return expiredCache.user;
            }
            throw new Error(
              `Rate limited after ${maxRetries} attempts. Please try again later.`,
            );
          }
        }

        // Handle other HTTP errors
        if (error.response?.status === 404) {
          throw new Error("User not found");
        }

        if (error.response?.status >= 500) {
          if (attempt < maxRetries) {
            const delayMs = 1000 * attempt; // Linear backoff for server errors
            console.log(`Server error. Retrying in ${delayMs}ms...`);
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            continue;
          }
        }

        // If we've exhausted retries or it's not a retryable error
        if (attempt === maxRetries) {
          throw new Error(
            "Failed to fetch user by email after multiple attempts",
          );
        }
      }
    }
  }

  // =====================================================================
  // SafePay (escrow)
  //   lock    : client's Fixserv wallet → held for the order
  //   release : held → artisan's EARNINGS (95%) + Fixserv (5%)
  //   refund  : held → back to the client's Fixserv wallet
  // All three are idempotent (order-management retries on timeouts).
  // =====================================================================

  static async lockFundsForOrder(
    clientId: string,
    orderId: string,
    amount: number,
    details: { artisanId?: string; title?: string } = {},
  ) {
    amount = roundMoney(Number(amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestError("Amount must be greater than zero");
    }

    const session = await mongoose.startSession();
    try {
      let outcome: { message: string; wallet: any } | null = null;
      await session.withTransaction(async () => {
        const existing = await WalletTransactionModel.findOne({
          orderId,
          status: "LOCKED",
        }).session(session);
        if (existing) {
          outcome = {
            message: "Funds already locked",
            wallet: await WalletModel.findOne({ userId: clientId }).session(session),
          };
          return;
        }

        // Debit only if the money is there (no overdraw, no race)
        const wallet = await WalletModel.findOneAndUpdate(
          { userId: clientId, status: "ACTIVE", balance: { $gte: amount } },
          {
            $inc: { balance: -amount, lockedBalance: amount },
            $push: {
              transactions: walletTx({
                type: "DEBIT",
                purpose: "LOCKED_ESCROW",
                account: "WALLET",
                amount,
                reference: orderId,
                description: details.title
                  ? `Held in SafePay — ${details.title}`
                  : `Held in SafePay for order ${orderId}`,
                metadata: { orderId, artisanId: details.artisanId },
              }),
            },
            $set: { updatedAt: new Date() },
          },
          { new: true, session },
        );
        if (!wallet) {
          const current = await WalletModel.findOne({ userId: clientId }, { balance: 1, status: 1 })
            .session(session)
            .lean<any>();
          if (!current) throw new BadRequestError("Wallet not found for the user");
          if (current.status !== "ACTIVE") throw new BadRequestError("Your wallet is not active");
          throw new BadRequestError(
            `Insufficient balance. You need ₦${amount.toLocaleString()} but have ₦${(current.balance ?? 0).toLocaleString()} in your Fixserv wallet`,
          );
        }

        await WalletTransactionModel.create(
          [
            {
              orderId,
              userId: clientId,
              artisanId: details.artisanId,
              title: details.title,
              amount,
              status: "LOCKED",
            },
          ],
          { session },
        );
        outcome = { message: "Funds locked successfully", wallet };
      });
      console.log(`🔒 SafePay: ₦${amount} held for order ${orderId}`);
      return outcome!;
    } catch (error: any) {
      console.error("Error locking funds:", error.message);
      if (error instanceof BadRequestError) throw error; // keep "Insufficient balance" etc.
      throw new Error("Failed to lock funds");
    } finally {
      await session.endSession();
    }
  }

  static async releaseFundsToArtisan(
    orderId: string,
    artisanId: string,
    clientId?: string,
  ): Promise<{ released: boolean; artisanAmount?: number; platformFee?: number }> {
    const session = await mongoose.startSession();
    let settled: { clientId: string; total: number; net: number; fee: number } | null = null;

    try {
      await session.withTransaction(async () => {
        settled = null;
        // Claim the escrow: LOCKED → COMPLETED exactly once
        const escrow = await WalletTransactionModel.findOneAndUpdate(
          { orderId, status: "LOCKED" },
          { $set: { status: "COMPLETED", artisanId, releasedAt: new Date() } },
          { new: true, session },
        );
        if (!escrow) {
          const done = await WalletTransactionModel.findOne({ orderId, status: "COMPLETED" }).session(session);
          if (done) return; // already released — fine on retries
          throw new BadRequestError("No SafePay funds held for this order");
        }

        const total = escrow.amount;
        const { fee, net } = artisanShare(total);
        await WalletTransactionModel.updateOne(
          { _id: escrow._id },
          { $set: { artisanAmount: net, platformFee: fee } },
          { session },
        );

        // Client: held money leaves
        const client = await WalletModel.findOneAndUpdate(
          { userId: escrow.userId, lockedBalance: { $gte: total } },
          {
            $inc: { lockedBalance: -total },
            $push: {
              transactions: walletTx({
                type: "DEBIT",
                purpose: "PAYMENT_COMPLETED",
                account: "WALLET",
                amount: total,
                reference: orderId,
                description: escrow.title
                  ? `Paid — ${escrow.title}`
                  : `Payment completed for order ${orderId}`,
                metadata: { orderId, artisanId },
              }),
            },
            $set: { updatedAt: new Date() },
          },
          { new: true, session },
        );
        if (!client) throw new BadRequestError("Client wallet not found or held amount is wrong");

        // Artisan: 95% into EARNINGS
        await WalletModel.updateOne(
          { userId: artisanId },
          {
            $inc: { earningsBalance: net, totalEarned: net },
            $push: {
              transactions: walletTx({
                type: "CREDIT",
                purpose: "PAYMENT_RECEIVED",
                account: "EARNINGS",
                amount: net,
                reference: orderId,
                description: escrow.title ? `Earned — ${escrow.title}` : `Payment for order ${orderId}`,
                metadata: { orderId, platformFee: fee },
              }),
            },
            $set: { updatedAt: new Date() },
            $setOnInsert: {
              role: "ARTISAN",
              balance: 0,
              lockedBalance: 0,
              pendingWithdrawal: 0,
              status: "ACTIVE",
              createdAt: new Date(),
            },
          },
          { upsert: true, session },
        );

        // Fixserv: 5%
        await PlatformWalletService.creditFee(
          { amount: fee, orderId, artisanId, clientId: escrow.userId },
          session,
        );

        settled = { clientId: escrow.userId, total, net, fee };
      });
    } catch (error: any) {
      console.error(`Failed to release funds for order ${orderId}:`, error.message);
      if (error instanceof BadRequestError) throw error;
      throw new BadRequestError("Failed to release funds to artisan");
    } finally {
      await session.endSession();
    }

    if (!settled) return { released: false };
    const s = settled as { clientId: string; total: number; net: number; fee: number };
    console.log(
      `✅ Order ${orderId} settled: total ₦${s.total}, artisan ₦${s.net} (earnings), fee ₦${s.fee}`,
    );

    await publishActivity({
      action: ACTIVITY_ACTIONS.PAYMENT_RELEASED,
      actorId: artisanId,
      actorRole: "ARTISAN",
      targetId: orderId,
      targetType: "ORDER",
      service: "wallet-service",
      metadata: { amount: s.total, artisanAmount: s.net, platformFee: s.fee },
    }).catch(() => undefined);

    // First paid job → the friend who referred either side gets their 150 pts
    for (const [userId, counterpartyId] of [
      [s.clientId, artisanId],
      [artisanId, s.clientId],
    ]) {
      FixpointsService.qualifyReferral(userId, { orderId, counterpartyId }).catch((e) =>
        console.error(`Referral qualification failed for ${userId}:`, e.message),
      );
    }

    return { released: true, artisanAmount: s.net, platformFee: s.fee };
  }

  static async refundFundsToClient(
    orderId: string,
    clientId?: string, // Optional parameter for validation
  ): Promise<{ refunded: boolean; amount?: number }> {
    const session = await mongoose.startSession();
    let refunded: { userId: string; amount: number } | null = null;
    try {
      await session.withTransaction(async () => {
        refunded = null;
        const escrow = await WalletTransactionModel.findOne({ orderId, status: "LOCKED" }).session(session);
        if (!escrow) {
          const done = await WalletTransactionModel.findOne({ orderId, status: "REFUNDED" }).session(session);
          if (done) return; // already refunded
          throw new BadRequestError("No SafePay funds held for this order");
        }
        if (clientId && escrow.userId !== clientId) {
          throw new BadRequestError("Client ID mismatch");
        }

        const claimed = await WalletTransactionModel.findOneAndUpdate(
          { _id: escrow._id, status: "LOCKED" },
          { $set: { status: "REFUNDED", refundedAt: new Date() } },
          { new: true, session },
        );
        if (!claimed) return;

        const wallet = await WalletModel.findOneAndUpdate(
          { userId: escrow.userId, lockedBalance: { $gte: escrow.amount } },
          {
            $inc: { balance: escrow.amount, lockedBalance: -escrow.amount },
            $push: {
              transactions: walletTx({
                type: "CREDIT",
                purpose: "REFUND",
                account: "WALLET",
                amount: escrow.amount,
                reference: orderId,
                description: escrow.title
                  ? `Refund — ${escrow.title}`
                  : `Refund for cancelled/failed order ${orderId}`,
                metadata: { orderId },
              }),
            },
            $set: { updatedAt: new Date() },
          },
          { new: true, session },
        );
        if (!wallet) throw new BadRequestError("Client wallet not found or held amount is wrong");
        refunded = { userId: escrow.userId, amount: escrow.amount };
      });
    } catch (error: any) {
      console.error("Error refunding funds to client:", error.message);
      if (error instanceof BadRequestError) throw error;
      throw new Error("Failed to refund funds to client");
    } finally {
      await session.endSession();
    }

    if (!refunded) return { refunded: false };
    const r = refunded as { userId: string; amount: number };
    console.log(`↩️ SafePay refund ₦${r.amount} → client ${r.userId} (order ${orderId})`);
    return { refunded: true, amount: r.amount };
  }

  static async getWalletBalance(userId: string) {
    const wallet = await WalletModel.findOne({ userId }).lean<any>();
    if (!wallet) {
      throw new BadRequestError("Wallet not found for the user");
    }
    return {
      balance: wallet.balance, // Fixserv wallet
      lockedBalance: wallet.lockedBalance, // held in SafePay for your bookings
      earningsBalance: wallet.earningsBalance ?? 0,
      pendingWithdrawal: wallet.pendingWithdrawal ?? 0,
    };
  }
  static async getTransactionHistory(userId: string) {
    try {
      const transactionHistory = await WalletTransactionModel.findOne({
        userId,
      });
      if (!transactionHistory) {
        throw new BadRequestError("Failed to fetch transaction history");
      }
      return transactionHistory;
    } catch (error) {
      console.error("Error fetching transaction history:", error);
      throw new Error("Failed to fetch transaction history");
    }
  }
  /**
   * Get list of available banks for withdrawal
   */
  static async getBanksList() {
    try {
      return await PaystackService.getBanks();
    } catch (error: any) {
      console.error("Error fetching banks:", error);
      throw new BadRequestError("Failed to fetch banks list");
    }
  }

  /**
   * Resolve account number to get account name
   */
  static async resolveAccountDetails(accountNumber: string, bankCode: string) {
    try {
      const result = await PaystackService.resolveAccountNumber(
        accountNumber,
        bankCode,
      );
      return {
        accountNumber: result.account_number,
        accountName: result.account_name,
        bankId: result.bank_id,
      };
    } catch (error: any) {
      console.error("Error resolving account:", error);
      throw new BadRequestError(
        "Failed to resolve account details. Please check account number and bank code.",
      );
    }
  }

  /**
   * Initiate withdrawal request
   */

  /**
   * Old web endpoint POST /withdrawal/initiate { amount, accountNumber, bankCode }.
   * Now uses the same rules as the app: from EARNINGS, account must be in
   * your name (it is saved as a payout account the first time).
   */
  static async initiateWithdrawal(
    userId: string,
    amount: number,
    accountNumber: string,
    bankCode: string,
    pin?: string,
  ) {
    let account = await PayoutAccountModel.findOne({ userId, bankCode, accountNumber });
    if (!account) {
      await PayoutService.addAccount(userId, { bankCode, accountNumber });
      account = await PayoutAccountModel.findOne({ userId, bankCode, accountNumber });
    }
    return PayoutService.withdraw(userId, { amount, payoutAccountId: account!.id });
  }

  /*
  static async processWithdrawal(withdrawalId: string) {
    try {
      console.log(`Processing withdrawal: ${withdrawalId}`);

      // Step 1: Validate and update withdrawal status
      const withdrawalRequest =
        await this.updateWithdrawalToProcessing(withdrawalId);

      // Step 2: Attempt the transfer
      try {
        const transferResult = await PaystackService.initializeTransfer(
          withdrawalRequest.amount * 100, // Convert to kobo
          withdrawalRequest.recipientCode,
          withdrawalRequest.reason || "Wallet withdrawal",
        );

        // Step 3: Update with transfer details
        await WithdrawalRequestModel.findByIdAndUpdate(withdrawalRequest._id, {
          transferCode: transferResult.transfer_code,
          status: "PROCESSING", // Will be updated to COMPLETED via webhook
        });

        console.log(`Transfer initiated: ${transferResult.transfer_code}`);

        return {
          message: "Withdrawal is being processed",
          transferCode: transferResult.transfer_code,
          reference: withdrawalRequest.reference,
          status: "PROCESSING",
        };
      } catch (transferError: any) {
        console.error("Transfer failed:", transferError);

        // Handle the failure (revert status and refund user)
        await this.handleWithdrawalFailure(
          withdrawalRequest.reference,
          transferError.message || "Transfer failed",
        );

        throw new BadRequestError(
          `Withdrawal failed: ${transferError.message}`,
        );
      }
    } catch (error: any) {
      console.error("Process withdrawal error:", error);
      throw error;
    }
  }
    */
  // Fix processWithdrawal to be cleaner
  static async processWithdrawal(withdrawalId: string) {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const withdrawalRequest = await WithdrawalRequestModel.findOne({
        $or: [{ id: withdrawalId }, { reference: withdrawalId }],
      }).session(session);

      if (!withdrawalRequest) {
        throw new BadRequestError("Withdrawal request not found");
      }

      if (withdrawalRequest.status !== "PENDING") {
        throw new BadRequestError(
          `Withdrawal is ${withdrawalRequest.status.toLowerCase()}, cannot process`,
        );
      }

      // Update to processing within same session
      withdrawalRequest.status = "PROCESSING";
      await withdrawalRequest.save({ session });
      await session.commitTransaction();

      // Make the Paystack transfer OUTSIDE the DB transaction
      // (external API calls should never be inside DB transactions)
      try {
        const transferResult = await PaystackService.initializeTransfer(
          withdrawalRequest.amount * 100,
          withdrawalRequest.recipientCode,
          withdrawalRequest.reason || "Wallet withdrawal",
        );

        // Update transfer code separately after commit
        await WithdrawalRequestModel.findByIdAndUpdate(withdrawalRequest._id, {
          transferCode: transferResult.transfer_code,
        });

        return {
          message: "Withdrawal is being processed",
          transferCode: transferResult.transfer_code,
          reference: withdrawalRequest.reference,
          status: "PROCESSING",
        };
      } catch (transferError: any) {
        // Transfer failed after DB commit — revert via failure handler
        await this.handleWithdrawalFailure(
          withdrawalRequest.reference,
          transferError.message || "Transfer failed",
        );
        throw new BadRequestError(
          `Withdrawal failed: ${transferError.message}`,
        );
      }
    } catch (error: any) {
      if (session.inTransaction()) {
        await session.abortTransaction();
      }
      throw error;
    } finally {
      session.endSession();
    }
  }

  private static async updateWithdrawalToProcessing(withdrawalId: string) {
    const session = await mongoose.startSession();

    try {
      session.startTransaction();

      // Get withdrawal request
      const withdrawalRequest = await WithdrawalRequestModel.findOne({
        $or: [{ id: withdrawalId }, { reference: withdrawalId }],
      }).session(session);

      if (!withdrawalRequest) {
        throw new BadRequestError("Withdrawal request not found");
      }

      if (withdrawalRequest.status !== "PENDING") {
        throw new BadRequestError(
          `Withdrawal is ${withdrawalRequest.status.toLowerCase()}, cannot process`,
        );
      }

      // Update status to processing
      withdrawalRequest.status = "PROCESSING";
      await withdrawalRequest.save({ session });

      await session.commitTransaction();

      return withdrawalRequest;
    } catch (error: any) {
      await session.abortTransaction();
      throw error;
    } finally {
      session.endSession();
    }
  }

  /**
   * Process withdrawal (actually send the money via Paystack)
   * This should be called after any required approvals/verifications
   */
  /*
  static async processWithdrawal(withdrawalId: string) {
    const session = await mongoose.startSession();
    // let isTransactionCommitted = false;
    session.startTransaction();

    try {
      console.log(`Processing withdrawal: ${withdrawalId}`);

      // Get withdrawal request
      const withdrawalRequest = await WithdrawalRequestModel.findOne({
        $or: [{ id: withdrawalId }, { reference: withdrawalId }],
      }).session(session);

      if (!withdrawalRequest) {
        throw new BadRequestError("Withdrawal request not found");
      }

      if (withdrawalRequest.status !== "PENDING") {
        throw new BadRequestError(
          `Withdrawal is ${withdrawalRequest.status.toLowerCase()}, cannot process`
        );
      }

      // Update status to processing
      withdrawalRequest.status = "PROCESSING";
      await withdrawalRequest.save({ session });

      await session.commitTransaction();
      isTransactionCommitted = true;

      // Make the actual transfer via Paystack (outside of DB transaction)
      try {
        const transferResult = await PaystackService.initializeTransfer(
          withdrawalRequest.amount * 100, // Convert to kobo
          withdrawalRequest.recipientCode,
          withdrawalRequest.reason || "Wallet withdrawal"
        );

        // Update withdrawal request with transfer details
        await WithdrawalRequestModel.findByIdAndUpdate(withdrawalRequest._id, {
          transferCode: transferResult.transfer_code,
          status: "PROCESSING", // Will be updated to COMPLETED via webhook
        });

        console.log(`Transfer initiated: ${transferResult.transfer_code}`);

        return {
          message: "Withdrawal is being processed",
          transferCode: transferResult.transfer_code,
          reference: withdrawalRequest.reference,
          status: "PROCESSING",
        };
      } catch (transferError: any) {
        console.error("Transfer failed:", transferError);

        // Revert the withdrawal request status and refund user
        await this.handleWithdrawalFailure(
          withdrawalRequest.reference,
          transferError.message || "Transfer failed"
        );

        throw new BadRequestError(
          `Withdrawal failed: ${transferError.message}`
        );
      }
    } catch (error: any) {
      // await session.abortTransaction();
      if (!isTransactionCommitted) {
        await session.abortTransaction();
      }
      throw error;
    } finally {
      session.endSession();
    }
  }
  */

  /**
   * Paystack transfer outcomes (webhook) — see PayoutService.
   * transferCode is a fallback match for transfers sent before we passed
   * our own reference to Paystack.
   */
  static async handleWithdrawalSuccess(transferReference: string, transferCode?: string) {
    return PayoutService.handleWithdrawalSuccess(transferReference, transferCode);
  }

  static async handleWithdrawalFailure(
    transferReference: string,
    failureReason: string,
    opts: { reversed?: boolean; transferCode?: string } = {},
  ) {
    await PayoutService.handleWithdrawalFailure(transferReference, failureReason, opts);
    if (opts.transferCode && opts.transferCode !== transferReference) {
      await PayoutService.handleWithdrawalFailure(opts.transferCode, failureReason, opts);
    }
  }

  /**
   * Get withdrawal history for a user
   */
  static async getWithdrawalHistory(userId: string, page = 1, limit = 20) {
    try {
      const skip = (page - 1) * limit;

      const withdrawals = await WithdrawalRequestModel.find({ userId })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean();

      const total = await WithdrawalRequestModel.countDocuments({ userId });

      return {
        withdrawals,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      };
    } catch (error: any) {
      console.error("Error fetching withdrawal history:", error);
      throw new BadRequestError("Failed to fetch withdrawal history");
    }
  }

  /**
   * Get pending withdrawals (for admin/processing)
   */
  static async getPendingWithdrawals() {
    try {
      return await WithdrawalRequestModel.find({
        status: { $in: ["PENDING", "PROCESSING"] },
      }).sort({ createdAt: 1 });
    } catch (error: any) {
      console.error("Error fetching pending withdrawals:", error);
      throw new BadRequestError("Failed to fetch pending withdrawals");
    }
  }

  /**
   * Cancel withdrawal (only if still pending)
   */
  static async cancelWithdrawal(userId: string, withdrawalId: string) {
    // const session = await mongoose.startSession();
    // session.startTransaction();

    try {
      const withdrawalRequest = await WithdrawalRequestModel.findOne({
        $or: [{ id: withdrawalId }, { reference: withdrawalId }],
        userId,
      });
      // }).session(session);

      if (!withdrawalRequest) {
        throw new BadRequestError("Withdrawal request not found");
      }

      if (withdrawalRequest.status !== "PENDING") {
        throw new BadRequestError(
          `Cannot cancel ${withdrawalRequest.status.toLowerCase()} withdrawal`,
        );
      }

      // Refund the amount
      // handleWithdrawalFailure manages its own transaction internally
      await this.handleWithdrawalFailure(
        withdrawalRequest.reference,
        "Cancelled by user",
      );

      // await session.commitTransaction();

      return {
        message: "Withdrawal cancelled successfully",
        refundedAmount: withdrawalRequest.amount,
      };
    } catch (error: any) {
      // await session.abortTransaction();
      throw new BadRequestError(error.message || "Failed to cancel withdrawal");
    }
    // finally {
    // session.endSession();
    // }
  }

  // In walletService.ts

  static async manualLockFunds(
    userId: string,
    amount: number,
    password: string,
  ): Promise<{
    message: string;
    lockedBalance: number;
    availableBalance: number;
  }> {
    // Step 1: Verify password via user-management service
    const isValidPassword = await UserManagementClient.verifyPassword(
      userId,
      password,
    );
    if (!isValidPassword) {
      throw new BadRequestError("Incorrect password");
    }

    // Step 2: Perform the lock within a transaction
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const wallet = await WalletModel.findOne({ userId }).session(session);
      if (!wallet) {
        throw new BadRequestError("Wallet not found");
      }

      const availableBalance = wallet.balance - wallet.lockedBalance;
      if (availableBalance < amount) {
        throw new BadRequestError(
          `Insufficient available balance. Available: ₦${availableBalance}`,
        );
      }

      if (amount <= 0) {
        throw new BadRequestError("Amount must be greater than zero");
      }

      const reference = `MANUAL_LOCK_${userId}_${Date.now()}`;

      wallet.balance -= amount; //my fix
      wallet.lockedBalance += amount;
      wallet.transactions.push({
        id: uuidv4(),
        type: "DEBIT",
        purpose: "MANUAL_LOCK",
        amount,
        reference,
        description: `Manual fund lock of ₦${amount}`,
        createdAt: new Date(),
        status: "SUCCESS",
      });
      wallet.updatedAt = new Date();

      await wallet.save({ session });
      await session.commitTransaction();

      return {
        message: `₦${amount} locked successfully`,
        lockedBalance: wallet.lockedBalance,
        // availableBalance: wallet.balance - wallet.lockedBalance,
        availableBalance: wallet.balance,
      };
    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      session.endSession();
    }
  }

  static async manualUnlockFunds(
    userId: string,
    amount: number,
    password: string,
  ): Promise<{
    message: string;
    lockedBalance: number;
    availableBalance: number;
  }> {
    // Step 1: Verify password
    const isValidPassword = await UserManagementClient.verifyPassword(
      userId,
      password,
    );
    if (!isValidPassword) {
      throw new BadRequestError("Incorrect password");
    }

    // Step 2: Perform the unlock
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
      const wallet = await WalletModel.findOne({ userId }).session(session);
      if (!wallet) {
        throw new BadRequestError("Wallet not found");
      }

      if (amount <= 0) {
        throw new BadRequestError("Amount must be greater than zero");
      }

      // Only allow unlocking manually locked funds
      // We track manual locks separately to avoid accidentally unlocking escrow funds
      const manualLockedAmount = await this.getManualLockedAmount(userId);
      if (amount > manualLockedAmount) {
        throw new BadRequestError(
          `Cannot unlock ₦${amount}. You only have ₦${manualLockedAmount} in manually locked funds`,
        );
      }

      const reference = `MANUAL_UNLOCK_${userId}_${Date.now()}`;

      wallet.balance += amount; // my fix

      wallet.lockedBalance -= amount;
      wallet.transactions.push({
        id: uuidv4(),
        type: "CREDIT",
        purpose: "MANUAL_UNLOCK",
        amount,
        reference,
        description: `Manual fund unlock of ₦${amount}`,
        createdAt: new Date(),
        status: "SUCCESS",
      });
      wallet.updatedAt = new Date();

      await wallet.save({ session });
      await session.commitTransaction();

      return {
        message: `₦${amount} unlocked successfully`,
        lockedBalance: wallet.lockedBalance,
        // availableBalance: wallet.balance - wallet.lockedBalance,
        availableBalance: wallet.balance,
      };
    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      session.endSession();
    }
  }

  // Helper to sum only manual locks (not order escrow locks)
  private static async getManualLockedAmount(userId: string): Promise<number> {
    const wallet = await WalletModel.findOne({ userId });
    if (!wallet) return 0;

    return (
      wallet.transactions
        .filter((tx) => tx.purpose === "MANUAL_LOCK" && tx.status === "SUCCESS")
        .reduce((sum, tx) => {
          // Subtract any manual unlocks
          return sum + tx.amount;
        }, 0) -
      wallet.transactions
        .filter(
          (tx) => tx.purpose === "MANUAL_UNLOCK" && tx.status === "SUCCESS",
        )
        .reduce((sum, tx) => sum + tx.amount, 0)
    );
  }

  // Get breakdown of locked funds (manual vs order escrow)
  static async getLockedFundsBreakdown(userId: string): Promise<{
    totalLocked: number;
    manuallyLocked: number;
    orderEscrow: number;
    available: number;
    availableAfterDifference: number;
  }> {
    const wallet = await WalletModel.findOne({ userId });
    if (!wallet) throw new BadRequestError("Wallet not found");

    const manuallyLocked = await this.getManualLockedAmount(userId);
    const totalLocked = wallet.lockedBalance;
    const orderEscrow = totalLocked - manuallyLocked;

    return {
      totalLocked,
      manuallyLocked,
      orderEscrow,
      // available: wallet.balance - totalLocked,
      available: wallet.balance,
      availableAfterDifference: wallet.balance - totalLocked,
    };
  }

  static async monitorTransactions(filters: {
    startDate?: string;
    endDate?: string;
    status?: string;
    purpose?: string;
    page?: number;
    limit?: number;
  }): Promise<any> {
    const page = filters.page || 1;
    const limit = filters.limit || 20;
    const skip = (page - 1) * limit;
    const PLATFORM_FEE = 2000;

    const transactionMatch: any = {};

    if (filters.status) {
      transactionMatch["transactions.status"] = filters.status;
    }
    if (filters.purpose) {
      transactionMatch["transactions.purpose"] = filters.purpose;
    }
    if (filters.startDate || filters.endDate) {
      transactionMatch["transactions.createdAt"] = {};
      if (filters.startDate) {
        transactionMatch["transactions.createdAt"].$gte = new Date(
          filters.startDate,
        );
      }
      if (filters.endDate) {
        transactionMatch["transactions.createdAt"].$lte = new Date(
          filters.endDate,
        );
      }
    }

    const pipeline: any[] = [
      { $unwind: "$transactions" },
      ...(Object.keys(transactionMatch).length > 0
        ? [{ $match: transactionMatch }]
        : []),
      { $sort: { "transactions.createdAt": -1 } },
      {
        $facet: {
          data: [
            { $skip: skip },
            { $limit: limit },
            {
              $project: {
                _id: 0,
                walletUserId: "$userId",
                walletRole: "$role",
                transactionId: "$transactions.id",
                type: "$transactions.type",
                purpose: "$transactions.purpose",
                amount: "$transactions.amount",
                reference: "$transactions.reference",
                description: "$transactions.description",
                status: "$transactions.status",
                createdAt: "$transactions.createdAt",
              },
            },
          ],
          totals: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                totalAmount: { $sum: "$transactions.amount" },
              },
            },
          ],
        },
      },
    ];

    const [result] = await WalletModel.aggregate(pipeline);
    const rawTransactions = result.data || [];
    const total = result.totals[0]?.total || 0;
    const totalAmount = result.totals[0]?.totalAmount || 0;

    // Step 1: Collect order IDs (exclude withdrawal and manual references)
    const orderIds = [
      ...new Set(
        rawTransactions
          .map((t: any) => t.reference)
          .filter(
            (ref: string) =>
              ref &&
              !ref.startsWith("WD_") &&
              !ref.startsWith("MANUAL_LOCK") &&
              !ref.startsWith("MANUAL_UNLOCK"),
          ),
      ),
    ] as string[];

    // Step 2: Fetch orders first
    const orderMap =
      orderIds.length > 0
        ? await OrderClient.getBulkOrderDetails(orderIds)
        : {};

    // console.log("orderMap:", orderMap);

    // Step 3: Collect ALL user IDs from both wallet owners AND order participants
    const walletOwnerIds = rawTransactions.map((t: any) => t.walletUserId);

    const orderParticipantIds = Object.values(orderMap).flatMap((o: any) =>
      [o.clientId, o.artisanId].filter(Boolean),
    );

    // Merge all IDs and deduplicate
    const allUserIds = [
      ...new Set([...walletOwnerIds, ...orderParticipantIds]),
    ] as string[];

    // console.log("Fetching users for IDs:", allUserIds);

    // Step 4: Fetch ALL users in one single call
    const userMap =
      allUserIds.length > 0
        ? await UserManagementClient.getBulkUserDetails(allUserIds)
        : {};

    // console.log("userMap:", userMap);

    // Step 5: Build enriched transactions
    const transactions = rawTransactions.map((t: any) => {
      const order = orderMap[t.reference] || null;
      const walletUser = userMap[t.walletUserId] || null;
      const client = order?.clientId ? userMap[order.clientId] || null : null;
      const artisan = order?.artisanId
        ? userMap[order.artisanId] || null
        : null;

      const isCompletedOrderTx =
        t.purpose === "PAYMENT_COMPLETED" || t.purpose === "PAYMENT_RECEIVED";

      //console.log(
      //  "order:",
      //  order,
      //  "wallet:",
      //  walletUser,
      //  "client:",
      //  client,
      //  "artisan:",
      //  artisan,
      //);

      return {
        transactionId: t.transactionId || t.reference,
        type: t.type,
        purpose: t.purpose,
        amount: t.amount,
        fee: isCompletedOrderTx ? PLATFORM_FEE : 0,
        status: t.status,
        date: t.createdAt,
        description: t.description || "",
        reference: t.reference,

        walletOwner: walletUser
          ? {
              id: t.walletUserId,
              fullName: walletUser.fullName,
              email: walletUser.email,
              role: t.walletRole,
            }
          : {
              id: t.walletUserId,
              fullName: "Unknown",
              email: "",
              role: t.walletRole,
            },

        order: order
          ? {
              orderId: t.reference,
              item: order.item,
              orderStatus: order.status,
              orderAmount: order.price,
            }
          : null,

        client: client
          ? {
              id: order?.clientId,
              fullName: client.fullName,
              email: client.email,
            }
          : null,

        artisan: artisan
          ? {
              id: order?.artisanId,
              fullName: artisan.fullName,
              email: artisan.email,
              businessName: artisan.businessName,
            }
          : null,
      };
    });

    const completedCount = transactions.filter(
      (t: any) => t.purpose === "PAYMENT_COMPLETED",
    ).length;

    return {
      transactions,
      total,
      totalAmount,
      totalFees: completedCount * PLATFORM_FEE,
      pagination: {
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}

/*
  // Simple in-memory cache
const userCache = new Map<string, { user: any; timestamp: number }>();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

static async getUserByEmail(email: string, maxRetries = 3) {
  // Check cache first
  const cached = userCache.get(email);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    console.log(`Returning cached user for ${email}`);
    return cached.user;
  }

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await axios.get(
        `${process.env.USER_MANAGEMENT_URL}/api/admin/users/email/${email}`,
        {
          timeout: 10000,
          headers: {
            'User-Agent': 'WalletService/1.0',
          }
        }
      );

      // Cache the successful response
      userCache.set(email, {
        user: response.data,
        timestamp: Date.now()
      });

      return response.data;
    } catch (error: any) {
      // ... rest of error handling logic from previous example
      console.error(`Attempt ${attempt} - Error fetching user by email:`, {
        status: error.response?.status,
        statusText: error.response?.statusText,
        email: email
      });

      if (error.response?.status === 429) {
        if (attempt < maxRetries) {
          const delayMs = Math.pow(2, attempt) * 1000;
          console.log(`Rate limited. Retrying in ${delayMs}ms...`);
          await new Promise(resolve => setTimeout(resolve, delayMs));
          continue;
        } else {
          throw new Error(`Rate limited after ${maxRetries} attempts. Please try again later.`);
        }
      }

      if (attempt === maxRetries) {
        throw new Error("Failed to fetch user by email after multiple attempts");
      }
    }
  }
}
 */
