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

/**
 * @openapi
 * /api/admin/login:
 *   post:
 *     tags: [Auth]
 *     summary: Log in
 *     description: Returns the user and a JWT. Send the token as a Bearer token on protected routes.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email: { type: string, format: email, example: otp.tester@example.com }
 *               password: { type: string, example: Test1234! }
 *     responses:
 *       200:
 *         description: Logged in
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     response: { type: object, description: The user profile }
 *                     BearerToken: { type: string }
 *       400:
 *         description: Invalid credentials or validation error
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       403:
 *         description: Email not verified. The body has code EMAIL_NOT_VERIFIED.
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

/**
 * @openapi
 * /api/admin/add-role:
 *   post:
 *     tags: [Auth]
 *     summary: Add the other profile to this account
 *     description: Creates a client or artisan profile on the same email and wallet. To act as the new profile, call switch-role.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [role]
 *             properties:
 *               role: { type: string, enum: [CLIENT, ARTISAN], example: ARTISAN }
 *     responses:
 *       200:
 *         description: Profile created
 *       400:
 *         description: Invalid role or request
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         description: Missing or invalid token
 *       403:
 *         description: Account suspended (code ACCOUNT_SUSPENDED)
 */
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

/**
 * @openapi
 * /api/admin/switch-role:
 *   post:
 *     tags: [Auth]
 *     summary: Switch to a profile the user already has
 *     description: Returns a new token for the selected role. Use that token from now on.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [role]
 *             properties:
 *               role: { type: string, enum: [CLIENT, ARTISAN], example: CLIENT }
 *     responses:
 *       200:
 *         description: Switched, new token returned
 *       400:
 *         description: Invalid role or the user has no profile for it
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         description: Missing or invalid token
 */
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

/**
 * @openapi
 * /api/admin/forgot-password:
 *   post:
 *     tags: [Auth]
 *     summary: Request a password reset email
 *     description: Always returns 200 with the same message, whether or not the email has an account.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email: { type: string, format: email, example: otp.tester@example.com }
 *     responses:
 *       200:
 *         description: Request accepted
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: If there is an account for that Email a reset link has been sent. }
 *       400:
 *         description: Email missing
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 */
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

/**
 * @openapi
 * /api/admin/reset-password:
 *   patch:
 *     tags: [Auth]
 *     summary: Set a new password using the emailed token
 *     parameters:
 *       - in: query
 *         name: token
 *         required: true
 *         schema: { type: string }
 *         description: Reset token from the email link
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [newPassword]
 *             properties:
 *               newPassword: { type: string, minLength: 6, example: NewPass1234! }
 *     responses:
 *       200:
 *         description: Password reset
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: Password reset successful }
 *       400:
 *         description: Token invalid or expired, or password under 6 characters
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 */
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

/**
 * @openapi
 * /api/admin/{id}:
 *   patch:
 *     tags: [Profile]
 *     summary: Update my profile
 *     description: |
 *       The id must match the logged-in user. Send only the fields you want to change.
 *       The first time the profile becomes complete, the user earns the profile completion bonus.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               fullName: { type: string }
 *               phoneNumber: { type: string }
 *               deliveryAddress:
 *                 type: object
 *                 description: CLIENT only
 *                 properties:
 *                   street: { type: string }
 *                   city: { type: string }
 *                   state: { type: string }
 *                   postalCode: { type: string }
 *                   country: { type: string }
 *               servicePreferences: { type: array, items: { type: string }, description: CLIENT only }
 *               businessName: { type: string, description: ARTISAN only }
 *               location: { type: string, description: ARTISAN only }
 *               skillSet: { type: array, items: { type: string }, description: ARTISAN only }
 *               categories: { type: array, items: { type: string }, description: ARTISAN only }
 *               businessHours:
 *                 type: object
 *                 description: ARTISAN only. Keys are monday to sunday. Any day can be closed.
 *                 example:
 *                   monday: { open: "09:00", close: "17:00" }
 *                   saturday: { open: closed, close: closed }
 *     responses:
 *       200:
 *         description: The updated user
 *       400:
 *         description: Not your account, or validation error
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         description: Missing or invalid token
 */
router.patch(
  "/:id",
  authMiddleware.protect,
  requireRole("ADMIN", "ARTISAN", "CLIENT"),
  authController.updateUser.bind(authController),
);

// review-and-feedback recalculates ratings: our services only (x-internal-key)
router.patch(
  "/artisan/:artisanId/rating",
  requireInternalKey,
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

/**
 * @openapi
 * /api/admin/artisan/location:
 *   patch:
 *     tags: [Artisan]
 *     summary: Update live location or workshop details
 *     description: |
 *       What you send decides what happens:
 *       - latitude and longitude (optional area): update live location.
 *       - latitude, longitude and workshop: step 1 of Verify your workshop.
 *       - submitWorkshop true: step 4, Check and submit.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               latitude: { type: number, minimum: -90, maximum: 90, example: 6.5244 }
 *               longitude: { type: number, minimum: -180, maximum: 180, example: 3.3792 }
 *               area: { type: string, maxLength: 100, example: Ikeja }
 *               workshop: { type: object, description: Workshop details }
 *               submitWorkshop: { type: boolean, example: true }
 *     responses:
 *       200:
 *         description: Saved
 *       400:
 *         description: Validation error
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         description: Missing or invalid token
 *       403:
 *         description: Not an artisan, or account suspended
 *   get:
 *     tags: [Artisan]
 *     summary: Get my saved location
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: The artisan's saved location
 *       401:
 *         description: Missing or invalid token
 */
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

/**
 * @openapi
 * /api/admin/artisan/location:
 *   get:
 *     tags: [Artisan]
 *     summary: Get my saved location(Geo-Location)
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: The artisan's saved location
 *       401:
 *         description: Missing or invalid token
 */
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
