import { Router } from "express";
import { ReferralQrController } from "../../controllers/referralController";
import { AuthMiddleware } from "@fixserv-colauncha/shared";

export const referralRouter = Router();
const authMiddleware = new AuthMiddleware();

// Authenticated — get your own referral QR
/**
 * @openapi
 * /api/referral/qr:
 *   get:
 *     tags: [Referral]
 *     summary: Get my referral QR code
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: QR code and referral link
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     qrCodeDataUrl: { type: string, example: "data:image/png;base64,iVBOR..." }
 *                     referralLink: { type: string, example: "https://user-api.fixserv.co/api/users/register?ref=FSVC12345678" }
 *                     referralCode: { type: string, example: FSVC12345678 }
 *       401:
 *         description: Missing or invalid token
 */
referralRouter.get(
  "/qr",
  authMiddleware.protect,
  ReferralQrController.getMyReferralQr,
);

// Authenticated — get SVG version (for download)
/**
 * @openapi
 * /api/referral/qr/svg:
 *   get:
 *     tags: [Referral]
 *     summary: Get my referral QR code (SVG version)
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: SVG QR code and referral link
 *         content:
 *           image/svg+xml:
 *             schema:
 *               type: string
 *       401:
 *         description: Missing or invalid token
 */
referralRouter.get(
  "/qr/svg",
  authMiddleware.protect,
  ReferralQrController.getMyReferralQrSvg,
);

// Public — validate a scanned referral code before signup
/**
 * @openapi
 * /api/referral/validate/{code}:
 *   get:
 *     tags: [Referral]
 *     summary: Validate a referral code
 *     description: Validates a referral code before user signup.
 *     parameters:
 *       - name: code
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Valid referral code
 *       400:
 *         description: Invalid referral code
 */
referralRouter.get("/validate/:code", ReferralQrController.validateCode);
