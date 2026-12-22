import mongoose from "mongoose";
import { ArtisanModel } from "./models/artisan";
import { ServiceModel } from "../../modules-from-service-management/serviceModel";
import { normaliseSchedule } from "../utils/businessHours";

// Startup catch-up for the copies search keeps of ratings and business hours.
//
// Normally they arrive by event (ArtisanRated, ServiceRated, ArtisanUpdated),
// but Redis Pub/Sub drops events while this service is down, and copies
// made before those events existed hold old values (ratings stuck at 0, no
// hours). All services share the "fixserv" database, so this reads the
// owners' collections directly (read only) and fixes our copies.
//
// Only updates artisans/services that search already has; it never creates
// them. Safe to run on every start: unchanged docs are not rewritten.
//
// Source collections (keep in step if those models are renamed):
//   user-management    mongoose.model("ArtisanModel")  -> "artisanmodels"
//   service-management mongoose.model("ServiceModel")  -> "servicemodels"
const ARTISAN_SOURCE = "artisanmodels";
const SERVICE_SOURCE = "servicemodels";
const BATCH = 500;

// timestamps:false: only a real change should touch updatedAt (Search_Services
// has timestamps), otherwise every restart would rewrite every service
type Op = { updateOne: { filter: any; update: any; timestamps: false } };

async function flush(model: mongoose.Model<any>, ops: Op[]): Promise<number> {
  if (!ops.length) return 0;
  const res = await model.bulkWrite(ops as any, { ordered: false });
  ops.length = 0;
  return res.modifiedCount ?? 0;
}

async function syncArtisans(db: mongoose.mongo.Db): Promise<number> {
  const cursor = db
    .collection(ARTISAN_SOURCE)
    .find({}, { projection: { rating: 1, reviewCount: 1, businessHours: 1 } });

  const ops: Op[] = [];
  let modified = 0;
  for await (const doc of cursor) {
    const $set: any = {};
    const rating = Number(doc.rating);
    if (Number.isFinite(rating) && rating >= 0 && rating <= 5) $set.rating = rating;
    if (Number.isFinite(Number(doc.reviewCount))) $set.reviewCount = Number(doc.reviewCount);
    const hours = normaliseSchedule(doc.businessHours);
    if (hours) $set.businessHours = hours; // none = default hours in search
    if (!Object.keys($set).length) continue;

    ops.push({ updateOne: { filter: { _id: String(doc._id) }, update: { $set }, timestamps: false } });
    if (ops.length >= BATCH) modified += await flush(ArtisanModel, ops);
  }
  return modified + (await flush(ArtisanModel, ops));
}

async function syncServiceRatings(db: mongoose.mongo.Db): Promise<number> {
  const cursor = db
    .collection(SERVICE_SOURCE)
    .find({}, { projection: { rating: 1 } });

  const ops: Op[] = [];
  let modified = 0;
  for await (const doc of cursor) {
    const rating = Number(doc.rating);
    if (!Number.isFinite(rating) || rating < 0 || rating > 5) continue;
    ops.push({
      updateOne: { filter: { _id: String(doc._id) }, update: { $set: { rating } }, timestamps: false },
    });
    if (ops.length >= BATCH) modified += await flush(ServiceModel, ops);
  }
  return modified + (await flush(ServiceModel, ops));
}

export async function syncFromSources(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB not connected");

  const started = Date.now();
  const [artisans, services] = await Promise.all([
    syncArtisans(db),
    syncServiceRatings(db),
  ]);
  console.log(
    `🔄 Search sync: ${artisans} artisan(s) and ${services} service(s) updated ` +
      `from the source collections (${Date.now() - started}ms)`,
  );
}
