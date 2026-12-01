import { UserAggregate } from "../aggregates/userAggregate";

export type UserRole = "CLIENT" | "ARTISAN" | "ADMIN";

export interface IUserRepository {
  // save(user: UserAggregate): Promise<void>;
  save(user: UserAggregate): Promise<UserAggregate>;
  /** role omitted → first profile found (CLIENT, then ARTISAN, then ADMIN) */
  findById(id: string, role?: UserRole): Promise<UserAggregate | null>;
  /** preferredRole omitted → the role the person used last */
  findByEmail(
    email: string,
    preferredRole?: UserRole,
  ): Promise<UserAggregate | null>;
  /** All roles a person has, e.g. ["CLIENT", "ARTISAN"] */
  getRoles(userId: string): Promise<UserRole[]>;
  setLastActiveRole(userId: string, role: UserRole): Promise<void>;
  find(
    role?: string,
    page?: number,
    limit?: number,
  ): Promise<{
    users: UserAggregate[];
    total: number;
  }>;
  // ===== NEW CATEGORY METHODS =====

  /**
   * Find artisans by a single category
   * @param category - Category name (e.g., "PHONES", "TABLETS")
   * @param page - Page number (default: 1)
   * @param limit - Items per page (default: 10)
   * @returns Object with artisans array and total count
   */
  findArtisansByCategory(
    category: string,
    page?: number,
    limit?: number,
  ): Promise<{ artisans: UserAggregate[]; total: number }>;

  /**
   * Find artisans by multiple categories (OR logic)
   * Artisans matching ANY of the provided categories will be returned
   * @param categories - Array of category names
   * @param page - Page number (default: 1)
   * @param limit - Items per page (default: 10)
   * @returns Object with artisans array and total count
   */
  findArtisansByCategories(
    categories: string[],
    page?: number,
    limit?: number,
  ): Promise<{ artisans: UserAggregate[]; total: number }>;

  /**
   * Get all unique categories from all artisans in the system
   * @returns Array of category names (sorted alphabetically)
   */
  getAllCategories(): Promise<string[]>;

  /**
   * Find artisans by both category and location
   * @param category - Category name
   * @param location - Location string (supports partial matching)
   * @param page - Page number (default: 1)
   * @param limit - Items per page (default: 10)
   * @returns Object with artisans array and total count
   */
  findArtisansByCategoryAndLocation(
    category: string,
    location: string,
    page?: number,
    limit?: number,
  ): Promise<{ artisans: UserAggregate[]; total: number }>;

  /**
   * Optional: Find artisans by category with caching
   * This is a performance optimization using Redis
   */
  findArtisansByCategoryWithCache?(
    category: string,
    page?: number,
    limit?: number,
  ): Promise<{ artisans: UserAggregate[]; total: number }>;

  /**
   * Optional: Invalidate category cache
   * Call this when artisan categories are updated
   */
  invalidateCategoryCache?(category?: string): Promise<void>;

  addCertificate(artisanId: string, certificate: any): Promise<void>;
  removeCertificate(artisanId: string, certificateId: string): Promise<void>;
  updateCertificateStatus(
    artisanId: string,
    certificateId: string,
    status: "APPROVED" | "REJECTED",
    adminId: string,
    rejectionReason?: string,
  ): Promise<void>;
  getArtisansWithPendingCertificates(
    page?: number,
    limit?: number,
  ): Promise<{ artisans: UserAggregate[]; total: number }>;
  getAllPendingCertificates(): Promise<
    Array<{
      artisanId: string;
      artisanName: string;
      artisanEmail: string;
      certificates: any[];
    }>
  >;
  getTotalUsers(): Promise<{
    clients: number;
    artisans: number;
    admins: number;
    breakdown: {
      verifiedClients: number;
      verifiedArtisans: number;
      unverifiedClients: number;
      unverifiedArtisans: number;
    };
  }>;
  getActiveArtisans(
    page?: number,
    limit?: number,
    search?: string,
  ): Promise<{
    total: number;
    verified: number;
    unverified: number;
    withServices: number;
    artisans: {
      id: string;
      email: string;
      fullName: string;
      businessName: string;
      location: string;
      rating: number;
      isVerifiedArtisan: boolean;
      isSuspended: boolean;
      createdAt: Date;
      skillSet: string[];
      categories: string[];
    }[];
    pagination: {
      page: number;
      limit: number;
      totalPages: number;
    };
  }>;

  getActiveClients(
    page?: number,
    limit?: number,
    search?: string,
  ): Promise<{
    total: number;
    verified: number;
    unverified: number;
    clients: {
      id: string;
      email: string;
      fullName: string;
      phoneNumber: string;
      profilePicture: string | null;
      isEmailVerified: boolean;
      createdAt: Date;
      lastActiveAt: Date | null;
      deliveryAddress: {
        city: string;
        state: string;
        country: string;
      };
      servicePreferences: string[];
      uploadedProductsCount: number;
    }[];
    pagination: {
      page: number;
      limit: number;
      totalPages: number;
    };
  }>;

  getNewSignups(
    period: "today" | "week" | "month",
    page?: number,
    limit?: number,
  ): Promise<{
    clients: number;
    artisans: number;
    total: number;
    period: string;
    startDate: string;
    endDate: string;
    users: {
      id: string;
      email: string;
      fullName: string;
      role: string;
      phoneNumber: string;
      isEmailVerified: boolean;
      createdAt: Date;
    }[];
    pagination: {
      page: number;
      limit: number;
      totalPages: number;
    };
  }>;

  getManageUsers(
    page: number,
    limit: number,
    role?: "CLIENT" | "ARTISAN",
    search?: string,
  ): Promise<{
    users: {
      id: string;
      fullName: string;
      email: string;
      role: string;
      phoneNumber: string;
      profilePicture: string | null;
      isEmailVerified: boolean;
      lastActiveAt: Date | null;
      joinedAt: Date;
      // enriched below
      lifetimeSpend: number;
      orderCount: number;
      completedOrders: number;
    }[];
    total: number;
    pagination: {
      page: number;
      limit: number;
      totalPages: number;
    };
  }>;

  findSuspendedUsers(
    page: number,
    limit: number,
    role?: "CLIENT" | "ARTISAN",
  ): Promise<{ users: UserAggregate[]; total: number }>;
}
