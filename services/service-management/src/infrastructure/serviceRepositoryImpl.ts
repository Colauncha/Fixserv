import { BadRequestError } from "@fixserv-colauncha/shared";
import { Service } from "../domain/entities/service";
import {
  IServiceRepository,
  ServiceUpdates,
} from "../domain/repository/serviceRepository";
import { toTitleKey } from "../domain/value-objects/serviceOptions";
import { ServiceModel } from "./persistence/model/service";
import { serviceFromDoc } from "./persistence/serviceMapper";
import { redis, connectRedis } from "@fixserv-colauncha/shared";

export class ServiceRepositoryImpl implements IServiceRepository {
  async findByArtisanId(artisanId: string): Promise<Service[]> {
    const docs = await ServiceModel.find({ artisanId }).sort({ createdAt: -1 }).lean();
    return docs.map(serviceFromDoc);
  }

  async findByArtisanAndTitle(artisanId: string, title: string): Promise<Service | null> {
    const doc = await ServiceModel.findOne({ artisanId, titleKey: toTitleKey(title) }).lean();
    return doc ? serviceFromDoc(doc) : null;
  }

  async save(service: Service): Promise<void> {
    await ServiceModel.findOneAndUpdate(
      { _id: service.id },
      {
        _id: service.id,
        artisanId: service.artisanId,
        title: service.details.title,
        titleKey: toTitleKey(service.details.title),
        description: service.details.description,
        bio: service.details.bio,
        price: service.details.price,
        estimatedDuration: service.details.estimatedDuration,
        isActive: service.isActive,
        rating: service.rating,
        skillSet: service.skillSet.toArray(),
        pricingType: service.pricingType,
        serviceModes: service.serviceModes,
        trade: service.trade,
      },
      { upsert: true },
    );
  }

  async findById(id: string): Promise<Service | null> {
    const doc = await ServiceModel.findById(id).lean();
    return doc ? serviceFromDoc(doc) : null;
  }

  async activateService(id: string): Promise<void> {
    await ServiceModel.updateOne({ _id: id }, { isActive: true });
  }

  async deactivateService(id: string): Promise<void> {
    await ServiceModel.updateOne({ _id: id }, { isActive: false });
  }

  async getServices(): Promise<Service[]> {
    const docs = await ServiceModel.find().lean();
    return docs.map(serviceFromDoc);
  }

  async getPaginatedServices(page: number, limit: number): Promise<Service[]> {
    const skip = (page - 1) * limit;
    const cacheKey = `services:page=${page}:limit=${limit}`;
    await connectRedis();
    if (!redis) {
      throw new Error("Not initialized");
    }
    const cachedData = await redis.get(cacheKey);
    if (cachedData) {
      return JSON.parse(cachedData).map(serviceFromDoc);
    }

    const docs = await ServiceModel.find()
      .skip(skip)
      .limit(limit)
      .sort({ createdAt: -1 })
      .lean();

    await redis.set(cacheKey, JSON.stringify(docs), {
      EX: 60 * 5, // Cache for 5 mins
    });
    return docs.map(serviceFromDoc);
  }

  async deleteService(id: string): Promise<void> {
    const result = await ServiceModel.deleteOne({ _id: id });
    if (result.deletedCount === 0) {
      throw new BadRequestError("Service not found");
    }
  }

  async streamAllServices(): Promise<import("mongoose").Cursor<any>> {
    return ServiceModel.find().cursor() as import("mongoose").Cursor<any>;
  }

  async updateService(id: string, updates: ServiceUpdates): Promise<void> {
    const $set: any = {};
    const fields: (keyof ServiceUpdates)[] = [
      "title",
      "description",
      "bio",
      "price",
      "estimatedDuration",
      "isActive",
      "pricingType",
      "serviceModes",
      "trade",
    ];
    for (const field of fields) {
      if (updates[field] !== undefined) $set[field] = updates[field];
    }
    if (updates.title !== undefined) $set.titleKey = toTitleKey(updates.title);

    const update: any = { $set };
    if (updates.rating !== undefined) {
      $set.rating = updates.rating;
      // (fixed: this used to put "$push" INSIDE $set, which Mongo rejects)
      update.$push = {
        ratingHistory: { rating: updates.rating, updatedAt: new Date() },
      };
    }

    try {
      const result = await ServiceModel.updateOne({ _id: id }, update);
      if (result.matchedCount === 0) {
        throw new BadRequestError("Service not found");
      }
    } catch (error: any) {
      if (error instanceof BadRequestError) throw error;
      throw new BadRequestError(`Failed to update service: ${error.message}`);
    }
  }

  async updateRating(
    serviceId: string,
    newRating: number,
    reviewCount: number,
  ): Promise<void> {
    try {
      await ServiceModel.findOneAndUpdate(
        { _id: serviceId },
        {
          $set: { rating: newRating, reviewCount },
          $push: {
            ratingHistory: {
              rating: newRating,
              reviewCount,
              updatedAt: new Date(),
            },
          },
        },
      );
    } catch (error: any) {
      throw new BadRequestError(
        `Failed to update rating for service ${serviceId}: ${error.message}`,
      );
    }
  }

  // One-off at startup: fill titleKey on services created before it existed
  async backfillTitleKeys(): Promise<number> {
    const result = await ServiceModel.updateMany(
      { titleKey: { $exists: false } },
      [{ $set: { titleKey: { $toLower: { $trim: { input: "$title" } } } } }],
    );
    return result.modifiedCount;
  }
}
