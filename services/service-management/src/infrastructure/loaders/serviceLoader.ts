import DataLoader from "dataloader";
import { Service } from "../../domain/entities/service";
import { ServiceModel } from "../persistence/model/service";
import { serviceFromDoc } from "../persistence/serviceMapper";

// Batch function to load many by IDs
const batchGetServices = async (ids: readonly string[]) => {
  const services = await ServiceModel.find({ _id: { $in: ids } }).lean();
  const serviceMap = new Map(services.map((doc) => [String(doc._id), serviceFromDoc(doc)]));
  return ids.map((id) => serviceMap.get(id) || null);
};

// cache: false — this loader is a module-level singleton, so with caching on
// it kept services in memory forever (ratings/edits made elsewhere, e.g. by
// event handlers, were never seen). It still batches lookups within a tick.
export const serviceLoader = new DataLoader<string, Service | null>(
  batchGetServices,
  { cache: false },
);
