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
referralRouter.get(
  "/qr/svg",
  authMiddleware.protect,
  ReferralQrController.getMyReferralQrSvg,
);

// Public — validate a scanned referral code before signup
referralRouter.get("/validate/:code", ReferralQrController.validateCode);
