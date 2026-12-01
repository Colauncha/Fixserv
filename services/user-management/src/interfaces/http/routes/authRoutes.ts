import express, { Request, Response } from "express";
import axios from "axios";
import { UserRepositoryImpl } from "../../../infrastructure/persistence/userRepositoryImpl";
import { JwtTokenService } from "../../../infrastructure/services/jwtTokenService";
import { AuthService } from "../../../application/services/authService";
import { AuthController } from "../../../interfaces/controllers/AuthController";
import { AuthMiddleware } from "@fixserv-colauncha/shared";
import { requireRole } from "@fixserv-colauncha/shared";
import { ValidateRequest } from "@fixserv-colauncha/shared";
import { body } from "express-validator";
import { EmailService } from "../../../infrastructure/services/emailServiceImpls";
import expressListEndpoints from "express-list-endpoints";
import { checkSuspension } from "../../middlewares/checkSuspension";
import {
  InternalUserController,
  requireInternalKey,
} from "../../controllers/internalUserController";
import { UserRole } from "../../../domain/repositories/userRepository";
import { ArtisanLocationController } from "../../controllers/artisanLocationController";
import { ArtisanLocationService } from "../../../application/services/artisanLocationService";
import { ArtisanLocationRepositoryImpl } from "../../../infrastructure/persistence/artisanLocationRepositoryImpl";

const router = express.Router();

const emailService = new EmailService();
const userRepository = new UserRepositoryImpl();
const tokenService = new JwtTokenService();
const authService = new AuthService(userRepository, tokenService, emailService);
const authController = new AuthController(authService);
const artisanLocationController = new ArtisanLocationController(
  new ArtisanLocationService(new ArtisanLocationRepositoryImpl()),
);

const authMiddleware = new AuthMiddleware();
const validate = new ValidateRequest();

// const activityController = new ActivityController();

/*
const service = `${process.env.USER_MANAGEMENT_URL}/
api/admin/health`;
setInterval(async () => {
  const ENV = process.env.ENV?.toLowerCase();
  console.log(ENV);
  if (ENV !== "development") {
    console.log("Skipping health check pings in non-development environment");
    return;
  }
  for (const url of [service]) {
    try {
      await axios.get(url, { timeout: 5000 });
      console.log(`✅ Pinged ${url}`);
    } catch (error: any) {
      console.error(`❌ Failed to ping ${url}:`, error.message);
    }
  }
}, 2 * 60 * 1000); // every 5 minutes

router.get("/health", (req: Request, res: Response) => {
  res.status(200).json({
    status: "OK",
    timestamp: new Date().toISOString(),
    service: "user-management-service",
  });
});
*/
router.post(
  "/login",
  [
    body("email").isEmail().withMessage("Email must be valid"),
    body("password").trim().notEmpty().withMessage("Password is required"),
  ],
  validate.validateRequest,
  authController.login.bind(authController),
);

// ── Multi-role (one email + one wallet, CLIENT ⇄ ARTISAN) ──
// Create the other profile, e.g. client → "Become an artisan"
router.post(
  "/add-role",
  authMiddleware.protect,
  requireRole("ARTISAN", "CLIENT"),
  [body("role").isIn(["CLIENT", "ARTISAN"]).withMessage("Invalid role")],
  validate.validateRequest,
  checkSuspension(authService),
  authController.addRole.bind(authController),
);

// Switch to a profile the user already has → returns a new token
router.post(
  "/switch-role",
  authMiddleware.protect,
  requireRole("ARTISAN", "CLIENT"),
  [body("role").isIn(["CLIENT", "ARTISAN"]).withMessage("Invalid role")],
  validate.validateRequest,
  authController.switchRole.bind(authController),
);

router.get(
  "/dashboard/users",
  authMiddleware.protect,
  requireRole("ADMIN"),
  authController.getDashboardStats.bind(authController),
);

router.get(
  "/dashboard/manage-users",
  authMiddleware.protect,
  requireRole("ADMIN"),
  authController.getManageUsers.bind(authController),
);

router.post(
  "/logout",
  authMiddleware.protect,
  authController.logout.bind(authController),
);

router.get("/getAll", authController.getAllUsers.bind(authController));

router.get(
  "/currentUser",
  authMiddleware.protect,
  requireRole("ADMIN", "ARTISAN", "CLIENT"),
  async (req: Request, res: Response) => {
    // Return the profile matching the token's role (CLIENT or ARTISAN)
    const user = await userRepository.findById(
      req.currentUser!.id,
      req.currentUser!.role as UserRole,
    );
    res.status(200).send(user);
  },
);

router.post(
  "/forgot-password",
  authController.forgotPassword.bind(authController),
);

router.post("/google-login", authController.googleLogin.bind(authController));

router.get("/google-url", authController.getGoogleAuthUrl.bind(authController));

router.get(
  "/google-callback",
  authController.googleCallback.bind(authController),
);

router.get(
  "/reset-password",
  authController.showResetPasswordForm.bind(authController),
);

router.patch(
  "/reset-password",
  [
    body("newPassword")
      .isLength({ min: 6 })
      .withMessage("Password must be at least 6 characters long"),
  ],
  validate.validateRequest,
  authController.resetPassword.bind(authController),
);

router.get("/user/:id", authController.findUserById.bind(authController));

router.get(
  "/users/email/:email",
  authController.findUserByEmail.bind(authController),
);

router.patch(
  "/:id",
  authMiddleware.protect,
  requireRole("ADMIN", "ARTISAN", "CLIENT"),
  authController.updateUser.bind(authController),
);

router.patch(
  "/artisan/:artisanId/rating",
  authController.updateArtisanRating.bind(authController),
);

router.get("/endpoints", (req: Request, res: Response) => {
  const endpoints = expressListEndpoints(router);
  res.json(endpoints);
});

router.post(
  "/verify-password",
  authController.verifyPassword.bind(authController),
);

router.post(
  "/internal/bulk-user-details",
  authController.getBulkUserDetails.bind(authController),
);

// wallet-service "Send to a person" search (internal key only)
const internalUserController = new InternalUserController();
router.post(
  "/internal/users/search",
  requireInternalKey,
  internalUserController.searchUsers.bind(internalUserController),
);

// ---- Artisan GPS location (for "artisans within 10km" job requests) ----
router.patch(
  "/artisan/location",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  checkSuspension(authService),
  // body: { latitude, longitude, area? }                 → live location
  //       { latitude, longitude, workshop: {...} }        → "Verify your workshop" step 1
  //       { submitWorkshop: true }                         → step 4 "Check and submit"
  [
    body("latitude").optional().isFloat({ min: -90, max: 90 }),
    body("longitude").optional().isFloat({ min: -180, max: 180 }),
    body("area").optional().isString().isLength({ max: 100 }),
    body("workshop").optional().isObject(),
    body("submitWorkshop").optional().isBoolean(),
  ],
  validate.validateRequest,
  artisanLocationController.updateMyLocation.bind(artisanLocationController),
);

router.get(
  "/artisan/location",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  artisanLocationController.getMyLocation.bind(artisanLocationController),
);

// Called by order-management when a client posts a job request
router.post(
  "/internal/artisans/nearby",
  artisanLocationController.findNearby.bind(artisanLocationController),
);

router.patch(
  "/users/:userId/suspend",
  authMiddleware.protect,
  requireRole("ADMIN"),
  checkSuspension(authService),
  authController.suspendUser.bind(authController),
);

router.patch(
  "/users/:userId/unsuspend",
  authMiddleware.protect,
  requireRole("ADMIN"),
  checkSuspension(authService),
  authController.unsuspendUser.bind(authController),
);

router.get(
  "/users/suspended",
  authMiddleware.protect,
  requireRole("ADMIN"),
  authController.getSuspendedUsers.bind(authController),
);
export { router as adminRouter };
