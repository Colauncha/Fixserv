import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";

const ServiceSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true, default: uuidv4 },
    artisanId: { type: String, ref: "Search_Artisans", required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    bio: { type: String },
    price: { type: Number, min: 0, required: true },
    estimatedDuration: { type: String, required: true },
    isActive: { type: Boolean, default: true },
    rating: { type: Number, default: 0, min: 0, max: 5, required: true },
    skillSet: {
      type: [String],
      default: ["General repair"],
    },
    // from service-management: "From ₦X" vs "Quote after inspection",
    // where the artisan fixes it, and the trade
    pricingType: { type: String },
    serviceModes: { type: [String], default: undefined },
    trade: { type: String },
  },
  // Indexes are created by ensureSearchIndexes() at startup (src/index.ts)
  { timestamps: true, autoIndex: false },
);

// Bump the name when you change the text-index fields/weights
export const SERVICE_TEXT_INDEX = "service_text_v2";

// Keyword search across title, description and skills
ServiceSchema.index(
  { title: "text", description: "text", skillSet: "text" },
  {
    name: SERVICE_TEXT_INDEX,
    weights: { title: 10, skillSet: 6, description: 3 },
  },
);

// Filters + default sort
ServiceSchema.index({ isActive: 1, createdAt: -1 });
ServiceSchema.index({ isActive: 1, price: 1 });
ServiceSchema.index({ artisanId: 1 });

const ServiceModel = mongoose.model("Search_Services", ServiceSchema);
export { ServiceModel };
