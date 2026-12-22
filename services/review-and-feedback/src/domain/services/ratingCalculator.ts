import { ReviewRepository } from "../repository/reviewRepository";

// Averages over ALL published reviews. (It used to average the first page of
// the review list only — 20 reviews — so an artisan with 25 reviews showed the
// average of the latest 20 and a count stuck at 20.)
export class RatingCalculator {
  constructor(private reviewRepository: ReviewRepository) {}

  async calculateAverageArtisanRating(
    artisanId: string,
  ): Promise<{ average: number; count: number }> {
    return this.reviewRepository.ratingSummary("artisanId", artisanId);
  }

  async calculateAverageServiceRating(
    serviceId: string,
  ): Promise<{ average: number; count: number }> {
    return this.reviewRepository.ratingSummary("serviceId", serviceId);
  }
}
