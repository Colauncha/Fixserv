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
    skillSet: {
      type: [String],
      default: ["General repair"],
    },
    // Synced from service-management (ServiceCreated/ServiceUpdated).
    // Missing on services synced before these existed → treated as
    // STARTING_FROM / any mode.
    pricingType: { type: String }, // STARTING_FROM | QUOTE_AFTER_INSPECTION
    serviceModes: { type: [String], default: undefined }, // WORKSHOP_DROP_OFF | HOME_VISIT
    trade: { type: String },
  },
  { timestamps: true },
);

//compound index (e.g. to get active services by rating)
ServiceSchema.index({ isActive: 1, rating: -1 });

// Keyword search used by OrderService.searchMatchingServices (createDraftOrder).
// Mongoose builds it automatically on startup. Only ONE text index is allowed
// per collection — to change fields/weights, drop this one in Mongo first.
ServiceSchema.index(
  { title: "text", skillSet: "text", description: "text" },
  {
    name: "order_services_text",
    weights: { title: 10, skillSet: 6, description: 3 },
  },
);

const ServiceModel = mongoose.model("Order_Services", ServiceSchema);

//You're now perfectly indexed for queries like:
//ServiceModel.find({ isActive: true }).sort({ rating: -1 });

export { ServiceModel };
