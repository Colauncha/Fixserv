import { EventAck, RedisEventBus } from "@fixserv-colauncha/shared";
import { ServiceRepositoryImpl } from "../../infrastructure/serviceRepositoryImpl";
import { ReviewCreatedEvent } from "../reviewCreatedEvent";
import { ReviewProcessedEvent } from "../reviewProcessedEvent";
import { RatingCalculator } from "../../domain/services/ratingCalculator";
import { ReviewRepositoryClient } from "../../infrastructure/clients/reviewClient";
import { ReviewPublishedEvent } from "../reviewPublishedEvent";

export class ReviewEventsHandler {
  private eventBus = RedisEventBus.instance(process.env.REDIS_URL);
  private serviceRepository = new ServiceRepositoryImpl();
  private reviewRepoClient = new ReviewRepositoryClient();
  private ratingCalculator = new RatingCalculator(this.reviewRepoClient);

  async setupSubscriptions() {
    await this.eventBus.subscribe("review_events", async (evt: any) => {
      switch (evt.eventName) {
        case "ReviewCreated":
          await this.handleReviewCreated(new ReviewCreatedEvent(evt.payload));
          break;
        case "ReviewPublished":
          await this.handleReviewPublished(
            new ReviewPublishedEvent(evt.payload),
          );
          break;
      }
    });

    console.log("Service-Management subscribed to review_events");
  }

  private async handleReviewCreated(event: ReviewCreatedEvent) {
    try {
      // **just acknowledge — no rating update yet**
      await this.eventBus.publish(
        "event_acks",
        new EventAck(event.id, "processed", "service-management"),
      );
      console.log(`service-Management: ACK sent for ReviewCreated ${event.id}`);
    } catch (e: any) {
      await this.eventBus.publish(
        "event_acks",
        new EventAck(event.id, "failed", "service-management", e.message),
      );
    }
  }

  /** 2️⃣ final rating update after review is published 
  private async handleReviewPublished(event: ReviewPublishedEvent) {
    try {
      const avg = await this.ratingCalculator.calculateAverageServiceRating(
        event.payload.serviceId,
      );

      await this.serviceRepository.updateRating(event.payload.serviceId, avg);

      await this.eventBus.publish(
        "event_acks",
        new EventAck(event.payload.reviewId, "processed", "service-management"),
      );
      console.log("Service rating updated");
    } catch (e: any) {
      await this.eventBus.publish(
        "event_acks",
        new EventAck(e.payload.reviewId, "failed", "service-management"),
      );
    }
  }
  */

  // The service rating is now saved by review-and-feedback itself
  // (PATCH /api/service/:serviceId/rating, internal key) right after a
  // review is published or deleted, from ALL published reviews.
  // Recalculating here read only the first page (20) of the review list and
  // overwrote the correct value, so this only logs now.
  private async handleReviewPublished(event: ReviewPublishedEvent) {
    console.log(
      `Service-Management: review ${event.payload.reviewId} published for service ${event.payload.serviceId}`,
    );
  }
}
