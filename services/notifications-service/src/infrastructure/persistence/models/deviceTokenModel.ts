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

// Switched-off tokens (logout, or FCM said the app was uninstalled) are
// deleted automatically by MongoDB 30 days after they were switched off.
// Active tokens are never touched.
DeviceTokenSchema.index(
  { updatedAt: 1 },
  {
    expireAfterSeconds: 30 * 24 * 60 * 60,
    partialFilterExpression: { isActive: false },
  },
);

export const DeviceTokenModel = mongoose.model(
  "DeviceToken",
  DeviceTokenSchema,
);
