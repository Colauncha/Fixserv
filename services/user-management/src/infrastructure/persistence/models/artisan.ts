import mongoose, { Schema } from "mongoose";
import { IArtisan } from "../../../interfaces/IArtisan";
import { v4 as uuidv4 } from "uuid";

// Certificate sub-schema
const certificateSchema = new Schema(
  {
    // SKILL | GOVERNMENT_ID | WORKSHOP_PHOTO | PROOF_OF_ADDRESS (old rows = SKILL)
    kind: {
      type: String,
      enum: ["SKILL", "GOVERNMENT_ID", "WORKSHOP_PHOTO", "PROOF_OF_ADDRESS"],
      default: "SKILL",
    },
    // idType | slot, takenAt, latitude, longitude, distanceM | docType, issuedAt
    meta: { type: Schema.Types.Mixed, default: undefined },
    id: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
    fileUrl: {
      type: String,
      required: true,
    },
    fileType: {
      type: String,
      enum: ["IMAGE", "PDF"],
      required: true,
    },
    uploadedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    status: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED"],
      default: "PENDING",
      required: true,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    reviewedBy: {
      type: String, // Admin ID
      default: null,
    },
    rejectionReason: {
      type: String,
      default: null,
    },
  },
  { _id: false },
);

// "Verify your workshop" — where the artisan repairs things.
// Exact address is private (owner, admin, and clients after booking);
// everyone else sees only "street, LGA" (e.g. "Computer Village, Ikeja").
const workshopSchema = new Schema(
  {
    shopName: String,
    state: String,
    lga: String,
    street: String, // market, plaza or street
    shopNumber: String,
    blockFloor: String,
    landmark: String,
    location: {
      // the pin, GeoJSON [lng, lat] (separate from the live geoLocation)
      type: { type: String, enum: ["Point"] },
      coordinates: { type: [Number] },
    },
    // DRAFT → IN_REVIEW → VERIFIED, or CHANGES_NEEDED when a document is rejected
    status: {
      type: String,
      enum: ["DRAFT", "IN_REVIEW", "CHANGES_NEEDED", "VERIFIED"],
      default: "DRAFT",
    },
    submittedAt: Date,
    verifiedAt: Date,
    locationCheckedAt: Date, // when the shop-front photo was taken at the pin
    updatedAt: Date,
  },
  { _id: false },
);

const artisanSchema = new mongoose.Schema<IArtisan>(
  {
    _id: {
      type: String,
      default: uuidv4,
    },
    email: {
      type: String,
      required: true,
      unique: true,
    },
    fullName: {
      type: String,
      required: true,
    },
    password: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      default: "ARTISAN",
    },
    businessName: String,
    location: String,
    // GPS position of the artisan/workshop (GeoJSON). Used to send job
    // requests to artisans within a radius. Set via PATCH /api/artisan-location.
    // default undefined: an empty {} would break the 2dsphere index.
    geoLocation: {
      type: new Schema(
        {
          type: { type: String, enum: ["Point"], required: true },
          coordinates: { type: [Number], required: true }, // [lng, lat]
        },
        { _id: false },
      ),
      default: undefined,
    },
    rating: {
      type: Number,
      min: 1,
      max: 5,
    },
    reviewCount: {
      type: Number,
      default: 0,
    },
    ratingHistory: [{ rating: Number, reviewCount: Number, updatedAt: Date }],
    skillSet: {
      type: [String],
      default: ["General repair"],
    },
    businessHours: Schema.Types.Mixed,
    categories: [
      {
        name: { type: String, required: true, uppercase: true },
        description: { type: String, default: "" },
        iconUrl: { type: String, default: null },
      },
    ],
    certificates: {
      type: [certificateSchema],
      default: [],
      validate: {
        validator: function (certs: any[]) {
          // 10 skill certificates + ID / workshop documents
          const skills = certs.filter((c) => (c.kind ?? "SKILL") === "SKILL").length;
          return skills <= 10 && certs.length <= 20;
        },
        message: "An artisan can have a maximum of 10 certificates",
      },
    },
    profilePicture: {
      type: String,
      default: null,
    },
    workshop: { type: workshopSchema, default: undefined },
    phoneNumber: {
      type: String,
      required: true,
    },
    // ADD EMAIL VERIFICATION FIELDS
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    emailVerificationToken: {
      type: String,
      default: null,
    },
    // Optional: Add timestamps for verification
    emailVerifiedAt: {
      type: Date,
      default: null,
    },
    lastActiveAt: {
      type: Date,
      default: null,
    },
    isSuspended: {
      type: Boolean,
      default: false,
      index: true, // index so admin can query all suspended accounts fast
    },
    suspendedUntil: {
      type: Date,
      default: null,
    },
    suspensionReason: {
      type: String,
      default: null,
    },
    suspendedBy: {
      type: String, // admin userId
      default: null,
    },
    suspendedAt: {
      type: Date,
      default: null,
    },
  } as any,
  {
    timestamps: true,
    toJSON: {
      transform(doc, ret: any) {
        ret.id = ret._id;
        delete ret._id;

        delete ret.__v;
        if (ret._user) {
          if (ret._user?.password) {
            delete ret._user.password;
          }
        }
      },
    },
    toObject: {
      transform(doc, ret: any) {
        delete ret.password;
      },
    },
  },
);
// Add indexes for performance:
artisanSchema.index({ role: 1, "categories.name": 1 });
artisanSchema.index({ role: 1, "categories.name": 1, location: 1 });

// "Artisans within X km" queries ($geoNear). Docs without geoLocation are
// simply skipped by this index.
artisanSchema.index({ geoLocation: "2dsphere" });

artisanSchema.index({ "certificates.status": 1 });
artisanSchema.index({ "workshop.status": 1 });
artisanSchema.index({
  "certificates.status": 1,
  "certificates.uploadedAt": -1,
});

const ArtisanModel = mongoose.model<IArtisan>("ArtisanModel", artisanSchema);

export { ArtisanModel };
