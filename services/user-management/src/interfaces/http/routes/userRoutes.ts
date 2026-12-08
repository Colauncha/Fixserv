import express from "express";
import { body } from "express-validator";
import { UserController } from "../../controllers/userController";
import { UserRepositoryImpl } from "../../../infrastructure/persistence/userRepositoryImpl";
import { UserService } from "../../../application/services/userService";
import { ValidateRequest } from "@fixserv-colauncha/shared";

const userRepository = new UserRepositoryImpl();
const userService = new UserService(userRepository);
const userController = new UserController(userService);
const router = express.Router();
const validate = new ValidateRequest();

/**
 * @openapi
 * /api/users/register:
 *   post:
 *     tags: [Auth]
 *     summary: Register a client or artisan
 *     description: Creates the account and emails a 6-digit verification code.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password, fullName, role, phoneNumber]
 *             properties:
 *               email: { type: string, format: email, example: otp.tester@example.com }
 *               password: { type: string, example: Test1234! }
 *               fullName: { type: string, example: Otp Tester }
 *               role: { type: string, enum: [CLIENT, ARTISAN], example: CLIENT }
 *               phoneNumber: { type: string, example: "+2348012345678" }
 *               referralCode: { type: string, example: FSVC12345678 }
 *               artisanData:
 *                 type: object
 *                 description: Only for role ARTISAN
 *                 properties:
 *                   trades: { type: array, items: { type: string } }
 *                   otherTrade: { type: string }
 *     responses:
 *       201:
 *         description: Account created, code emailed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string }
 *                 user: { type: object }
 *       400:
 *         description: Validation error or email already registered
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 */
router.post("/register", userController.register.bind(userController));

router.post(
  "/register-waitlist",
  userController.registerUserWaitlist.bind(userController),
);

// Email verification route
router.get("/verify-email", userController.verifyEmail.bind(userController));

// Resend verification email route
router.post(
  "/resend-verification",
  [body("email").isEmail().withMessage("Please provide a valid email")],
  validate.validateRequest,
  userController.resendVerificationEmail.bind(userController),
);

/**
 * @openapi
 * /api/users/verify-email-otp:
 *   post:
 *     tags: [Auth]
 *     summary: Verify email with the 6-digit code
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, otp]
 *             properties:
 *               email: { type: string, format: email, example: otp.tester@example.com }
 *               otp: { type: string, description: Send as a string to keep leading zeros, example: "482913" }
 *     responses:
 *       200:
 *         description: Email verified
 *       400:
 *         description: Wrong, expired or over-attempted code
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 */
router.post(
  "/verify-email-otp",
  userController.verifyEmailOtp.bind(userController),
);

/**
 * @openapi
 * /api/users/resend-verification-otp:
 *   post:
 *     tags: [Auth]
 *     summary: Send a new verification code
 *     description: Returns the same message whether or not the email exists. Resends within 60 seconds are ignored.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email: { type: string, format: email }
 *     responses:
 *       200:
 *         description: Request accepted
 */
router.post(
  "/resend-verification-otp",
  userController.resendVerificationOtp.bind(userController),
);

export { router as userRouter };
