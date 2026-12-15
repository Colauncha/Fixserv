import { Artisan } from "../../modules-from-other-services/domain/entities/artisan";
import { Service } from "../../domain/entities/service";
import { IArtisanRepository } from "../../domain/repository/artisanRepository";
import { IServiceRepository } from "../../domain/repository/serviceRepository";
import {
  BadRequestError,
  RedisEventBus,
  publishActivity,
  ACTIVITY_ACTIONS,
} from "@fixserv-colauncha/shared";
import { v4 as uuidv4 } from "uuid";
import { ServiceDetails } from "../../domain/value-objects/serviceDetails";

import {
  ServiceCreatedEvent,
  ServiceUpdatedEvent,
  ServiceDeletedEvent,
} from "../../events/serviceEvents";
import { clearServiceCache } from "../../infrastructure/utils/redisUtils";
import { serviceLoader } from "../../infrastructure/loaders/serviceLoader";
import { ServiceRepositoryImpl } from "../../infrastructure/serviceRepositoryImpl";
import { SkillSet } from "../../modules-from-other-services/domain/value-objects/skillSet";
import { IOfferedServiceRepository } from "../../domain/repository/offeredServiceRepository";
import { OfferedService } from "../../domain/entities/offeredService";
import { ArtisanClient } from "../../infrastructure/reuseableWrapper/artisanClient";
import { ServiceUpdates } from "../../domain/repository/serviceRepository";
import {
  normalizeTrade,
  parsePricingType,
  parseServiceModes,
  resolvePrice,
  toTitleKey,
} from "../../domain/value-objects/serviceOptions";
import { serviceToJson } from "../../infrastructure/persistence/serviceMapper";
import { PriceInsightsService } from "./priceInsightsService";

export interface AddServiceInput {
  title: string;
  pricingType?: unknown; // STARTING_FROM (default) | QUOTE_AFTER_INSPECTION
  price?: unknown; // "From ₦15,000" — required for STARTING_FROM
  serviceModes?: unknown; // ["WORKSHOP_DROP_OFF", "HOME_VISIT"]
  trade?: string; // one of the artisan's categories
  description?: string;
  bio?: string;
  estimatedDuration?: string;
  rating?: number;
}

// Artisan categories come back as [{ name }] (or plain strings on old data)
function artisanTradeNames(artisan: any): string[] {
  return (artisan?.categories ?? [])
    .map((c: any) => (typeof c === "string" ? c : c?.name))
    .filter(Boolean)
    .map((n: string) => normalizeTrade(n)!) // same codes as the service's trade
    .filter((code: string) => code !== "GENERAL"); // signup placeholder
}

export class ServiceService {
  private eventBus = RedisEventBus.instance(process.env.REDIS_URL);

  private serviceRepoImpl = new ServiceRepositoryImpl();
  constructor(
    private serviceRepository: IServiceRepository,
    private artisanRepository: IArtisanRepository,
    private offeredServiceRepository: IOfferedServiceRepository,
  ) {}

  // Old positional signature (web app + tests) — delegates to addService
  async createService(
    artisanId: string,
    title: string,
    description: string,
    bio: string,
    price: number,
    estimatedDuration: string,
    rating: number,
  ): Promise<Service> {
    return this.addService(artisanId, {
      title,
      description,
      bio,
      price,
      estimatedDuration,
      rating,
    });
  }

  // "Add a service" sheet. Only title + pricing are required; description,
  // bio and duration get sensible defaults (other services' read models
  // require them).
  async addService(
    artisanId: string,
    input: AddServiceInput,
  ): Promise<Service> {
    const title = String(input.title ?? "").trim();
    if (title.length < 2 || title.length > 80) {
      throw new BadRequestError("Service name must be 2–80 characters");
    }
    const pricingType = parsePricingType(input.pricingType);
    const price = resolvePrice(pricingType, input.price);
    const serviceModes = parseServiceModes(input.serviceModes);
    const trade = normalizeTrade(input.trade);

    // const artisan = await this.artisanRepository.findById(artisanId);
    const artisan = await ArtisanClient.getArtisanById(artisanId);

    if (!artisan || artisan.role !== "ARTISAN") {
      throw new BadRequestError("Invalid artisan ID");
    }

    // The trade must be one the artisan has on their profile ("Your trade")
    const artisanTrades = artisanTradeNames(artisan);
    if (trade && artisanTrades.length > 0 && !artisanTrades.includes(trade)) {
      throw new BadRequestError(
        `Add "${trade}" to your trades first (POST /api/category/my-trades { "trade": "${trade}" })`,
      );
    }

    if (await this.serviceRepository.findByArtisanAndTitle(artisanId, title)) {
      throw new BadRequestError(
        `You already offer "${title}" — edit it instead`,
      );
    }

    // Fetch artisan's skillSet
    const artisanSkillSet =
      // await this.artisanRepository.getArtisanSkillSet(artisanId);
      SkillSet.create(artisan.skillSet);
    if (!artisanSkillSet) {
      throw new BadRequestError("Artisan skillSet not found");
    }

    const service = new Service(
      uuidv4(),
      artisanId,
      new ServiceDetails(
        title,
        input.description?.trim() || title,
        input.bio?.trim() || "",
        price,
        input.estimatedDuration?.trim() || "Varies",
      ),
      true,
      Number(input.rating) || 0,
      artisanSkillSet,
      pricingType,
      serviceModes,
      trade,
    );

    await this.serviceRepository.save(service);
    // // Publish event

    try {
      await this.eventBus.publish(
        "service_events",
        new ServiceCreatedEvent({
          serviceId: service.id,
          artisanId: service.artisanId,
          title: service.details.title,
          description: service.details.description,
          bio: service.details.bio,
          price: service.details.price,
          estimatedDuration: service.details.estimatedDuration,
          skillSet: service.skillSet.toArray(),
          isActive: service.isActive,
          rating: service.rating,
          pricingType: service.pricingType,
          serviceModes: service.serviceModes,
          trade: service.trade,
        }),
      );
      console.log(`✅ ServiceCreatedEvent published: ${service.id}`);
      await publishActivity({
        action: ACTIVITY_ACTIONS.ARTISAN_SERVICE_CREATED,
        actorId: artisanId,
        actorRole: "ARTISAN",
        targetId: service.id,
        targetType: "SERVICE",
        service: "service-management",
        metadata: { serviceName: service.details.title },
      });
    } catch (eventError: any) {
      console.error(
        "Failed to publish ServiceCreatedEvent:",
        eventError.message,
      );
    }
    //invalidate cache
    await clearServiceCache();
    return service;
  }
  private isValidArtisan(artisan: Artisan): boolean {
    return artisan.role === "ARTISAN";
  }
  async listArtisanServices(artisanId: string): Promise<Service[]> {
    return this.serviceRepository.findByArtisanId(artisanId);
  }

  // "Services you offer" list: each service + "Typical: ₦10k – ₦45k"
  async listArtisanServicesWithInsights(
    artisanId: string,
    insights: PriceInsightsService,
  ) {
    const services = await this.serviceRepository.findByArtisanId(artisanId);
    const ranges = await insights.typicalRanges(
      services.map((s) => s.details.title),
    );
    return services.map((s) => ({
      ...serviceToJson(s),
      typicalRange: ranges.get(toTitleKey(s.details.title)) ?? null,
    }));
  }

  async getServiceById(id: string): Promise<Service> {
    // const service = await this.serviceRepository.findById(id);
    const service = await serviceLoader.load(id);
    if (!service) {
      throw new BadRequestError("Service not found");
    }
    return service;
  }
  async updateService(
    serviceId: string,
    updates: ServiceUpdates,
    callerArtisanId: string,
  ): Promise<Service> {
    if (Object.keys(updates).length === 0) {
      throw new BadRequestError("No update fields provided");
    }

    // Get existing service to validate
    // const existingService = await this.serviceRepository.findById(serviceId);
    const existingService = await serviceLoader.load(serviceId);
    if (!existingService) {
      throw new BadRequestError("Service not found");
    }

    if (existingService.artisanId !== callerArtisanId) {
      throw new BadRequestError(
        "Login as the artisan associated with this service",
      );
    }

    // Pricing is validated as a pair: switching to "Quote after inspection"
    // clears the price; a fixed price must stay > 0.
    if (updates.pricingType !== undefined || updates.price !== undefined) {
      const pricingType = parsePricingType(
        updates.pricingType ?? existingService.pricingType,
      );
      updates.pricingType = pricingType;
      updates.price = resolvePrice(
        pricingType,
        updates.price ?? existingService.details.price,
      );
    }
    if (updates.serviceModes !== undefined) {
      updates.serviceModes = parseServiceModes(updates.serviceModes);
    }
    if (updates.trade !== undefined) {
      updates.trade = normalizeTrade(updates.trade);
    }
    if (updates.title !== undefined) {
      const title = String(updates.title).trim();
      if (title.length < 2 || title.length > 80) {
        throw new BadRequestError("Service name must be 2–80 characters");
      }
      const clash = await this.serviceRepository.findByArtisanAndTitle(
        callerArtisanId,
        title,
      );
      if (clash && clash.id !== serviceId) {
        throw new BadRequestError(`You already offer "${title}"`);
      }
      updates.title = title;
    }

    // Apply updates
    await this.serviceRepository.updateService(serviceId, updates);

    //clear in-memory Dataloader cache
    serviceLoader.clear(serviceId);

    // Invalidate external rediscache
    await clearServiceCache();

    //RE-fetch fresh service from DB
    // return serviceLoader.load(serviceId) as Promise<Service>;
    // Fetch directly from DB (bypass DataLoader entirely for post-update fetch)
    const freshService = await this.serviceRepository.findById(serviceId);
    if (!freshService) {
      throw new BadRequestError("Service not found after update");
    }

    // Publish update event
    try {
      await this.eventBus.publish(
        "service_events",
        new ServiceUpdatedEvent({
          serviceId,
          artisanId: callerArtisanId,
          ...updates,
        }),
      );
      console.log(`✅ ServiceUpdatedEvent published: ${serviceId}`);

      await publishActivity({
        action: ACTIVITY_ACTIONS.ARTISAN_SERVICE_UPDATED,
        actorId: callerArtisanId,
        actorRole: "ARTISAN",
        targetId: serviceId,
        targetType: "SERVICE",
        service: "service-management",
      });
    } catch (eventError: any) {
      console.error(
        "Failed to publish ServiceUpdatedEvent:",
        eventError.message,
      );
    }

    // Prime DataLoader with fresh data so subsequent requests in same batch get correct data
    serviceLoader.prime(serviceId, freshService);

    return freshService;
  }

  async getServices(): Promise<Service[]> {
    const services = await this.serviceRepository.getServices();
    if (!services || services.length === 0) {
      throw new BadRequestError("No services found");
    }
    return services;
  }

  // The owning artisan, or an admin (callerRole "ADMIN")
  async deleteService(id: string, callerArtisanId: string, callerRole?: string): Promise<void> {
    // const service = await this.serviceRepository.findById(id);
    const service = await serviceLoader.load(id);
    if (!service) {
      throw new BadRequestError("Service not found");
    }

    if (service.artisanId !== callerArtisanId && callerRole !== "ADMIN") {
      throw new BadRequestError(
        "Only the artisan associated with this service,can delete it",
      );
    }
    // Invalidate cache before deletion
    await clearServiceCache();
    await this.serviceRepository.deleteService(id);
    // Publish delete event
    try {
      await this.eventBus.publish(
        "service_events",
        new ServiceDeletedEvent({
          serviceId: id,
          artisanId: service.artisanId, // the owner, also when an admin deletes
        }),
      );
      console.log(`✅ ServiceDeletedEvent published: ${id}`);
    } catch (eventError: any) {
      console.error(
        "Failed to publish ServiceDeletedEvent:",
        eventError.message,
      );
    }
  }

  async getPaginatedServices(page: number, limit: number): Promise<Service[]> {
    return this.serviceRepository.getPaginatedServices(page, limit);
  }

  async streamServices(): Promise<import("mongoose").Cursor<any>> {
    const cursor = await this.serviceRepoImpl.streamAllServices();
    // Return the cursor directly as a readable stream
    return cursor;
  }

  async offerBaseService(
    artisanId: string,
    baseServiceId: string,
    price: number,
    estimatedDuration: string,
    skillSet?: string[],
  ): Promise<OfferedService> {
    // validate artisan and base service existence (optional)
    const offeredService = new OfferedService(
      uuidv4(),
      artisanId,
      baseServiceId,
      price,
      estimatedDuration,
      0,
      skillSet,
      true,
    );

    await this.offeredServiceRepository.create(offeredService);
    return offeredService;
  }
}
