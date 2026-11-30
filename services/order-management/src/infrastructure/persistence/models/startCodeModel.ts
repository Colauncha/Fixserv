import mongoose from "mongoose";

// One 4-digit start code per order. The CLIENT sees it on their booking
// screen; the ARTISAN must type it to start the job/inspection — proves both
// people are physically together. Only the client can ever read it.
const startCodeSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true }, // = orderId
    clientId: { type: String, required: true },
    code: { type: String, required: true },
    failedAttempts: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    usedAt: { type: Date, default: null },
    issuedAt: { type: Date, required: true },
  },
  { versionKey: false },
);

export const StartCodeModel = mongoose.model("OrderStartCode", startCodeSchema);
