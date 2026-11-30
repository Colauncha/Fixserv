import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";

// SafePay (escrow) record — one per booked order.
// userId = the client whose money is held; artisanId = who it is for.
interface IWalletTransaction {
  orderId: string;
  userId: string;
  artisanId?: string;
  title?: string;
  amount: number;
  status: "LOCKED" | "COMPLETED" | "REFUNDED";
  artisanAmount?: number; // set on release (95%)
  platformFee?: number; // set on release (5%)
  releasedAt?: Date;
  refundedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

// NEW: Withdrawal request interface
export interface IWithdrawalRequest {
  id: string;
  userId: string;
  amount: number;
  recipientCode: string;
  accountNumber: string;
  bankCode: string;
  accountName: string;
  transferCode?: string;
  reference: string;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | "REVERSED";
  reason?: string;
  failureReason?: string;
  // EARNINGS = new flow (earningsBalance → pendingWithdrawal).
  // Missing = old flow (balance → lockedBalance), kept for old in-flight requests.
  source?: "EARNINGS";
  payoutAccountId?: string;
  bankName?: string;
  auto?: boolean; // Friday auto-withdraw
  createdAt: Date;
  updatedAt: Date;
}

// NEW: Withdrawal request schema
const WithdrawalRequestSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      default: () => uuidv4(),
      unique: true,
    },
    userId: { type: String, required: true, index: true },
    amount: {
      type: Number,
      required: true,
      min: [100, "Minimum withdrawal amount is 100 NGN"],
    },
    recipientCode: { type: String, required: true },
    accountNumber: {
      type: String,
      required: true,
      validate: {
        validator: function (v: string) {
          return /^\d{10}$/.test(v);
        },
        message: "Account number must be 10 digits",
      },
    },
    bankCode: { type: String, required: true },
    accountName: { type: String, required: true },
    transferCode: { type: String, index: true }, // Set when transfer is initiated
    reference: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["PENDING", "PROCESSING", "COMPLETED", "FAILED", "REVERSED"],
      default: "PENDING",
      index: true,
    },
    reason: {
      type: String,
      default: "Wallet withdrawal",
    },
    failureReason: { type: String }, // Set if withdrawal fails
    source: { type: String, enum: ["EARNINGS"] },
    payoutAccountId: { type: String },
    bankName: { type: String },
    auto: { type: Boolean, default: false },
  },
  { timestamps: true },
);
WithdrawalRequestSchema.index({ userId: 1, createdAt: -1 });

export const WithdrawalRequestModel = mongoose.model<IWithdrawalRequest>(
  "WithdrawalRequest",
  WithdrawalRequestSchema,
);

const WalletTransactionSchema = new mongoose.Schema<IWalletTransaction>(
  {
    orderId: { type: String, required: true, index: true },
    userId: { type: String, required: true },
    artisanId: { type: String },
    title: { type: String },
    amount: { type: Number, required: true },
    status: {
      type: String,
      enum: ["LOCKED", "COMPLETED", "REFUNDED"],
      required: true,
    },
    artisanAmount: { type: Number },
    platformFee: { type: Number },
    releasedAt: { type: Date },
    refundedAt: { type: Date },
  },
  { timestamps: true },
);
// "In SafePay" list for an artisan
WalletTransactionSchema.index({ artisanId: 1, status: 1, createdAt: -1 });

export const WalletTransactionModel = mongoose.model<IWalletTransaction>(
  "WalletTransactionModel",
  WalletTransactionSchema,
);

export const TRANSACTION_PURPOSES = [
  // SafePay / jobs
  "LOCKED_ESCROW",
  "PAYMENT_COMPLETED",
  "PAYMENT_RECEIVED", // job money released into Earnings
  "REFUND",
  // Withdraw to bank
  "WITHDRAWAL_PENDING",
  "WITHDRAWAL_COMPLETED",
  "WITHDRAWAL_FAILED",
  "WITHDRAWAL_REFUND",
  "WITHDRAWAL_REVERSED",
  // Moving money around
  "EARNINGS_TO_WALLET", // Earnings → own Fixserv wallet
  "TRANSFER_SENT", // to another person
  "TRANSFER_RECEIVED", // from another person
  // Other
  "TOP_UP",
  "ADMIN_CREDIT",
  "ADMIN_DEBIT",
  "BONUS",
  "CASHBACK",
  "FIXPOINTS_REDEMPTION",
  "REFERRAL_BONUS",
  "MANUAL_LOCK",
  "MANUAL_UNLOCK",
] as const;

const TransactionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, default: () => uuidv4() },
    type: { type: String, enum: ["CREDIT", "DEBIT"], required: true },
    purpose: { type: String, enum: TRANSACTION_PURPOSES },
    // Which balance moved: WALLET (Fixserv wallet) or EARNINGS.
    // Old rows have none → treated as WALLET.
    account: { type: String, enum: ["WALLET", "EARNINGS"] },
    amount: { type: Number, required: true },
    reference: { type: String },
    description: { type: String },
    createdAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ["PENDING", "SUCCESS", "FAILED"],
      default: "SUCCESS",
    },
    metadata: {
      // withdrawals
      accountNumber: { type: String },
      accountName: { type: String },
      bankName: { type: String },
      // jobs
      orderId: { type: String },
      artisanId: { type: String },
      platformFee: { type: Number },
      // transfers
      counterpartyId: { type: String },
      counterpartyName: { type: String },
      note: { type: String },
      // general
      source: { type: String }, // 'paystack', 'admin', 'system'
      externalReference: { type: String },
    },
  },
  { _id: false, versionKey: false },
);

const WalletSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, unique: true },
    role: { type: String, enum: ["CLIENT", "ARTISAN"], required: true },
    // Fixserv wallet — spendable on bookings
    balance: {
      type: Number,
      required: true,
      default: 0,
      min: [0, "Balance cannot be negative"],
    },
    transactions: [TransactionSchema],
    status: {
      type: String,
      enum: ["ACTIVE", "SUSPENDED", "CLOSED", "COMPLETED", "FROZEN"],
      default: "ACTIVE",
      // required: true,
    },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
    // Client money held in SafePay for booked jobs (+ manual locks,
    // + old-style pending withdrawals)
    lockedBalance: {
      type: Number,
      default: 0,
      min: [0, "Locked balance cannot be negative"],
    },
    // Artisan earnings (released job money). Withdrawable / movable / sendable.
    earningsBalance: {
      type: Number,
      default: 0,
      min: [0, "Earnings balance cannot be negative"],
    },
    totalEarned: { type: Number, default: 0 },
    // Earnings on their way to the bank (Paystack transfer in flight)
    pendingWithdrawal: {
      type: Number,
      default: 0,
      min: [0, "Pending withdrawal cannot be negative"],
    },
    payoutSettings: {
      autoWithdraw: { type: Boolean, default: true }, // Friday auto-withdraw
      lastAutoPayoutKey: { type: String }, // "YYYY-MM-DD" of the last Friday run
    },
    // NEW: Track withdrawal limits and statistics
    totalWithdrawn: { type: Number, default: 0 },
    totalDeposited: { type: Number, default: 0 },
    withdrawalLimit: {
      daily: { type: Number, default: 500000 }, // 500,000 NGN daily limit
      monthly: { type: Number, default: 2000000 }, // 2,000,000 NGN monthly limit
    },
    lastWithdrawalDate: { type: Date },
    withdrawalCount: {
      daily: { type: Number, default: 0 },
      monthly: { type: Number, default: 0 },
      lastReset: { type: Date, default: Date.now },
    },
    // NEW: Security and verification fields
    isVerified: { type: Boolean, default: false },
    kycLevel: {
      type: String,
      enum: ["NONE", "BASIC", "FULL"],
      default: "NONE",
    },
    pinHash: { type: String }, // Hashed withdrawal PIN
    twoFactorEnabled: { type: Boolean, default: false },
    //Wallet referral
    // walletReferral: WalletReferralFields,
    walletReferral: {
      referralCode: { type: String, index: true }, // The user's referral code
      referredBy: { type: String }, // Who referred this user
      referralRewardsEarned: { type: Number, default: 0 }, // Total referral rewards earned
      hasReceivedSignupBonus: { type: Boolean, default: false },
      hasReceivedVerificationBonus: { type: Boolean, default: false },
    },
  },
  { timestamps: true },
);

// Add static methods
WalletSchema.statics.findByUserId = function (userId: string) {
  return this.findOne({ userId });
};

WalletSchema.statics.getWithdrawalStats = function () {
  return this.aggregate([
    { $match: { status: "ACTIVE" } },
    {
      $group: {
        _id: null,
        totalWallets: { $sum: 1 },
        totalBalance: { $sum: "$balance" },
        totalEarnings: { $sum: "$earningsBalance" },
        totalLocked: { $sum: "$lockedBalance" },
        totalWithdrawn: { $sum: "$totalWithdrawn" },
        totalDeposited: { $sum: "$totalDeposited" },
      },
    },
  ]);
};

export const WalletModel = mongoose.model("WalletModel", WalletSchema);

// Build a wallet transaction row (kept in wallet.transactions)
export function walletTx(input: {
  type: "CREDIT" | "DEBIT";
  purpose: (typeof TRANSACTION_PURPOSES)[number];
  account: "WALLET" | "EARNINGS";
  amount: number;
  reference?: string;
  description?: string;
  status?: "PENDING" | "SUCCESS" | "FAILED";
  metadata?: Record<string, any>;
}) {
  return {
    id: uuidv4(),
    status: "SUCCESS" as const,
    createdAt: new Date(),
    ...input,
  };
}
