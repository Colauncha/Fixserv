import mongoose, { Schema } from "mongoose";

const quoteSchema = new Schema(
  {
    id: { type: String, required: true },
    items: [
      {
        _id: false,
        label: { type: String, required: true },
        amount: { type: Number, required: true },
      },
    ],
    duration: { type: String, required: true },
    note: String,
    total: { type: Number, required: true },
    commissionRate: { type: Number, required: true },
    commission: { type: Number, required: true },
    artisanReceives: { type: Number, required: true },
    guaranteeDays: { type: Number, default: 0 },
    sentAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { _id: false },
);

const targetSchema = new Schema(
  {
    artisanId: { type: String, required: true },
    artisanName: String,
    artisanRating: Number,
    serviceId: String,
    distanceKm: { type: Number, required: true },
    status: { type: String, required: true },
    respondedAt: Date,
    quote: { type: quoteSchema, default: undefined },
  },
  { _id: false },
);

const jobRequestSchema = new Schema(
  {
    _id: { type: String, required: true },
    clientId: { type: String, required: true },
    clientName: String,
    product: {
      id: String,
      imageUrl: String,
      description: String,
      objectName: String,
      uploadedAt: Date,
    },
    deviceType: String,
    deviceBrand: String,
    deviceModel: String,
    title: { type: String, required: true },
    description: String,
    serviceMode: {
      type: String,
      enum: ["WORKSHOP_DROP_OFF", "HOME_VISIT"],
      required: true,
    },
    preferredWindow: { start: Date, end: Date },
    budget: Number,
    location: {
      latitude: Number,
      longitude: Number,
      area: String,
    },
    targets: { type: [targetSchema], default: [] },
    status: {
      type: String,
      enum: ["OPEN", "BOOKING", "BOOKED", "CANCELLED", "EXPIRED"],
      default: "OPEN",
    },
    respondBy: { type: Date, required: true },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
    version: { type: Number, required: true, default: 0 },
    acceptedArtisanId: String,
    orderId: String,
    bookingStartedAt: Date,
  },
  { versionKey: false },
);

// Artisan tabs: requests sent to me that are still open
jobRequestSchema.index({ "targets.artisanId": 1, status: 1, createdAt: -1 });
// Client "my requests" + open-request limit
jobRequestSchema.index({ clientId: 1, status: 1, createdAt: -1 });
// Expiry sweeper
jobRequestSchema.index({ status: 1, respondBy: 1 });

export const JobRequestModel = mongoose.model("JobRequest", jobRequestSchema);
