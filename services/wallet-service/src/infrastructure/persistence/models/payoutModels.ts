import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";

// =====================================================================
// Payout bank accounts ("Payout account" / "Add Payout Bank account")
// Must be in the user's own name. One is the default (Friday auto-withdraw).
// =====================================================================
export interface IPayoutAccount {
  id: string;
  userId: string;
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string; // as returned by the bank (Paystack resolve)
  recipientCode: string; // Paystack transfer recipient
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const PayoutAccountSchema = new mongoose.Schema<IPayoutAccount>(
  {
    id: { type: String, required: true, default: () => uuidv4(), unique: true },
    userId: { type: String, required: true, index: true },
    bankCode: { type: String, required: true },
    bankName: { type: String, required: true },
    accountNumber: { type: String, required: true, match: /^\d{10}$/ },
    accountName: { type: String, required: true },
    recipientCode: { type: String, required: true },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true },
);
// Same account can't be added twice by the same user
PayoutAccountSchema.index({ userId: 1, bankCode: 1, accountNumber: 1 }, { unique: true });

export const PayoutAccountModel = mongoose.model<IPayoutAccount>(
  "PayoutAccount",
  PayoutAccountSchema,
);

// =====================================================================
// Money sent to another Fixserv user ("Send to a person")
// Instant and final. `clientReference` makes retries safe (no double send).
// =====================================================================
export interface IMoneyTransfer {
  id: string;
  senderId: string;
  recipientId: string;
  amount: number;
  from: "EARNINGS" | "WALLET";
  note?: string;
  clientReference: string;
  reference: string;
  createdAt: Date;
}

const MoneyTransferSchema = new mongoose.Schema<IMoneyTransfer>(
  {
    id: { type: String, required: true, default: () => uuidv4(), unique: true },
    senderId: { type: String, required: true },
    recipientId: { type: String, required: true },
    amount: { type: Number, required: true, min: 1 },
    from: { type: String, enum: ["EARNINGS", "WALLET"], required: true },
    note: { type: String, maxlength: 100 },
    clientReference: { type: String, required: true },
    reference: { type: String, required: true, unique: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
MoneyTransferSchema.index({ senderId: 1, clientReference: 1 }, { unique: true });
MoneyTransferSchema.index({ senderId: 1, createdAt: -1 });
MoneyTransferSchema.index({ recipientId: 1, createdAt: -1 });

export const MoneyTransferModel = mongoose.model<IMoneyTransfer>(
  "MoneyTransfer",
  MoneyTransferSchema,
);
