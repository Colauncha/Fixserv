import mongoose from "mongoose";

const artisanSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    userId: { type: String },
    fullName: String,
    businessName: String,
    location: String,
    rating: Number,
    skillSet: {
      type: [String],
    },
    categories: {
      type: [String],
    },
    role: {
      type: String,
      default: "ARTISAN",
    },
    // from service-management ArtisanRatesUpdated: guarantee badge + fee
    offersGuarantee: { type: Boolean, default: false },
    callOutFee: { type: Number, default: 0 },
    // from user-management ArtisanCreated/ArtisanUpdated, cleaned by
    // normaliseSchedule() (utils/businessHours.ts). Missing = default hours.
    businessHours: { type: mongoose.Schema.Types.Mixed, default: undefined },
    // from user-management ArtisanRated
    reviewCount: { type: Number, default: 0 },
  },
  {
    // Indexes are created by ensureSearchIndexes() at startup (src/index.ts),
    // which also drops the old text index first — so no auto-build here.
    autoIndex: false,
  },
);

// Bump the name (v3, v4...) whenever you change the text-index fields/weights;
// ensureSearchIndexes() drops the old one and builds the new one.
export const ARTISAN_TEXT_INDEX = "artisan_text_v2";

// Keyword search: one text index across all searchable fields
artisanSchema.index(
  {
    fullName: "text",
    businessName: "text",
    skillSet: "text",
    categories: "text",
  },
  {
    name: ARTISAN_TEXT_INDEX,
    weights: { fullName: 10, businessName: 8, skillSet: 6, categories: 4 },
  },
);

// Filters + default sort ({ role, rating desc })
artisanSchema.index({ role: 1, rating: -1 });
artisanSchema.index({ location: 1 });
artisanSchema.index({ skillSet: 1 });

export const ArtisanModel = mongoose.model("Search_Artisans", artisanSchema);
