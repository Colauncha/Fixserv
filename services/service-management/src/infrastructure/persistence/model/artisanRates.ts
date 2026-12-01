import mongoose from "mongoose";

const artisanRatesSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true }, // = artisanId
    callOutFee: { type: Number, default: 0, min: 0 },
    offersGuarantee: { type: Boolean, default: false },
    updatedAt: { type: Date, required: true },
  },
  { versionKey: false },
);

artisanRatesSchema.index({ callOutFee: 1 });

export const ArtisanRatesModel = mongoose.model("ArtisanRates", artisanRatesSchema);
