import mongoose from "mongoose";

const DeviceTokenSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },
    token: { type: String, required: true, unique: true },
    platform: { type: String, enum: ["android", "ios"], required: true },
    isActive: { type: Boolean, default: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

DeviceTokenSchema.index({ userId: 1, isActive: 1 });

export const DeviceTokenModel = mongoose.model(
  "DeviceToken",
  DeviceTokenSchema,
);
