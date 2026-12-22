import { Request, Response } from "express";
import { toPublicArtisanJSON } from "../../domain/value-objects/verification";
import {
  redis,
  connectRedis,
  RedisEventBus,
  publishActivity,
  ACTIVITY_ACTIONS,
  BadRequestError,
  NotAuthorizeError,
} from "@fixserv-colauncha/shared";
import { AuthService } from "../../application/services/authService";
import { UserRepositoryImpl } from "../../infrastructure/persistence/userRepositoryImpl";
import { validateUpdateRequest } from "../middlewares/validateUpdateRequest";
import { UserAggregate } from "../../domain/aggregates/userAggregate";
import { DeliveryAddress } from "../../domain/value-objects/deliveryAddress";
import { ServicePreferences } from "../../domain/value-objects/servicePreferences";
import { BusinessHours } from "../../domain/value-objects/businessHours";
import { SkillSet } from "../../domain/value-objects/skillSet";
import { refreshUserCache } from "../../infrastructure/utils/refreshUserCache";
import { Categories } from "../../domain/value-objects/categories";
import { Password } from "../../domain/value-objects/password";
import { ArtisanUpdatedEvent } from "../../events/artisanUpdatedEvent";
import { ArtisanRatedEvent } from "../../events/artisanRatedEvent";
import { ClientModel } from "../../infrastructure/persistence/models/client";
import { ArtisanModel } from "../../infrastructure/persistence/models/artisan";
import { UserRole } from "../../domain/repositories/userRepository";

export class AuthController {
  private eventBus = RedisEventBus.instance(process.env.REDIS_URL);
  private userRepository = new UserRepositoryImpl();

  constructor(private authService: AuthService) {}

  async login(req: Request, res: Response): Promise<void> {
    try {
      // `role` is optional: "CLIENT" | "ARTISAN". Omitted → last used role.
      const { email, password, role } = req.body;
      if (!email || !password) {
        throw new BadRequestError("Email and password are required");
      }
      const { user, BearerToken, roles } = await this.authService.login(
        email,
        password,
        role,
      );

      res.cookie("jwt", BearerToken, {
        httpOnly: true,
        secure: false, // Set to true in production
        sameSite: "none",
        maxAge: 24 * 60 * 60 * 1000, // 1 day
      });

      const response = this.userRepository.toJSON(user);

      // roles      → which profiles this person has, e.g. ["CLIENT","ARTISAN"]
      // activeRole → the profile this token is for
      // The app uses these to show "Switch to Artisan" or "Become an Artisan".
      res.status(200).json({
        data: { response, BearerToken, roles, activeRole: user.role },
      });
    } catch (error: any) {
      console.error("Login failed:", error);
      /*
      if (error.message === "Email not verified") {
        res.status(403).json({
          success: false,
          message: "Please verify your email before logging in",
          code: "EMAIL_NOT_VERIFIED",
        });
      }
      throw new BadRequestError("Invalid credentials");
    }
      */
      if (error.message === "Email not verified") {
        res.status(403).json({
          success: false,
          message: "Please verify your email before logging in",
          code: "EMAIL_NOT_VERIFIED",
        });
      }

      if (error.statusCode) {
        res.status(error.statusCode).json({
          success: false,
          message: error.message,
        });
      }

      res.status(500).json({
        success: false,
        message: "Something went wrong",
      });
    }
  }

  /**
   * POST /add-role   (logged in)
   * body: { role: "ARTISAN" | "CLIENT", ...profile fields }
   *   ARTISAN fields: businessName, location, skills[], businessHours
   *   CLIENT fields:  deliveryAddress{}, servicePreferences[]
   * Creates the second profile with the SAME id (same wallet) and
   * returns a new token for that role.
   */
  async addRole(req: Request, res: Response): Promise<void> {
    try {
      const currentUser = req.currentUser!;
      const { role, ...profileData } = req.body;

      if (role !== "CLIENT" && role !== "ARTISAN") {
        throw new BadRequestError('role must be "CLIENT" or "ARTISAN"');
      }

      const { user, BearerToken, roles } = await this.authService.addRole(
        currentUser.id,
        currentUser.role as UserRole,
        role,
        profileData,
      );

      res.status(201).json({
        success: true,
        message: `${role} profile created`,
        data: {
          response: this.userRepository.toJSON(user),
          BearerToken,
          roles,
          activeRole: user.role,
        },
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Failed to add role",
      });
    }
  }

  /**
   * POST /switch-role   (logged in)
   * body: { role: "ARTISAN" | "CLIENT" }
   * Returns a new token for a role the user already has.
   */
  async switchRole(req: Request, res: Response): Promise<void> {
    try {
      const currentUser = req.currentUser!;
      const { role } = req.body;

      if (role !== "CLIENT" && role !== "ARTISAN") {
        throw new BadRequestError('role must be "CLIENT" or "ARTISAN"');
      }

      const { user, BearerToken, roles } = await this.authService.switchRole(
        currentUser.id,
        role,
      );

      res.status(200).json({
        success: true,
        message: `Switched to ${role}`,
        data: {
          response: this.userRepository.toJSON(user),
          BearerToken,
          roles,
          activeRole: user.role,
        },
      });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({
        success: false,
        message: error.message || "Failed to switch role",
      });
    }
  }

  async logout(req: Request, res: Response): Promise<void> {
    try {
      res.clearCookie("jwt", {
        httpOnly: true,
      });
      res.status(200).json({ message: "Logged out successfull" });
    } catch (error) {
      res.status(400).json({ message: "Logout failed" });
    }
  }
  async findUserById(req: Request, res: Response): Promise<void> {
    try {
      const id = req.params.id;
      // Other services can ask for a specific profile: GET /user/:id?role=ARTISAN
      const role = req.query.role as UserRole | undefined;
      const user: any = await this.authService.findUserById(id, role);
      // Public route: no ID / workshop documents, no exact workshop address
      res.status(200).json(toPublicArtisanJSON(user?.toJSON ? user.toJSON() : user));
    } catch (error) {
      res.status(400).json({ message: "User not found" });
    }
  }

  async findUserByEmail(req: Request, res: Response): Promise<void> {
    try {
      const email = req.params.email;
      const user: any = await this.authService.findUserByEmail(email);
      if (!user) {
        throw new BadRequestError("User not found");
      }
      res.status(200).json(toPublicArtisanJSON(user?.toJSON ? user.toJSON() : user));
    } catch (error: any) {
      res.status(400).json({ message: error.message || "User not found" });
    }
  }

  async getAllUsers(req: Request, res: Response): Promise<void> {
    try {
      const role = req.query.role as string | undefined;
      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 10;

      const { users, total } = await this.authService.getAllUsers(
        role,
        page,
        limit,
      );

      res.status(200).json({
        results: users.length,
        total,
        currentPage: page,
        totalPages: Math.ceil(total / limit),
        users,
      });
    } catch (error: any) {
      throw new BadRequestError(error.message);
    }
  }

  async updateUser(req: Request, res: Response): Promise<void> {
    try {
      const id = req.params.id;
      const updates = req.body;
      const currentUser = req.currentUser!;

      if (currentUser.id !== id) {
        throw new BadRequestError("Unauthorized to update this user");
      }

      // Get the profile for the role in the token (CLIENT or ARTISAN)
      const existingUser = await this.authService.findUserById(
        id,
        currentUser.role as UserRole,
      );
      if (!existingUser) {
        throw new BadRequestError("User not found");
      }

      // Validate updates based on role
      validateUpdateRequest(existingUser.role, updates);

      // Preserve verification state
      const wasEmailVerified = existingUser.isEmailVerified;
      const verifiedAt = existingUser.emailVerifiedAt;

      const wasProfileComplete = existingUser.hasCompletedProfile;

      // Apply updates
      const updatedUser = this.applyUpdates(existingUser, updates);

      //delete password and emailverificationtoken fields

      // Restore verification state
      if (wasEmailVerified) {
        updatedUser.markEmailAsVerified(verifiedAt ?? undefined);
      }

      // ── NEW: Check if profile just became complete ──
      // Only run if not already marked as complete
      if (!wasProfileComplete && updatedUser.isProfileComplete()) {
        try {
          updatedUser.markProfileAsComplete();

          // Emit event → wallet-service picks it up → awards 100 fixpoints
          await this.eventBus.publish("user_events", {
            eventName: "ProfileCompletedEvent",
            payload: {
              userId: updatedUser.id,
              userType: updatedUser.role, // "CLIENT" or "ARTISAN"
              completedAt: new Date(),
            },
          });

          console.log(
            `📢 ProfileCompletedEvent emitted for user ${updatedUser.id}`,
          );

          await publishActivity({
            action: ACTIVITY_ACTIONS.USER_PROFILE_COMPLETED,
            actorId: updatedUser.id,
            actorRole: updatedUser.role as any,
            service: "user-management",
          });
        } catch (profileError: any) {
          // Don't fail the update if event publishing fails
          console.error(
            "failed to emit ProfileCompletedEvent:",
            profileError.message,
          );
        }
      }
      // Save updated user
      await this.userRepository.save(updatedUser);

      //await connectRedis();
      //await refreshUserCache(updatedUser);

      // Invalidate cache after update
      await this.authService.invalidateUserCache(updatedUser.id);
      await this.authService.invalidateEmailCache(updatedUser.email);

      if (updatedUser.role === "ARTISAN") {
        try {
          await this.eventBus.publish(
            "artisan_events",
            new ArtisanUpdatedEvent({
              userId: updatedUser.id,
              fullName: updatedUser.fullName,
              businessName: updatedUser.businessName,
              location: updatedUser.location,
              skills: updatedUser.skills.skills,
              categories: updatedUser.getCategoryNames(),
              businessHours: updatedUser.businessHours.toJSON(),
            }),
          );
          console.log(`✅ ArtisanUpdatedEvent published for ${updatedUser.id}`);
        } catch (eventError: any) {
          // Non-fatal — profile is saved, event publishing failed
          console.error(
            "Failed to publish ArtisanUpdatedEvent:",
            eventError.message,
          );
        }
      }

      // Re-fetch from DB (this will also repopulate cache)
      const freshUser = await this.authService.findUserById(
        updatedUser.id,
        updatedUser.role as UserRole,
      );

      await publishActivity({
        action: ACTIVITY_ACTIONS.USER_PROFILE_UPDATED,
        actorId: updatedUser.id,
        actorRole: updatedUser.role as any,
        service: "user-management",
        metadata: { fieldsUpdated: Object.keys(updates) },
      });

      res.status(200).json(freshUser);
    } catch (error: any) {
      res.status(error instanceof BadRequestError ? 400 : 500).json({
        success: false,
        error: error.message,
      });
    }
  }

  private applyUpdates(user: UserAggregate, updates: any): UserAggregate {
    // Base fields that all users can update
    if (updates.fullName) user.updateFullName(updates.fullName);
    if (updates.phoneNumber) user.updatePhoneNumber(updates.phoneNumber);
    // if (updates.password) user.changePassword(user.password, updates.//password);

    // Role-specific updates
    switch (user.role) {
      case "CLIENT":
        if (updates.deliveryAddress) {
          user.updateDeliveryAddress(
            new DeliveryAddress(
              updates.deliveryAddress.street,
              updates.deliveryAddress.city,
              updates.deliveryAddress.postalCode,
              updates.deliveryAddress.state,
              updates.deliveryAddress.country,
            ),
          );
        }
        if (updates.servicePreferences) {
          user.updateServicePreferences(
            new ServicePreferences(updates.servicePreferences),
          );
        }
        break;

      case "ARTISAN":
        if (updates.businessName) user.updateBusinessName(updates.businessName);
        if (updates.location) user.updateLocation(updates.location);
        if (updates.skillSet) {
          user.updateSkillSet(new SkillSet(updates.skillSet));
        }
        if (updates.businessHours) {
          user.updateBusinessHours(new BusinessHours(updates.businessHours));
        }
        if (updates.categories) {
          user.updateCategories(new Categories(updates.categories));
        }
        break;

      case "ADMIN":
        if (updates.permissions && user.role === "ADMIN") {
          user.updatePermissions(updates.permissions);
        }
        break;
    }

    return user;
  }

  async forgotPassword(req: Request, res: Response) {
    try {
      const { email } = req.body as { email?: string };

      if (!email || !email.trim()) {
        throw new BadRequestError("Provide a valid Email");
      }

      await this.authService.requestPasswordReset(email.toLowerCase());

      res.status(200).json({
        success: true,
        message:
          "If there is an account for that Email, a reset link has been sent.",
      });
    } catch (error: any) {
      throw new BadRequestError(error);
    }
  }

  async resetPassword(req: Request, res: Response) {
    const { token } = req.query;
    const { newPassword } = req.body;

    if (!token || typeof token !== "string") {
      throw new BadRequestError("Reset token is required");
    }
    if (!newPassword || newPassword.length < 6) {
      throw new BadRequestError("Password mst be at least 6 characters");
    }
    try {
      await this.authService.resetPassword(token, newPassword);
      res.status(200).json({ message: "Password reset successful" });
    } catch (error: any) {
      console.error("Reset password failed:", error);
      res
        .status(error.statusCode || 500)
        .json({ message: error.message || "Failed to reset password" });
    }
  }

  async googleLogin(req: Request, res: Response): Promise<void> {
    try {
      const { idToken, role } = req.body;

      if (!idToken) {
        throw new BadRequestError("Missing Google ID token");
      }

      // Validate role if provided
      const validRoles = ["CLIENT", "ARTISAN", "ADMIN"];
      if (role && !validRoles.includes(role)) {
        throw new BadRequestError("Invalid role");
      }

      const { user, BearerToken, isNewUser, roles } =
        await this.authService.loginWithGoogle(idToken, role);

      res.status(200).json({
        success: true,
        message: isNewUser
          ? "Account created successfully"
          : "Login successful",
        data: {
          user: this.userRepository.toJSON(user),
          token: BearerToken,
          isNewUser,
          roles,
          activeRole: user.role,
        },
      });
    } catch (error: any) {
      console.error("Google login error:", error);
      res.status(400).json({
        success: false,
        message: error.message || "Google authentication failed",
      });
    }
  }

  /**
   * Method 2: Get Google Auth URL (for redirect flow)
   */
  async getGoogleAuthUrl(req: Request, res: Response): Promise<void> {
    try {
      const { role } = req.query;

      const authUrl = this.authService.getGoogleAuthUrl(
        role as "CLIENT" | "ARTISAN" | "ADMIN",
      );

      res.status(200).json({
        success: true,
        data: { authUrl },
      });
    } catch (error: any) {
      console.error("Error generating Google auth URL:", error);
      res.status(500).json({
        success: false,
        message: "Failed to generate authentication URL",
      });
    }
  }

  /**
   * Method 3: Handle Google OAuth Callback
   */
  async googleCallback(req: Request, res: Response): Promise<void> {
    try {
      const { code, state, error } = req.query;

      // ✅ Check for Google OAuth errors
      if (error) {
        console.error("Google OAuth error:", error);
        throw new BadRequestError(`Google auth error: ${error}`);
      }

      if (!code || typeof code !== "string") {
        throw new BadRequestError("Missing authorization code");
      }

      const { user, BearerToken, isNewUser } =
        await this.authService.handleGoogleCallback(code, state as string);

      res.cookie("jwt", BearerToken, {
        httpOnly: true,
        secure: true, // Set to true in production
        sameSite: "none",
        maxAge: 24 * 60 * 60 * 1000, // 1 day
      });

      const frontend = process.env.FIXSERV_FRONTEND;

      let redirectUrl: string;
      // Redirect to frontend with token
      // const redirectUrl = `${process.env.FIXSERV_FRONTEND}/auth/callback?token=${BearerToken}&isNewUser=${isNewUser}`;

      switch (user.role) {
        case "CLIENT":
          redirectUrl = isNewUser
            ? `${frontend}/client/profile?token=${BearerToken}&isNewUser=true`
            : `${frontend}/client?token=${BearerToken}`;
          break;

        case "ARTISAN":
          redirectUrl = isNewUser
            ? `${frontend}/artisan/profile?token=${BearerToken}&isNewUser=true`
            : `${frontend}/artisan?token=${BearerToken}`;
          break;

        case "ADMIN":
          redirectUrl = `${frontend}/admin?token=${BearerToken}`;
          break;

        default:
          redirectUrl = `${frontend}/log-in?error=${encodeURIComponent("Unknown role")}`;
      }
      res.redirect(redirectUrl);
    } catch (error: any) {
      console.error("Google callback error:", error);

      // Redirect to frontend with error
      const errorUrl = `${process.env.FIXSERV_FRONTEND}/log-in?error=${encodeURIComponent(error.message)}`;
      res.redirect(errorUrl);
    }
  }

  async showResetPasswordForm(req: Request, res: Response): Promise<void> {
    try {
      const { token } = req.query;

      console.log("Token received:", token);

      if (!token || typeof token !== "string") {
        // res.status(400).send(`
        //   <html>
        //     <head><title>Invalid Reset Link</title></head>
        //     <body style="font-family: Arial, sans-serif; max-width: //600px; margin: 50px auto; padding: 20px;">
        //       <div style="text-align: center;">
        //         <h1 style="color: #dc3545;">FixServ</h1>
        //         <h2 style="color: #dc3545;">Invalid Reset Link</h2>
        //         <p>This password reset link is invalid or malformed.</p>
        //         <a href="${
        //           process.env.BASE_URL || "http://localhost:3000"
        //         }/forgot-password"
        //            style="background-color: #dc3545; color: white; //padding: 10px 20px; text-decoration: none; //border-radius: 5px;">
        //           Request New Reset Link
        //         </a>
        //       </div>
        //     </body>
        //   </html>
        // `);
        res.status(400).json({ message: "Invalid token" });
      }

      // Validate token without resetting password
      const userId = await this.authService.validatePasswordResetToken(
        token as any,
      );

      // if (!userId) {
      // res.status(400).send(`
      // <html>
      // <head><title>Expired Reset Link</title></head>
      // // <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px;">
      // <div style="text-align: center;">
      // <h1 style="color: #dc3545;">FixServ</h1>
      // <h2 style="color: #dc3545;">Reset Link Expired</h2>
      // // <p>This password reset link has expired or is invalid.</p>
      // <a href="${
      // process.env.BASE_URL || "http://localhost:3000"
      // }/api/admin/forgot-password"
      // // //  style="background-color: #dc3545; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px;">
      // Request New Reset Link
      // </a>
      // </div>
      // </body>
      // </html>
      // `);
      // }

      // Token is valid, show the password reset form
      // res.send(`
      //   <html>
      //     <head>
      //       <title>Reset Your Password - FixServ</title>
      //       <meta name="viewport" content="width=device-width, //initial-scale=1">
      //     </head>
      //     <body style="font-family: Arial, sans-serif; background-color: //#f5f5f5; margin: 0; padding: 20px;">
      //       <div style="max-width: 500px; margin: 50px auto; background: //white; padding: 40px; border-radius: 10px; box-shadow: 0 2px //10px rgba(0,0,0,0.1);">
      //         <div style="text-align: center; margin-bottom: 30px;">
      //           <h1 style="color: #dc3545; margin: 0;">FixServ</h1>
      //           <h2 style="color: #333; margin: 10px 0;">Reset Your //Password</h2>
      //           <p style="color: #666;">Enter your new password below<///p>
      //         </div>
      //
      //         <form id="resetForm" onsubmit="return false;">
      //           <div style="margin-bottom: 20px;">
      //             <label style="display: block; margin-bottom: 5px; //font-weight: bold; color: #333;">
      //               New Password
      //             </label>
      //             <input
      //               type="password"
      //               id="newPassword"
      //               name="newPassword"
      //               required
      //               minlength="6"
      //               style="width: 100%; padding: 12px; border: 1px solid //#ddd; border-radius: 5px; font-size: 16px; //box-sizing: border-box;"
      //               placeholder="Enter your new password"
      //               autocomplete="new-password"
      //             />
      //           </div>
      //
      //           <div style="margin-bottom: 20px;">
      //             <label style="display: block; margin-bottom: 5px; //font-weight: bold; color: #333;">
      //               Confirm Password
      //             </label>
      //             <input
      //               type="password"
      //               id="confirmPassword"
      //               name="confirmPassword"
      //               required
      //               minlength="6"
      //               style="width: 100%; padding: 12px; border: 1px solid //#ddd; border-radius: 5px; font-size: 16px; //box-sizing: border-box;"
      //               placeholder="Confirm your new password"
      //               autocomplete="new-password"
      //             />
      //           </div>
      //
      //           <button
      //             type="button"
      //             id="submitBtn"
      //             style="width: 100%; background-color: #dc3545; color: //white; padding: 15px; border: none; border-radius: //5px; font-size: 16px; font-weight: bold; cursor: //pointer;">
      //             Reset Password
      //           </button>
      //         </form>
      //
      //         <div id="message" style="margin-top: 20px; padding: 15px; //border-radius: 5px; display: none;"></div>
      //       </div>
      //
      //                     <script>
      //         // Wait for DOM to load
      //         document.addEventListener('DOMContentLoaded', function() {
      //           const form = document.getElementById('resetForm');
      //           const submitBtn = document.getElementById('submitBtn');
      //           const messageDiv = document.getElementById('message');
      //
      //           if (!submitBtn) {
      //             console.error('Submit button not found!');
      //             return;
      //           }
      //
      //           // Handle button click
      //           submitBtn.addEventListener('click', async function(e) {
      //             e.preventDefault();
      //             e.stopPropagation();
      //
      //             console.log('Reset password button clicked');
      //
      //             const newPassword = document.getElementById//('newPassword').value;
      //             const confirmPassword = document.getElementById//('confirmPassword').value;
      //
      //             // Reset message
      //             messageDiv.style.display = 'none';
      //             submitBtn.disabled = true;
      //             submitBtn.textContent = 'Resetting...';
      //
      //             // Validate passwords match
      //             if (newPassword !== confirmPassword) {
      //               showMessage('Passwords do not match', 'error');
      //               resetButton();
      //               return;
      //             }
      //
      //             // Validate password length
      //             if (newPassword.length < 6) {
      //               showMessage('Password must be at least 6 characters //long', 'error');
      //               resetButton();
      //               return;
      //             }
      //
      //             try {
      //               console.log('Making PATCH request to:', "${process.//env.BASE_URL}/api/admin/reset-password?token=${token}//");
      //
      //               const response = await fetch("${process.env.//BASE_URL}/api/admin/reset-password?token=${token}", {
      //                 method: 'PATCH',
      //                 headers: {
      //                   'Content-Type': 'application/json',
      //                 },
      //                 body: JSON.stringify({ newPassword: newPassword })
      //               });
      //
      //               console.log('Response status:', response.status);
      //               const data = await response.json();
      //               console.log('Response data:', data);
      //
      //               if (response.ok) {
      //                 showMessage('Password reset successful! You can //now login with your new password.', 'success');
      //                 form.style.display = 'none';
      //               } else {
      //                 throw new Error(data.message || 'Password reset //failed');
      //               }
      //             } catch (error) {
      //               console.error('Reset error:', error);
      //               showMessage(error.message || 'An error occurred. //Please try again.', 'error');
      //               resetButton();
      //             }
      //           });
      //
      //           function showMessage(text, type) {
      //             if (type === 'success') {
      //               messageDiv.style.backgroundColor = '#d4edda';
      //               messageDiv.style.color = '#155724';
      //               messageDiv.style.border = '1px solid #c3e6cb';
      //             } else {
      //               messageDiv.style.backgroundColor = '#f8d7da';
      //               messageDiv.style.color = '#721c24';
      //               messageDiv.style.border = '1px solid #f5c6cb';
      //             }
      //             messageDiv.textContent = text;
      //             messageDiv.style.display = 'block';
      //           }
      //
      //           function resetButton() {
      //             submitBtn.disabled = false;
      //             submitBtn.textContent = 'Reset Password';
      //           }
      //         });
      //       </script>
      //     </body>
      //   </html>
      // `);

      if (!userId) {
        res.status(400).json({ message: "Invalid or expired token" });
        return;
      }
      // res.redirect(
      //   `${process.env.FIXSERV_USER_PROD}/api/admin/reset-password?//token=${token}`,
      // );
      res.status(200).json({ valid: true });
    } catch (error: any) {
      // console.error("Error showing reset form:", error);
      res.status(500).json({ message: "Failed to validate reset token" });
      // res.status(500).send(`
      //   <html>
      //     <head><title>Error - FixServ</title></head>
      //     <body style="font-family: Arial, sans-serif; max-width: 600px; //margin: 50px auto; padding: 20px;">
      //       <div style="text-align: center;">
      //         <h1 style="color: #dc3545;">FixServ</h1>
      //         <h2 style="color: #dc3545;">Something went wrong</h2>
      //         <p>An error occurred while processing your request.</p>
      //         <a href="${
      //           process.env.BASE_URL || "http://localhost:3000"
      //         }/forgot-password"
      //            style="background-color: #dc3545; color: white; //padding: 10px 20px; text-decoration: none; //border-radius: 5px;">
      //           Request New Reset Link
      //         </a>
      //       </div>
      //     </body>
      //     </html>
      // `);
    }
  }

  async verifyPassword(req: Request, res: Response): Promise<void> {
    try {
      const { userId, password } = req.body;

      if (!userId || !password) {
        res.status(400).json({
          success: false,
          message: "userId and password are required",
        });
        return;
      }

      const user = await this.authService.findUserById(userId);
      if (!user) {
        res.status(404).json({ success: false, message: "User not found" });
        return;
      }

      const passwordData = Password.fromHash(user.password);
      const isMatch = await passwordData.compare(password);

      res.status(200).json({ success: true, isValid: isMatch });
    } catch (error: any) {
      res.status(500).json({ success: false, message: error.message });
    }
  }

  async getDashboardStats(req: Request, res: Response): Promise<void> {
    const period = (req.query.period as "today" | "week" | "month") || "today";
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const search = req.query.search as string | undefined;

    const stats = await this.authService.getDashboardUserStats(
      period,
      page,
      limit,
      search,
    );

    res.status(200).json({
      success: true,
      data: stats,
      generatedAt: new Date().toISOString(),
    });
  }

  async getManageUsers(req: Request, res: Response): Promise<void> {
    const role = req.query.role as "CLIENT" | "ARTISAN" | undefined;
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const search = req.query.search as string | undefined;

    const result = await this.authService.getManageUsers(
      page,
      limit,
      role,
      search,
    );

    res.status(200).json({
      success: true,
      data: result,
      generatedAt: new Date().toISOString(),
    });
  }

  async getBulkUserDetails(req: Request, res: Response): Promise<void> {
    const { userIds } = req.body;

    console.log("Searching for userIds:", userIds);

    const [clients, artisans] = await Promise.all([
      ClientModel.find({ _id: { $in: userIds } })
        .select("_id fullName email phoneNumber profilePicture")
        .lean(),
      ArtisanModel.find({ _id: { $in: userIds } })
        .select("_id fullName email businessName phoneNumber profilePicture")
        .lean(),
      //AdminModel.find({ _id: { $in: userIds } })
      //  .select("_id fullName email")
      //  .lean(),
    ]);

    //console.log(
    //  `Found: ${clients.length} clients, ${artisans.length} artisans, 0 //admins`,
    //);

    const userMap: Record<string, any> = {};

    clients.forEach((u: any) => {
      userMap[u._id.toString()] = {
        id: u._id.toString(),
        fullName: u.fullName,
        email: u.email,
        phoneNumber: u.phoneNumber,
        profilePicture: u.profilePicture ?? null,
        role: "CLIENT",
      };
    });

    artisans.forEach((u: any) => {
      const id = u._id.toString();
      // Same id may already be in the map as a CLIENT (dual-role user).
      // Keep the artisan details (businessName) but report both roles.
      const alsoClient = userMap[id]?.role === "CLIENT";
      userMap[id] = {
        id,
        fullName: u.fullName,
        email: u.email,
        phoneNumber: u.phoneNumber,
        businessName: u.businessName,
        profilePicture: u.profilePicture ?? userMap[id]?.profilePicture ?? null,
        role: "ARTISAN",
        roles: alsoClient ? ["CLIENT", "ARTISAN"] : ["ARTISAN"],
      };
    });

    // admins.forEach((u: any) => {
    //   userMap[u._id.toString()] = {
    //     id: u._id.toString(),
    //     fullName: u.fullName,
    //     email: u.email,
    //     role: "ADMIN",
    //   };
    // });

    // console.log("Returning userMap keys:", Object.keys(userMap));

    res.status(200).json({ success: true, data: userMap });
  }

  async suspendUser(req: Request, res: Response): Promise<void> {
    try {
      const { userId } = req.params;
      const { reason, suspendedUntil } = req.body;
      const adminId = req.currentUser!.id;

      if (!reason || reason.trim() === "") {
        throw new BadRequestError("Suspension reason is required");
      }

      // Parse optional suspension end date
      let suspendUntilDate: Date | undefined;
      if (suspendedUntil) {
        suspendUntilDate = new Date(suspendedUntil);
        if (isNaN(suspendUntilDate.getTime())) {
          throw new BadRequestError("Invalid suspendedUntil date format");
        }
        if (suspendUntilDate <= new Date()) {
          throw new BadRequestError("suspendedUntil must be a future date");
        }
      }

      const user = await this.authService.suspendUser(
        userId,
        adminId,
        reason,
        suspendUntilDate,
      );

      res.status(200).json({
        success: true,
        message: `${user.role} account suspended successfully`,
        data: {
          userId,
          role: user.role,
          isSuspended: true,
          suspendedUntil: suspendUntilDate ?? null,
          reason,
        },
      });
    } catch (error: any) {
      res.status(error instanceof BadRequestError ? 400 : 500).json({
        success: false,
        message: error.message || "Failed to suspend user",
      });
    }
  }

  async unsuspendUser(req: Request, res: Response): Promise<void> {
    try {
      const { userId } = req.params;
      const adminId = req.currentUser!.id;

      const user = await this.authService.unsuspendUser(userId, adminId);

      res.status(200).json({
        success: true,
        message: `${user.role} account reinstated successfully`,
        data: {
          userId,
          role: user.role,
          isSuspended: false,
        },
      });
    } catch (error: any) {
      res.status(error instanceof BadRequestError ? 400 : 500).json({
        success: false,
        message: error.message || "Failed to unsuspend user",
      });
    }
  }

  async getSuspendedUsers(req: Request, res: Response): Promise<void> {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 20;
      const role = req.query.role as "CLIENT" | "ARTISAN" | undefined;

      const { users, total } = await this.authService.getSuspendedUsers(
        page,
        limit,
        role,
      );

      res.status(200).json({
        success: true,
        total,
        currentPage: page,
        totalPages: Math.ceil(total / limit),
        users: users.map((u) => this.userRepository.toJSON(u)),
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: error.message || "Failed to fetch suspended users",
      });
    }
  }

  async updateArtisanRating(req: Request, res: Response): Promise<void> {
    try {
      const { artisanId } = req.params;
      const { rating, reviewCount } = req.body;

      if (rating === undefined || reviewCount === undefined) {
        res.status(400).json({
          success: false,
          message: "rating and reviewCount are required",
        });
        return;
      }

      // Guard: only artisans have ratings (load the ARTISAN profile explicitly)
      const user = await this.authService
        .findUserById(artisanId, "ARTISAN")
        .catch(() => null);
      if (!user || user.role !== "ARTISAN") {
        res.status(404).json({ success: false, message: "Artisan not found" });
        return;
      }

      await this.userRepository.updateRating(artisanId, rating, reviewCount);

      // Invalidate cache so the fresh rating is immediately visible
      await this.authService.invalidateUserCache(artisanId);

      // search-and-discovery keeps a copy of the rating (rating filter and
      // "best rated first"). Non-fatal: the rating is already saved here.
      try {
        await this.eventBus.publish(
          "artisan_events",
          new ArtisanRatedEvent({
            artisanId,
            newRating: Number(rating),
            reviewCount: Number(reviewCount),
          }),
        );
      } catch (eventError: any) {
        console.error("Failed to publish ArtisanRatedEvent:", eventError.message);
      }

      console.log(
        `✅ Artisan ${artisanId} rating updated to ${rating} (${reviewCount} reviews)`,
      );

      res.status(200).json({
        success: true,
        message: "Artisan rating updated",
        data: { artisanId, rating, reviewCount },
      });
    } catch (error: any) {
      console.error(
        "Failed to update artisan rating internally:",
        error.message,
      );
      res.status(500).json({ success: false, message: error.message });
    }
  }

  /*
  // Call this logic AFTER successfully saving the updated user
  async checkAndEmitProfileCompletion(user: UserAggregate) {
    const isProfileComplete =
      !!user.profilePicture &&
      !!user.phoneNumber &&
      (user.role === "CLIENT"
        ? !!user.deliveryAddress?.city // client needs location
        : !!user.businessName && !!user.location); // artisan needs business info

    if (isProfileComplete) {
      // Use a flag on the user to ensure we only emit this once
      // Add `hasCompletedProfile: Boolean` to your user model
      if (!user.hasCompletedProfile) {
        user.markProfileAsComplete(); // add this method to UserAggregate
        await userRepository.save(user);

        await this.eventBus.publish("user_events", {
          eventName: "ProfileCompletedEvent",
          payload: {
            userId: user.id,
            userType: user.role, // "CLIENT" or "ARTISAN"
            completedAt: new Date(),
          },
        });

        console.log(`📢 ProfileCompletedEvent emitted for user ${user.id}`);
      }
    }
  }
  */
}
