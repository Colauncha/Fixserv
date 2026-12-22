import { BadRequestError } from "@fixserv-colauncha/shared";
import { v4 as uuidv4 } from "uuid";

import {
  RedisEventBus,
  EventAck,
  publishActivity,
  ACTIVITY_ACTIONS,
} from "@fixserv-colauncha/shared";

import { Review } from "../../domain/entities/review";
import { ReviewRepository } from "../../domain/repository/reviewRepository";
import { Feedback } from "../../domain/entities/feedback";
import { Rating } from "../../domain/value-objects/rating";
import { UserManagementClient } from "../../infrastructure/clients/userManagementClient";
import { ServiceManagementClient } from "../../infrastructure/clients/serviceManagementClient";
import { RatingCalculator } from "../../domain/services/ratingCalculator";

import { ReviewCreatedEvent } from "../../events/reviewEvents";
import { ReviewPublishedEvent } from "../../events/reviewPublishedEvent";
import { clearPublishedCache } from "../../infrastructure/utils/clearPublishedCache";
import { OrderManagementClient } from "../../infrastructure/clients/orderManagementClient";

// Orders created from a job request have no catalogue service:
// order-management stores serviceId = "job-request:<requestId>".
// Those reviews rate the artisan only.
export function isJobRequestService(serviceId?: string): boolean {
  return !serviceId || serviceId.startsWith("job-request:");
}

type RatingInput =
  | number
  | string
  | {
      value: number;
      dimensions?: {
        quality?: number;
        professionalism?: number;
        communication?: number;
        punctuality?: number;
      };
    };

// PATCH body accepts  artisanRating: 4   or   artisanRating: { value: 4, dimensions }
function toRating(input: RatingInput, label: string): Rating {
  if (input !== null && typeof input === "object") {
    return new Rating(input.value, input.dimensions, label);
  }
  return new Rating(input, undefined, label);
}

export class ReviewService {
  private eventBus = RedisEventBus.instance(process.env.REDIS_URL);
  private processingReviews = new Map<string, Promise<EventAck | void>>();
  constructor(
    private reviewRepository: ReviewRepository,
    private ratingCalculator?: RatingCalculator,

    private userManagementClient?: UserManagementClient,
    private serviceManagementClient?: ServiceManagementClient,
    private orderManagementClient?: OrderManagementClient,
  ) {}

  // artisanId / serviceId are optional: they are taken from the order.
  // If the app sends them, they must match the order.
  async submitReview(
    orderId: string,
    artisanId: string | undefined,
    clientId: string,
    serviceId: string | undefined,
    feedback: Feedback,
    artisanRating: Rating,
    serviceRating: Rating,
    token: string,
  ): Promise<Review> {
    const refs = await this.resolveReferences(
      orderId,
      clientId,
      artisanId,
      serviceId,
      token,
    );

    if (await this.reviewRepository.findByOrderId(orderId)) {
      throw new BadRequestError("You have already reviewed this order");
    }

    const review = Review.create(
      uuidv4(),
      orderId,
      refs.artisanId,
      clientId,
      refs.serviceId,
      feedback,
      artisanRating,
      serviceRating,
    );

    try {
      await this.reviewRepository.save(review);
    } catch (err: any) {
      // two submits at the same moment: the unique orderId index catches it
      if (err?.code === 11000) {
        throw new BadRequestError("You have already reviewed this order");
      }
      throw err;
    }

    this.processingReviews.set(
      review.id,
      this.processReview(review).catch((err) =>
        console.error(`Processing failed for review ${review.id}:`, err),
      ),
    );

    return review;
  }

  private async processReview(review: Review): Promise<void> {
    try {
      review.markAsProcessing();
      await this.reviewRepository.save(review);

      const hasComment =
        !!review.feedback?.comment && review.feedback.comment.trim().length > 0;

      const ackPromise = this.waitForProcessingAck(
        review.id,
        ["user-management", "service-management"],
        15000,
      );

      await this.eventBus.publish(
        "review_events",
        new ReviewCreatedEvent({
          reviewId: review.id,
          orderId: review.orderId,
          artisanId: review.artisanId,
          serviceId: review.serviceId,
          clientId: review.clientId,
          artisanRating: review.artisanRating.value,
          serviceRating: review.serviceRating.value,
          hasComment,
          comment: review.feedback?.comment,
        }),
      );
      console.log(`Published ReviewCreatedEvent for ${review.id}`);

      await publishActivity({
        action: ACTIVITY_ACTIONS.REVIEW_SUBMITTED,
        actorId: review.clientId,
        actorRole: "CLIENT",
        targetId: review.id,
        targetType: "REVIEW",
        service: "review-service",
        metadata: {
          orderId: review.orderId,
          artisanId: review.artisanId,
          serviceId: review.serviceId,
          artisanRating: review.artisanRating,
          hasComment,
        },
      });

      const ackResult = await ackPromise;

      if (ackResult.success) {
        review.markAsPublished();
        await this.reviewRepository.save(review);

        await clearPublishedCache(review.artisanId, review.serviceId);

        // The review now counts: push the new average + count to the
        // artisan profile and the service (the only place ratings are written)
        await this.syncRatings(review.artisanId, review.serviceId);

        await this.eventBus.publish(
          "review_events",
          new ReviewPublishedEvent({
            reviewId: review.id,
            orderId: review.orderId,
            artisanId: review.artisanId,
            serviceId: review.serviceId,
            clientId: review.clientId,
            artisanRating: review.artisanRating.value,
            serviceRating: review.serviceRating.value,
            hasComment,
            comment: review.feedback?.comment,
          }),
        );

        await publishActivity({
          action: ACTIVITY_ACTIONS.REVIEW_PUBLISHED,
          actorId: review.clientId,
          actorRole: "CLIENT",
          targetId: review.id,
          targetType: "REVIEW",
          service: "review-service",
          metadata: {
            artisanId: review.artisanId,
            serviceId: review.serviceId,
          },
        });
      } else {
        review.markAsFailed(ackResult.error ?? "Processing failed");
        await this.reviewRepository.save(review);
        // An edited review that failed is no longer published: keep the
        // profile numbers in line with what the average endpoint returns
        await this.syncRatings(review.artisanId, review.serviceId);
      }
    } catch (error: any) {
      review.markAsFailed(error.message);
      await this.reviewRepository.save(review);
      throw error;
    } finally {
      this.processingReviews.delete(review.id);
    }
  }

  // Recalculate from ALL published reviews and save on the artisan profile
  // (user-management) and the service (service-management). Uses their
  // internal-key rating routes. Failures are logged, never thrown: the
  // review itself is already saved.
  async syncRatings(artisanId: string, serviceId: string): Promise<void> {
    if (!this.ratingCalculator) return;

    const tasks: Promise<unknown>[] = [];

    tasks.push(
      this.ratingCalculator
        .calculateAverageArtisanRating(artisanId)
        .then(({ average, count }) =>
          this.userManagementClient?.updateArtisanRating(artisanId, average, count),
        )
        .catch((err) =>
          console.error(`Failed to update artisan ${artisanId} rating: ${err.message}`),
        ),
    );

    if (!isJobRequestService(serviceId)) {
      tasks.push(
        this.ratingCalculator
          .calculateAverageServiceRating(serviceId)
          .then(({ average, count }) =>
            this.serviceManagementClient?.updateServiceRating(serviceId, average, count),
          )
          .catch((err) =>
            console.error(`Failed to update service ${serviceId} rating: ${err.message}`),
          ),
      );
    }

    await Promise.all(tasks);
  }

  private async waitForProcessingAck(
    reviewEventId: string,
    requiredServices: string[],
    timeoutMs = 10000,
  ): Promise<{ success: boolean; error?: string; service?: string }> {
    return new Promise(async (resolve) => {
      const receivedAcks: Record<string, { success: boolean; error?: string }> =
        {};

      const subscription = await this.eventBus.subscribe(
        "event_acks",
        (ack: EventAck) => {
          if (ack.originalEventId !== reviewEventId) return;
          const service = ack.service;
          if (!requiredServices.includes(service)) return;

          receivedAcks[service] = {
            success: ack.status === "processed",
            error: ack.error,
          };

          const allResponded = requiredServices.every(
            (svc) => receivedAcks[svc] !== undefined,
          );

          if (allResponded) {
            subscription.unsubscribe();
            const allSuccessful = requiredServices.every(
              (svc) => receivedAcks[svc].success,
            );

            console.log("Receieved Ack:", ack);
            resolve({
              success: allSuccessful,
              error: allSuccessful
                ? undefined
                : Object.values(receivedAcks).find((r) => !r.success)?.error,
              service: allSuccessful
                ? undefined
                : requiredServices.find((svc) => !receivedAcks[svc].success),
            });
          }
          if (ack.status === "failed") {
            subscription.unsubscribe();
            resolve({
              success: false,
              error: ack.error,
              service,
            });
          }
        },
      );
      setTimeout(() => {
        subscription.unsubscribe();
        const missing = requiredServices.filter((svc) => !receivedAcks[svc]);
        resolve({
          success: false,
          error: `Timeout waiting for servcies: ${missing.join(", ")}`,
          service: missing[0],
        });
      }, timeoutMs);
    });
  }

  // The order decides who and what is reviewed:
  // it must belong to this client and be COMPLETED.
  private async resolveReferences(
    orderId: string,
    clientId: string,
    artisanId: string | undefined,
    serviceId: string | undefined,
    token: string,
  ): Promise<{ artisanId: string; serviceId: string }> {
    if (!this.orderManagementClient) {
      throw new Error("Order service is not configured");
    }
    const order = await this.orderManagementClient.getOrder(orderId, token);

    if (!order.exists) throw new BadRequestError("Order does not exist");
    if (order.clientId !== clientId) {
      throw new BadRequestError("Order does not belong to this client");
    }
    if (artisanId && artisanId !== order.artisanId) {
      throw new BadRequestError("Order was not fulfilled by this artisan");
    }
    if (serviceId && serviceId !== order.serviceId) {
      throw new BadRequestError("Order is not for this service");
    }
    if (!order.isCompleted) {
      throw new BadRequestError("Only completed orders can be reviewed");
    }

    const orderArtisanId = order.artisanId!;
    const orderServiceId = order.serviceId!;

    const [artisan, service] = await Promise.all([
      this.userManagementClient?.getArtisan(orderArtisanId),
      isJobRequestService(orderServiceId)
        ? Promise.resolve({ exists: true }) // no catalogue service to check
        : this.serviceManagementClient?.getService(orderServiceId),
    ]);

    if (!artisan?.exists) throw new BadRequestError("Artisan does not exist");
    if (!service?.exists) throw new BadRequestError("Service does not exist");

    return { artisanId: orderArtisanId, serviceId: orderServiceId };
  }

  async getArtisanAverageRating(artisanId: string) {
    return await this.ratingCalculator?.calculateAverageArtisanRating(
      artisanId,
    );
  }

  async getServiceAverageRating(serviceId: string) {
    return await this.ratingCalculator?.calculateAverageServiceRating(
      serviceId,
    );
  }

  // Only the client who wrote the review can edit it
  async updateReview(
    reviewId: string,
    clientId: string,
    update: {
      comment?: string;
      artisanRating?: RatingInput;
      serviceRating?: RatingInput;
    },
  ): Promise<Review> {
    const review = await this.reviewRepository.findById(reviewId);
    if (!review || review.clientId !== clientId) {
      throw new BadRequestError("Review not found");
    }

    const newArtisanRating =
      update.artisanRating !== undefined
        ? toRating(update.artisanRating, "artisanRating")
        : undefined;
    const newServiceRating =
      update.serviceRating !== undefined
        ? toRating(update.serviceRating, "serviceRating")
        : undefined;
    const newFeedback =
      update.comment !== undefined ? new Feedback(update.comment) : undefined;

    review.updateContent(newFeedback, newArtisanRating, newServiceRating);

    await this.reviewRepository.update(review);

    await this.processReview(review);

    return review;
  }

  // ADMIN: any review. CLIENT: only their own, and only while pending/flagged.
  async deleteReview(
    id: string,
    user: { id: string; role?: string },
  ): Promise<void> {
    const review = await this.reviewRepository.findById(id);
    const isAdmin = user.role === "ADMIN";
    if (!review || (!isAdmin && review.clientId !== user.id)) {
      throw new BadRequestError("Review not found");
    }

    if (!review.canBeDeleted(user.role)) {
      throw new BadRequestError(
        "Only pending or flagged reviews can be deleted",
      );
    }

    const wasPublished = review.status === "published";
    await this.reviewRepository.delete(id);

    // A published review counted in the averages: recalculate without it
    if (wasPublished) {
      await this.syncRatings(review.artisanId, review.serviceId);
    }
  }

  async findByArtisan(artisanId: string, status?: string) {
    if (status === "published") {
      return await this.reviewRepository.findPublishedByArtisan(artisanId);
    }
    return await this.reviewRepository.findByArtisan(artisanId);
  }

  async findByService(serviceId: string, status?: string) {
    if (status === "published") {
      return await this.reviewRepository.findPublishedByService(serviceId);
    }
    return await this.reviewRepository.findByService(serviceId);
  }

  async getAllReviews(): Promise<Review[]> {
    return await this.reviewRepository.findAll();
  }
  async getReviewById(id: string): Promise<Review | null> {
    const review = await this.reviewRepository.findById(id);
    if (!review) {
      throw new BadRequestError("Review not found");
    }
    return review;
  }
}
