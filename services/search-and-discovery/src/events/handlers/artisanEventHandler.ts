import { RedisEventBus, EventAck } from "@fixserv-colauncha/shared";
import { ArtisanModel } from "../../infrastructure/persistence/models/artisan";
import { normaliseSchedule } from "../../infrastructure/utils/businessHours";

export class ArtisanEventsHandler {
  private eventBus = RedisEventBus.instance(process.env.REDIS_URL);
  private subscriptions: { unsubscribe: () => Promise<void> }[] = [];

  async setupSubscriptions() {
    // Subscribe to artisan_events channel
    const artisanSub = await this.eventBus.subscribe(
      "artisan_events",
      async (event: any) => {
        console.log(
          `[search-and-discovery] Received artisan_events: ${event.eventName}`,
        );
        switch (event.eventName) {
          case "ArtisanCreated":
          case "ArtisanCreatedEvent":
            await this.handleArtisanCreated(event);
            break;
          case "ArtisanUpdated":
            await this.handleArtisanUpdated(event);
            break;
          case "ArtisanRated":
            await this.handleArtisanRated(event);
            break;
          default:
            console.log(
              `[search-and-discovery] Unhandled artisan event: ${event.eventName}`,
            );
        }
      },
    );
    this.subscriptions.push(artisanSub);

    // Also subscribe to user_events to catch artisan registrations
    const userSub = await this.eventBus.subscribe(
      "user_events",
      async (event: any) => {
        console.log(
          `[search-and-discovery] Received user_events: ${event.eventName}`,
        );

        if (
          event.eventName === "UserCreatedEvent" &&
          event.payload?.role === "ARTISAN"
        ) {
          await this.handleUserCreatedForArtisan(event);
        }
      },
    );
    this.subscriptions.push(userSub);

    console.log(
      "Search-And-Discovery: Subscribed to artisan_events and user_events",
    );
  }

  async cleanup() {
    await Promise.all(this.subscriptions.map((sub) => sub.unsubscribe()));
    this.subscriptions = [];
  }

  private async handleArtisanCreated(event: any) {
    try {
      console.log("ArtisanCreated event payload:", event.payload);

      const {
        userId,
        fullName,
        skills,
        businessName,
        location,
        rating,
        categories,
        businessHours,
      } = event.payload;

      const result = await ArtisanModel.findOneAndUpdate(
        { _id: userId },
        {
          $set: {
            _id: userId,
            userId,
            fullName: fullName || "",
            skillSet: skills || [], // payload has "skills", model has "skillSet"
            businessName: businessName || "",
            location: location || "",
            rating: rating || 0,
            categories: categories || [],
            role: "ARTISAN",
            // undefined (not sent) = default hours; Mongoose drops the key
            businessHours: normaliseSchedule(businessHours),
          },
        },
        { upsert: true, new: true },
      );

      /*
      const result = await ArtisanModel.findOneAndUpdate(
        { _id: userId }, // use userId as _id
        {
          _id: userId, // set _id to UUID
          userId, // keep userId field too
          fullName: fullName || "",
          skillSet: skills || [],
          businessName: businessName || "",
          location: location || "",
          rating: rating || 0,
          categories: categories || [],
          role: "ARTISAN",
        },
        { upsert: true, new: true },
      );
      */
      console.log(`✅ Artisan created in service-management DB: ${userId}`, {
        skillSet: result?.skillSet,
        categories: result?.categories,
      });

      await this.eventBus.publish(
        "event_acks",
        new EventAck(event.id, "processed", "service-management"),
      );
    } catch (error: any) {
      console.error("handleArtisanCreated failed:", error.message);
      await this.eventBus.publish(
        "event_acks",
        new EventAck(event.id, "failed", "service-management", error.message),
      );
    }
  }

  private async handleUserCreatedForArtisan(event: any) {
    try {
      if (event.payload.role !== "ARTISAN") return;

      const { userId, fullName, additionalData } = event.payload;

      console.log("UserCreated artisan payload:", {
        userId,
        fullName,
        additionalData,
      });

      await ArtisanModel.findOneAndUpdate(
        { userId },
        {
          $set: {
            userId,
            fullName: fullName || "",
            skillSet: additionalData?.skills || [],
            businessName: additionalData?.businessName || "",
            location: additionalData?.location || "",
            rating: 0,
            categories: additionalData?.categories || [],
          },
        },
        { upsert: true, new: true },
      );

      console.log(`✅ Artisan synced from UserCreatedEvent: ${userId}`);
    } catch (error: any) {
      console.error("handleUserCreatedForArtisan failed:", error.message);
    }
  }

  private async handleArtisanUpdated(event: any) {
    try {
      const {
        userId,
        fullName,
        businessName,
        location,
        skills,
        categories,
        businessHours,
      } = event.payload;
      const updated = await ArtisanModel.findOneAndUpdate(
        { _id: userId },
        {
          $set: {
            fullName,
            businessName,
            location,
            skillSet: skills, // this is what fixes the empty skillSet
            categories,
            // Only sent by the profile update; undefined keeps what we have
            businessHours: normaliseSchedule(businessHours),
            updatedAt: new Date(),
          },
        },
        { upsert: true, new: true }, // upsert in case artisan wasn't synced before
      );
      console.log(`✅ Artisan updated in search-and-discovery DB: ${userId}`, {
        skillSet: updated?.skillSet,
      });
    } catch (error: any) {
      console.error("handleArtisanUpdated failed:", error.message);
    }
  }

  // user-management saved a new average rating (after a review was
  // published or deleted). Feeds the rating filter and "best rated first".
  private async handleArtisanRated(event: any) {
    try {
      const { artisanId, newRating, reviewCount } = event.payload ?? {};
      const rating = Number(newRating);
      if (!artisanId || !Number.isFinite(rating) || rating < 0 || rating > 5) {
        console.warn("ArtisanRated ignored, bad payload:", event.payload);
        return;
      }

      const $set: Record<string, number> = { rating };
      if (Number.isFinite(Number(reviewCount))) {
        $set.reviewCount = Number(reviewCount);
      }
      // No upsert: a rating alone isn't enough to create a search entry.
      // If this event is missed, the startup sync (syncFromSources) fixes it.
      await ArtisanModel.updateOne({ _id: artisanId }, { $set });
      console.log(`✅ Artisan rating synced to search: ${artisanId} -> ${rating}`);
    } catch (error: any) {
      console.error("handleArtisanRated failed:", error.message);
    }
  }
}
