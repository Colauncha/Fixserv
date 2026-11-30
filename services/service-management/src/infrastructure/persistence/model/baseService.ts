import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";

const BaseServiceSchema = new mongoose.Schema(
  {
    _id: { type: String, default: uuidv4 },
    title: { type: String, required: true },
    // optional now: catalog chips only need a title + trade
    description: { type: String, default: "" },
    bio: { type: String, default: "" },
    createdBy: { type: String, required: true }, // admin ID or system
    isActive: { type: Boolean, default: true },
    trade: { type: String, uppercase: true, trim: true },
    sortOrder: { type: Number, default: 100 },
  },
  { timestamps: true },
);

BaseServiceSchema.index({ trade: 1, isActive: 1, sortOrder: 1 });

const BaseServiceModel = mongoose.model("BaseServiceModel", BaseServiceSchema);
export { BaseServiceModel };
