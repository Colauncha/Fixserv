import mongoose from "mongoose";

// Read model of service-management's artisan rates (call-out fee, 7-day
// guarantee), kept in sync by the ArtisanRatesUpdated event.
const artisanRatesSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true }, // = artisanId
    callOutFee: { type: Number, default: 0 },
    offersGuarantee: { type: Boolean, default: false },
    guaranteeDays: { type: Number, default: 0 },
    updatedAt: Date,
  },
  { versionKey: false },
);

export const ArtisanRatesReadModel = mongoose.model(
  "Order_ArtisanRates",
  artisanRatesSchema,
);

// 0 when the artisan doesn't offer a guarantee (or never set rates)
export async function guaranteeDaysFor(artisanId: string): Promise<number> {
  const doc: any = await ArtisanRatesReadModel.findById(artisanId)
    .select("offersGuarantee guaranteeDays")
    .lean();
  return doc?.offersGuarantee ? doc.guaranteeDays || 7 : 0;
}
