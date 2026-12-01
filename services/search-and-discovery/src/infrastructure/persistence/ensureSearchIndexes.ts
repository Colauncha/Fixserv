import { Model } from "mongoose";
import {
  ArtisanModel,
  ARTISAN_TEXT_INDEX,
} from "./models/artisan";
import {
  ServiceModel,
  SERVICE_TEXT_INDEX,
} from "../../modules-from-service-management/serviceModel";

// MongoDB allows only ONE text index per collection. If an older text index
// exists (e.g. the old fullName+businessName one), creating the new one fails,
// so drop any text index whose name isn't the current one first.
async function dropStaleTextIndexes(model: Model<any>, keepName: string) {
  let indexes: any[] = [];
  try {
    indexes = await model.collection.indexes();
  } catch {
    return; // collection doesn't exist yet — nothing to drop
  }

  for (const idx of indexes) {
    const isTextIndex = idx.key && idx.key._fts === "text";
    if (isTextIndex && idx.name !== keepName) {
      console.log(`🧹 Dropping stale text index ${idx.name}`);
      await model.collection.dropIndex(idx.name);
    }
  }
}

// Called once at startup (src/index.ts). createIndexes() is idempotent:
// indexes that already exist are skipped, so restarts are cheap.
export async function ensureSearchIndexes(): Promise<void> {
  await dropStaleTextIndexes(ArtisanModel, ARTISAN_TEXT_INDEX);
  await dropStaleTextIndexes(ServiceModel, SERVICE_TEXT_INDEX);

  await Promise.all([ArtisanModel.createIndexes(), ServiceModel.createIndexes()]);
  console.log("✅ Search indexes ensured");
}
