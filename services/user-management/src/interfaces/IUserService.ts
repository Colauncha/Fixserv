import { UserAggregate } from "../domain/aggregates/userAggregate";
import { UserRole } from "../domain/repositories/userRepository";

export interface IUserService {
  registerUser(
    email: string,
    password: string,
    fullName: string,
    role: "CLIENT" | "ARTISAN" | "ADMIN",
    phoneNumber: string,
    referralCode?: string,
    clientData?: {
      deliveryAddress: {
        street: string;
        city: string;
        state: string;
        postalCode: string;
        country: string;
      };
      servicePreferences: string[];
    },
    artisanData?: {
      businessName: string;
      location: string;
      rating: number;
      skillSet: string[];
      businessHours: Record<string, { open: string; close: string }>;
    },
    adminData?: {
      permissions: string[];
    }
  ): Promise<{ user: UserAggregate }>;
}

export interface IAuthService {
  login(
    email: string,
    password: string,
    role?: UserRole
  ): Promise<{ user: UserAggregate; BearerToken: string; roles: UserRole[] }>;

  findUserById(id: string, role?: UserRole): Promise<UserAggregate>;

  addRole(
    userId: string,
    currentRole: UserRole,
    targetRole: UserRole,
    profileData?: any
  ): Promise<{ user: UserAggregate; BearerToken: string; roles: UserRole[] }>;

  switchRole(
    userId: string,
    targetRole: UserRole
  ): Promise<{ user: UserAggregate; BearerToken: string; roles: UserRole[] }>;
}
