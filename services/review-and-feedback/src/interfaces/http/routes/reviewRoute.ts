import express from "express";

import { AuthMiddleware } from "@fixserv-colauncha/shared";
import { requireRole } from "../middlewares/accessGuards"; // the shared one lets requests through
import { ReviewController } from "../../controller/reviewController";
import { reviewAndFeedbackRepositoryImpls } from "../../../infrastructure/review-and-feedbackRepositoryImpls";
import { ReviewService } from "../../../application/services/reviewService";
import { RatingCalculator } from "../../../domain/services/ratingCalculator";
import { UserManagementClient } from "../../../infrastructure/clients/userManagementClient";
import { ServiceManagementClient } from "../../../infrastructure/clients/serviceManagementClient";
import { createAxiosClient } from "../axiosClient";
import { OrderManagementClient } from "../../../infrastructure/clients/orderManagementClient";

const router = express.Router();
const reviewRepository = new reviewAndFeedbackRepositoryImpls();
const ratingCalculator = new RatingCalculator(reviewRepository);
const authenticate = new AuthMiddleware();

const userManagementClient = new UserManagementClient(
  createAxiosClient(process.env.USER_MANAGEMENT_URL!),
);

const serviceManagementClient = new ServiceManagementClient(
  createAxiosClient(process.env.SERVICE_MANAGEMENT_URL!),
);

const orderManagementClient = new OrderManagementClient(
  createAxiosClient(process.env.ORDER_MANAGEMENT_URL!),
);

const reviewService = new ReviewService(
  reviewRepository,
  ratingCalculator,
  userManagementClient,
  serviceManagementClient,
  orderManagementClient,
);
const reviewController = new ReviewController(reviewService, ratingCalculator);

/**
 * @openapi
 * /api/reviews/submitReview:
 *   post:
 *     tags: [Write a review]
 *     summary: Rate and review a completed order
 *     description: |
 *       CLIENT token. Only the order's client, once per order, after the order is COMPLETED.
 *
 *       Only **orderId** and **artisanRating** are required. The artisan and service are
 *       taken from the order (if you send artisanId / serviceId they must match it).
 *
 *       The review comes back as `pending` and becomes `published` a few seconds later.
 *       Then it counts in the artisan's rating (and the service's, for catalogue orders;
 *       repair-request orders rate the artisan only).
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [orderId, artisanRating]
 *             properties:
 *               orderId: { type: string, example: "3f2b8c1e-5d4a-4e7b-9c2d-1a0b9e8f7c6d" }
 *               artisanRating: { type: number, minimum: 1, maximum: 5, example: 5, description: Stars for the artisan }
 *               serviceRating: { type: number, minimum: 1, maximum: 5, example: 4, description: "Stars for the service. Defaults to artisanRating." }
 *               comment: { type: string, maxLength: 500, example: "Fixed my screen in an hour. Very professional.", description: Optional }
 *               ratingDimensions: { $ref: '#/components/schemas/RatingDimensions' }
 *               artisanId: { type: string, description: "Optional. Must match the order." }
 *               serviceId: { type: string, description: "Optional. Must match the order." }
 *           examples:
 *             starsOnly:
 *               summary: Stars only
 *               value: { orderId: "3f2b8c1e-5d4a-4e7b-9c2d-1a0b9e8f7c6d", artisanRating: 5 }
 *             full:
 *               summary: With comment and detail stars
 *               value:
 *                 orderId: "3f2b8c1e-5d4a-4e7b-9c2d-1a0b9e8f7c6d"
 *                 artisanRating: 5
 *                 serviceRating: 4
 *                 comment: "Fixed my screen in an hour. Very professional."
 *                 ratingDimensions: { quality: 5, professionalism: 5, communication: 4, punctuality: 5 }
 *     responses:
 *       201:
 *         description: Saved (status pending, published a few seconds later)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data: { $ref: '#/components/schemas/Review' }
 *       400:
 *         description: |
 *           A rule failed, for example:
 *           "orderId is required", "artisanRating must be a number between 1 and 5",
 *           "Only completed orders can be reviewed", "Order does not exist" (unknown or not yours),
 *           "Order was not fulfilled by this artisan", "You have already reviewed this order",
 *           "Feedback comment too long (max 500 characters)"
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post(
  "/submitReview",
  authenticate.protect,
  requireRole("CLIENT"),
  reviewController.submitReview.bind(reviewController),
);

/**
 * @openapi
 * /api/reviews/reviews:
 *   get:
 *     tags: [Read reviews]
 *     summary: Latest reviews (all artisans, any status)
 *     description: CLIENT or ARTISAN token. The 20 newest reviews on the platform, in every status.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Newest first
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data: { type: array, items: { $ref: '#/components/schemas/Review' } }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/reviews",
  authenticate.protect,
  requireRole("ARTISAN", "CLIENT"),
  reviewController.getAllReviews.bind(reviewController),
);

/**
 * @openapi
 * /api/reviews/reviews/{id}:
 *   get:
 *     tags: [Read reviews]
 *     summary: One review
 *     description: CLIENT token.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The review
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data: { $ref: '#/components/schemas/Review' }
 *       400:
 *         description: Review not found
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/reviews/:id",
  authenticate.protect,
  requireRole("CLIENT"),
  reviewController.getReviewById.bind(reviewController),
);

/**
 * @openapi
 * /api/reviews/artisan/{artisanId}:
 *   get:
 *     tags: [Read reviews]
 *     summary: An artisan's reviews
 *     description: |
 *       No login needed. Use `?status=published` for the artisan profile (only live reviews).
 *       Returns the 20 newest. For the star rating and total count use
 *       GET /api/reviews/artisan/{artisanId}/average.
 *     parameters:
 *       - $ref: '#/components/parameters/artisanId'
 *       - $ref: '#/components/parameters/status'
 *     responses:
 *       200:
 *         description: Newest first
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data: { type: array, items: { $ref: '#/components/schemas/Review' } }
 *       400:
 *         description: Unsupported status (only "published" is accepted)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 */
router.get(
  "/artisan/:artisanId",
  reviewController.getArtisanReviews.bind(reviewController),
);

/**
 * @openapi
 * /api/reviews/service/{serviceId}:
 *   get:
 *     tags: [Read reviews]
 *     summary: A service's reviews
 *     description: No login needed. Use `?status=published` to show only live reviews. Returns the 20 newest.
 *     parameters:
 *       - $ref: '#/components/parameters/serviceId'
 *       - $ref: '#/components/parameters/status'
 *     responses:
 *       200:
 *         description: Newest first
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data: { type: array, items: { $ref: '#/components/schemas/Review' } }
 *       400:
 *         description: Unsupported status (only "published" is accepted)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 */
router.get(
  "/service/:serviceId",
  reviewController.getServiceReviews.bind(reviewController),
);

/**
 * @openapi
 * /api/reviews/artisan/{artisanId}/average:
 *   get:
 *     tags: [Ratings]
 *     summary: An artisan's star rating
 *     description: |
 *       CLIENT or ARTISAN token. Average of every published review and how many there are
 *       ("4.2 ★ (25 reviews)"). The same numbers are saved on the artisan profile.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/artisanId'
 *     responses:
 *       200:
 *         description: Rating
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     artisanId: { type: string }
 *                     averageRating: { $ref: '#/components/schemas/RatingSummary' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/artisan/:artisanId/average",
  authenticate.protect,
  requireRole("ARTISAN", "CLIENT"),
  reviewController.getArtisanAverageRating.bind(reviewController),
);

/**
 * @openapi
 * /api/reviews/service/{serviceId}/average:
 *   get:
 *     tags: [Ratings]
 *     summary: A service's star rating
 *     description: CLIENT or ARTISAN token. Average of every published review of this service and how many there are.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/serviceId'
 *     responses:
 *       200:
 *         description: Rating
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     serviceId: { type: string }
 *                     averageRating: { $ref: '#/components/schemas/RatingSummary' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/service/:serviceId/average",
  authenticate.protect,
  requireRole("ARTISAN", "CLIENT"),
  reviewController.getServiceAverageRating.bind(reviewController),
);

/**
 * @openapi
 * /api/reviews/{reviewId}:
 *   patch:
 *     tags: [Write a review]
 *     summary: Edit my review
 *     description: |
 *       CLIENT token, the review's author only, and only once it is published.
 *       Send only what changes. The rating is recalculated; the request takes a few
 *       seconds because it waits until the edited review is published again.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/reviewId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               artisanRating:
 *                 description: "Stars 1 to 5, as a number or { value, dimensions }"
 *                 oneOf:
 *                   - { type: number, minimum: 1, maximum: 5, example: 4 }
 *                   - type: object
 *                     properties:
 *                       value: { type: number, minimum: 1, maximum: 5, example: 4 }
 *                       dimensions: { $ref: '#/components/schemas/RatingDimensions' }
 *               serviceRating:
 *                 description: "Stars 1 to 5, as a number or { value, dimensions }"
 *                 oneOf:
 *                   - { type: number, minimum: 1, maximum: 5, example: 4 }
 *                   - type: object
 *                     properties:
 *                       value: { type: number, minimum: 1, maximum: 5, example: 4 }
 *                       dimensions: { $ref: '#/components/schemas/RatingDimensions' }
 *               comment: { type: string, maxLength: 500, description: 'New comment. "" removes it.' }
 *           example: { artisanRating: 4, comment: "Screen works well a week later." }
 *     responses:
 *       200:
 *         description: Updated
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     review: { $ref: '#/components/schemas/Review' }
 *                     serviceQuality: { type: number, nullable: true, description: "Service quality detail star, if given" }
 *       400:
 *         description: '"Review not found" (unknown or not yours), "Only published reviews can be updated", or a rating error'
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.patch(
  "/:reviewId",
  authenticate.protect,
  requireRole("CLIENT"),
  reviewController.updateReview.bind(reviewController),
);

/**
 * @openapi
 * /api/reviews/{reviewId}:
 *   delete:
 *     tags: [Write a review]
 *     summary: Delete a review
 *     description: |
 *       ADMIN token: any review. CLIENT token: only their own, while it is pending or flagged
 *       (a published review can be edited, not deleted).
 *       Deleting a published review recalculates the artisan's and service's rating.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/reviewId'
 *     responses:
 *       200:
 *         description: Deleted
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: Review deleted successfully }
 *       400:
 *         description: '"Review not found" (unknown or not yours) or "Only pending or flagged reviews can be deleted"'
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.delete(
  "/:reviewId",
  authenticate.protect,
  requireRole("CLIENT", "ADMIN"), // a client: own pending/flagged reviews; admin: any
  reviewController.deleteReview.bind(reviewController),
);
export { router as reviewRouter };
