import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";

const ServiceSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true, default: uuidv4 },
    artisanId: { type: String, ref: "ArtisanModel", required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    bio: { type: String },
    price: { type: Number, min: 0, required: true },
    estimatedDuration: { type: String, required: true },
    isActive: { type: Boolean, default: true },
    rating: { type: Number, default: 0, min: 0, max: 5, required: true },

    reviewCount: {
      type: Number,
      default: 0,
    },
    ratingHistory: [{ rating: Number, reviewCount: Number, updatedAt: Date }],
    skillSet: {
      type: [String],
      default: ["General repair"],
    },
    // ---- mobile "Services and rates" ----
    pricingType: {
      type: String,
      enum: ["STARTING_FROM", "QUOTE_AFTER_INSPECTION"],
      default: "STARTING_FROM",
    },
    serviceModes: {
      type: [{ type: String, enum: ["WORKSHOP_DROP_OFF", "HOME_VISIT"] }],
      default: ["WORKSHOP_DROP_OFF"],
    },
    trade: { type: String, uppercase: true, trim: true },
    // lowercase title — groups the same service across artisans
    // (price insights, popular list). Kept in sync on save/update.
    titleKey: { type: String, index: true },
  },
  { timestamps: true },
);

//compound index (e.g. to get active services by rating)
ServiceSchema.index({ isActive: 1, rating: -1 });
ServiceSchema.index({ artisanId: 1, titleKey: 1 });
ServiceSchema.index({ trade: 1, titleKey: 1, isActive: 1 });

const ServiceModel = mongoose.model("ServiceModel", ServiceSchema);

//You're now perfectly indexed for queries like:
//ServiceModel.find({ isActive: true }).sort({ rating: -1 });

export { ServiceModel };
