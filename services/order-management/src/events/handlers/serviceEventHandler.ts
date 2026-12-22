import { RedisEventBus } from "@fixserv-colauncha/shared";
import { ServiceModel } from "../../modules_from_other_services/infrastructure/persistence/model/serviceModel";
import { ArtisanRatesReadModel } from "../../modules_from_other_services/infrastructure/persistence/model/artisanRatesModel";

export class ServiceEventsHandler {
  private subscriptions: { unsubscribe: () => Promise<void> }[] = [];

  constructor(private eventBus: RedisEventBus) {}

  async setupSubscriptions() {
    const sub = await this.eventBus.subscribe(
      "service_events",
      async (event: any) => {
        console.log(`[order-management] service_events: ${event.eventName}`);

        switch (event.eventName) {
          case "ServiceCreated":
            await this.handleServiceCreated(event);
            break;
          case "ServiceUpdated":
            await this.handleServiceUpdated(event);
            break;
          case "ServiceDeleted":
            await this.handleServiceDeleted(event);
            break;
          case "ArtisanRatesUpdated":
            await this.handleArtisanRatesUpdated(event);
            break;
          case "ServiceRated":
            await this.handleServiceRated(event);
            break;
        }
      },
    );
    this.subscriptions.push(sub);
    console.log("✅ Order-Management subscribed to service_events");
  }

  async cleanup() {
    await Promise.all(this.subscriptions.map((sub) => sub.unsubscribe()));
    this.subscriptions = [];
  }

  private async handleServiceCreated(event: any) {
    try {
      const {
        serviceId,
        artisanId,
        title,
        description,
        bio,
        price,
        estimatedDuration,
        skillSet,
        isActive,
        rating,
        pricingType,
        serviceModes,
        trade,
      } = event.payload;

      await ServiceModel.findOneAndUpdate(
        { _id: serviceId },
        {
          _id: serviceId,
          artisanId,
          title,
          description,
          bio,
          price,
          estimatedDuration,
          skillSet,
          isActive,
          rating,
          pricingType,
          serviceModes,
          trade,
          updatedAt: new Date(),
        },
        { upsert: true, new: true },
      );

      console.log(`✅ Service synced to order-management DB: ${serviceId}`);
    } catch (error: any) {
      console.error("handleServiceCreated failed:", error.message);
    }
  }

  private async handleServiceUpdated(event: any) {
    try {
      const { serviceId, ...updates } = event.payload;

      // Build update object only with provided fields
      const updateFields: any = { updatedAt: new Date() };
      if (updates.title !== undefined) updateFields.title = updates.title;
      if (updates.description !== undefined)
        updateFields.description = updates.description;
      if (updates.bio !== undefined) updateFields.bio = updates.bio;
      if (updates.price !== undefined) updateFields.price = updates.price;
      if (updates.estimatedDuration !== undefined)
        updateFields.estimatedDuration = updates.estimatedDuration;
      if (updates.skillSet !== undefined)
        updateFields.skillSet = updates.skillSet;
      if (updates.isActive !== undefined)
        updateFields.isActive = updates.isActive;
      if (updates.pricingType !== undefined)
        updateFields.pricingType = updates.pricingType;
      if (updates.serviceModes !== undefined)
        updateFields.serviceModes = updates.serviceModes;
      if (updates.trade !== undefined) updateFields.trade = updates.trade;

      await ServiceModel.findOneAndUpdate(
        { _id: serviceId },
        { $set: updateFields },
        { new: true },
      );

      console.log(`✅ Service updated in order-management DB: ${serviceId}`);
    } catch (error: any) {
      console.error("handleServiceUpdated failed:", error.message);
    }
  }

  // service-management saved a new average rating (search sorts by it)
  private async handleServiceRated(event: any) {
    try {
      const { serviceId, newRating } = event.payload ?? {};
      const rating = Number(newRating);
      if (!serviceId || !Number.isFinite(rating) || rating < 0 || rating > 5) {
        console.warn("ServiceRated ignored, bad payload:", event.payload);
        return;
      }
      await ServiceModel.updateOne({ _id: serviceId }, { $set: { rating } });
    } catch (error: any) {
      console.error("handleServiceRated failed:", error.message);
    }
  }

  // Call-out fee / 7-day guarantee (service-management "Services and rates").
  // Quotes snapshot the guarantee from here (JobRequestService).
  private async handleArtisanRatesUpdated(event: any) {
    try {
      const { artisanId, callOutFee, offersGuarantee, guaranteeDays } = event.payload;
      await ArtisanRatesReadModel.updateOne(
        { _id: artisanId },
        { $set: { callOutFee, offersGuarantee, guaranteeDays, updatedAt: new Date() } },
        { upsert: true },
      );
      console.log(`✅ Artisan rates synced to order-management: ${artisanId}`);
    } catch (error: any) {
      console.error("handleArtisanRatesUpdated failed:", error.message);
    }
  }

  private async handleServiceDeleted(event: any) {
    try {
      const { serviceId } = event.payload;

      await ServiceModel.findOneAndDelete({ _id: serviceId });

      console.log(`✅ Service deleted from order-management DB: ${serviceId}`);
    } catch (error: any) {
      console.error("handleServiceDeleted failed:", error.message);
    }
  }
}
