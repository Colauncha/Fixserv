import { AxiosInstance } from "axios";

export class UserManagementClient {
  constructor(private httpClient: AxiosInstance) {}

  async getArtisan(
    artisanId: string,
  ): Promise<{ exists: boolean; rating?: number }> {
    try {
      // ?role=ARTISAN — the same id may also have a CLIENT profile (no rating)
      const response = await this.httpClient.get(
        `/user/${artisanId}?role=ARTISAN`,
      );
      return {
        exists: true,
        rating: response.data.rating,
      };
    } catch (error: any) {
      if (error.response?.status === 404 || error.message === "Resource not found") {
        return { exists: false };
      }
      throw new Error(`Failed to fetch artisan: ${error.message}`);
    }
  }

  async updateArtisanRating(
    artisanId: string,
    newRating: number,
    reviewCount: number,
  ): Promise<void> {
    try {
      await this.httpClient.patch(`/artisan/${artisanId}/rating`, {
        rating: newRating,
        reviewCount,
      });
    } catch (error: any) {
      throw new Error(`Failed to update artisan rating: ${error.message}`);
    }
  }
}
