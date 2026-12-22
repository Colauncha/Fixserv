import { Request, Response } from "express";
import { ReviewService } from "../../application/services/reviewService";
import { RatingCalculator } from "../../domain/services/ratingCalculator";
import { Feedback } from "../../domain/entities/feedback";
import { Rating } from "../../domain/value-objects/rating";
import { BadRequestError } from "@fixserv-colauncha/shared";

/*
export class ReviewController {
  constructor(
    private reviewService: ReviewService,
    private ratingCalculator: RatingCalculator,
  ) {}

  async submitReview(req: Request, res: Response) {
    try {
      const {
        orderId,
        artisanId,
        serviceId,
        comment,
        artisanRating,
        serviceRating,
        ratingDimensions,
      } = req.body;

      const review = await this.reviewService.submitReview(
        orderId,
        artisanId,
        req.currentUser!.id,
        serviceId,
        new Feedback(comment),
        new Rating(artisanRating, ratingDimensions),
        new Rating(serviceRating, ratingDimensions),
      );

      res.status(201).json({ data: review.toDto() });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async updateReview(req: Request, res: Response) {
    try {
      let { reviewId } = req.params;
      reviewId = Array.isArray(reviewId) ? reviewId[0] : reviewId;
      const { comment, artisanRating, serviceRating } = req.body;

      const review = await this.reviewService.updateReview(reviewId, {
        comment,
        artisanRating,
        serviceRating,
      });

      if (!review) {
        throw new BadRequestError("Review not found");
      }

      res.status(200).json({
        success: true,
        data: {
          review: review.toDto(),
          serviceQuality: review.serviceQuality(),
        },
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async getArtisanReviews(req: Request, res: Response) {
    try {
      let { artisanId } = req.params;
      let { status } = req.query;

      artisanId = Array.isArray(artisanId) ? artisanId[0] : artisanId;
      status = Array.isArray(status) ? status[0] : status;
      status = status?.toString().trim().toLowerCase();
      const reviews = await this.reviewService.findByArtisan(
        artisanId,
        status as string,
      );

      if (status && status !== "published") {
        throw new BadRequestError("Unsupported status");
      }

      res.status(200).json({
        success: true,
        data: reviews.map((review) => review.toDto()),
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async getServiceReviews(req: Request, res: Response) {
    try {
      const { serviceId } = req.params;
      let { status } = req.query;

      status = Array.isArray(status) ? status[0] : status;
      status = status?.toString().trim().toLowerCase();

      const reviews = await this.reviewService.findByService(
        serviceId,
        status as string,
      );

      if (status && status !== "published") {
        throw new BadRequestError("Unsupported status");
      }
      res.status(200).json({
        success: true,
        data: reviews.map((review) => review.toDto()),
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async getArtisanAverageRating(req: Request, res: Response) {
    try {
      const { artisanId } = req.params;
      const average =
        await this.ratingCalculator.calculateAverageArtisanRating(artisanId);

      res.status(200).json({
        success: true,
        data: { artisanId, averageRating: average },
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async getAllReviews(req: Request, res: Response) {
    try {
      const reviews = await this.reviewService.getAllReviews();

      res.status(200).json({
        success: true,
        data: reviews.map((review) => review.toDto()),
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async getReviewById(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const review = await this.reviewService.getReviewById(id);

      if (!review) {
        throw new BadRequestError("Review not found");
      }

      res.status(200).json({
        success: true,
        data: review.toDto(),
      });
    } catch (error: any) {
      throw new BadRequestError(error.message);
    }
  }

  async getServiceAverageRating(req: Request, res: Response) {
    try {
      const { serviceId } = req.params;
      const average =
        await this.ratingCalculator.calculateAverageServiceRating(serviceId);

      res.status(200).json({
        success: true,
        data: { serviceId, averageRating: average },
      });
    } catch (error: any) {
      throw new BadRequestError(error.message);
    }
  }

  async deleteReview(req: Request, res: Response) {
    try {
      const { reviewId } = req.params;
      const userRole = req.currentUser?.role; // Assuming `req.user` is set by auth middleware
      await this.reviewService.deleteReview(reviewId, userRole);
      // await this.reviewService.deleteReview(reviewId);
      res
        .status(200)
        .json({ success: true, message: "Review deleted successfully" });
    } catch (error: any) {
      throw new BadRequestError(error.message);
    }
  }

  // async publishReview(req: Request, res: Response) {
  //  try {
  //    const { reviewId } = req.params;
  //    const review = await this.reviewService.publishReview(reviewId);
  //
  //    res.status(200).json({
  //      success: true,
  //      data: {
  //        id: review.id,
  //        status: review.status,
  //      },
  //    });
  //  } catch (error) {
  //    res.status(400).json({
  //      success: false,
  //      error: error.message,
  //    });
  //  }
  // }
}
*/
import { getParam, getQuery } from "../../utils/requestHelpers";

export class ReviewController {
  constructor(
    private reviewService: ReviewService,
    private ratingCalculator: RatingCalculator,
  ) {}

  async updateReview(req: Request, res: Response) {
    try {
      // ✅ Clean: Use helper function
      const reviewId = getParam(req, "reviewId");
      const { comment, artisanRating, serviceRating } = req.body;

      const review = await this.reviewService.updateReview(
        reviewId,
        req.currentUser!.id, // only the author can edit
        { comment, artisanRating, serviceRating },
      );

      if (!review) {
        throw new BadRequestError("Review not found");
      }

      res.status(200).json({
        success: true,
        data: {
          review: review.toDto(),
          serviceQuality: review.serviceQuality(),
        },
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async getArtisanReviews(req: Request, res: Response) {
    try {
      // ✅ Clean: Use helper functions
      const artisanId = getParam(req, "artisanId");
      const status = getQuery(req, "status")?.toLowerCase();

      if (status && status !== "published") {
        throw new BadRequestError("Unsupported status");
      }

      const reviews = await this.reviewService.findByArtisan(artisanId, status);

      res.status(200).json({
        success: true,
        data: reviews.map((review) => review.toDto()),
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async getServiceReviews(req: Request, res: Response) {
    try {
      const serviceId = getParam(req, "serviceId");
      const status = getQuery(req, "status")?.toLowerCase();

      if (status && status !== "published") {
        throw new BadRequestError("Unsupported status");
      }

      const reviews = await this.reviewService.findByService(serviceId, status);

      res.status(200).json({
        success: true,
        data: reviews.map((review) => review.toDto()),
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async getArtisanAverageRating(req: Request, res: Response) {
    try {
      const artisanId = getParam(req, "artisanId");
      const average =
        await this.ratingCalculator.calculateAverageArtisanRating(artisanId);

      res.status(200).json({
        success: true,
        data: { artisanId, averageRating: average },
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async getReviewById(req: Request, res: Response) {
    try {
      const id = getParam(req, "id");
      const review = await this.reviewService.getReviewById(id);

      if (!review) {
        throw new BadRequestError("Review not found");
      }

      res.status(200).json({
        success: true,
        data: review.toDto(),
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async getServiceAverageRating(req: Request, res: Response) {
    try {
      const serviceId = getParam(req, "serviceId");
      const average =
        await this.ratingCalculator.calculateAverageServiceRating(serviceId);

      res.status(200).json({
        success: true,
        data: { serviceId, averageRating: average },
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }

  async deleteReview(req: Request, res: Response) {
    try {
      const reviewId = getParam(req, "reviewId");
      await this.reviewService.deleteReview(reviewId, {
        id: req.currentUser!.id,
        role: req.currentUser?.role,
      });

      res.status(200).json({
        success: true,
        message: "Review deleted successfully",
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }
  async submitReview(req: Request, res: Response) {
    try {
      const {
        orderId,
        artisanId,
        serviceId,
        comment,
        artisanRating,
        serviceRating,
        ratingDimensions,
      } = req.body;
      if (!orderId) {
        return res.status(400).json({
          success: false,
          error: "orderId is required",
        });
      }
      const token = req.headers.authorization || "";
      // artisanId / serviceId: optional, taken from the order
      // comment: optional (star rating only is fine)
      // serviceRating: optional, defaults to artisanRating
      const review = await this.reviewService.submitReview(
        orderId,
        artisanId || undefined,
        req.currentUser!.id,
        serviceId || undefined,
        new Feedback(comment),
        new Rating(artisanRating, ratingDimensions, "artisanRating"),
        new Rating(serviceRating ?? artisanRating, ratingDimensions, "serviceRating"),
        token,
      );
      res.status(201).json({ data: review.toDto() });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }
  async getAllReviews(req: Request, res: Response) {
    try {
      const reviews = await this.reviewService.getAllReviews();
      res.status(200).json({
        success: true,
        data: reviews.map((review) => review.toDto()),
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message,
      });
    }
  }
}
