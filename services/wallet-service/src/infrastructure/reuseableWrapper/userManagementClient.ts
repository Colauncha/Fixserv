import axios from "axios";
import { BadRequestError } from "@fixserv-colauncha/shared";
import { internalServiceKey } from "../../interfaces/http/middlewares/accessGuards";

export interface UserSummary {
  id: string;
  fullName: string;
  email?: string;
  phoneNumber?: string;
  role?: string;
  businessName?: string;
  profilePicture?: string | null;
}

export class UserManagementClient {
  private static baseUrl = process.env.USER_MANAGEMENT_URL;

  static async verifyPassword(
    userId: string,
    password: string,
  ): Promise<boolean> {
    try {
      const response = await axios.post(
        `${this.baseUrl}/verify-password`,
        { userId, password },
        {
          timeout: 10000,
          headers: {
            "X-Internal-Service": "true",
            "X-Service-Name": "wallet-service",
          },
        },
      );
      return response.data.isValid === true;
    } catch (error: any) {
      if (error.response?.status === 404) {
        throw new BadRequestError("User not found");
      }
      console.error("Error verifying password:", error.message);
      throw new BadRequestError("Unable to verify password. Please try again.");
    }
  }

  static async getBulkUserDetails(
    userIds: string[],
  ): Promise<
    Record<
      string,
      { fullName: string; email: string; role: string; businessName?: string }
    >
  > {
    try {
      const uniqueIds = [...new Set(userIds)]; // deduplicate
      const response = await axios.post(
        `${this.baseUrl}/internal/bulk-user-details`,
        { userIds: uniqueIds },
        {
          timeout: 10000,
          headers: { "X-Internal-Service": "true" },
        },
      );
      console.log("user", response.data.data);
      return response.data.data || {};
    } catch (error: any) {
      console.error("Failed to fetch bulk user details:", error.message);
      return {};
    }
  }

  // One user (name is needed for the payout-account name check)
  static async getUser(userId: string): Promise<UserSummary | null> {
    const map = await this.getBulkUserDetails([userId]);
    const user: any = map[userId];
    return user ? { id: userId, ...user } : null;
  }

  // "Send to a person" search: name, phone or email.
  // user-management: POST /api/admin/internal/users/search (internal key only)
  static async searchUsers(q: string, limit = 10): Promise<UserSummary[]> {
    try {
      const response = await axios.post(
        `${this.baseUrl}/internal/users/search`,
        { q, limit },
        {
          timeout: 10000,
          headers: {
            "X-Internal-Service": "true",
            "x-internal-key": internalServiceKey(),
          },
        },
      );
      return response.data?.data ?? [];
    } catch (error: any) {
      console.error("User search failed:", error.response?.data || error.message);
      throw new BadRequestError("Could not search users right now. Please try again.");
    }
  }
}
