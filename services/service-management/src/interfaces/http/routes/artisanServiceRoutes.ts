import express from "express";
import { AuthMiddleware } from "@fixserv-colauncha/shared";
import { requireRole } from "../middlewares/accessGuards"; // the shared one lets requests through
import { OfferedServiceRepositoryImpl } from "../../../infrastructure/offeredServiceRepoImpl";
import { BaseServiceRepositoryImpl } from "../../../infrastructure/baseServiceRepoImpl";
import { ArtisanServiceManager } from "../../../application/services/artisanServiceManager";
import { ArtisanServiceController } from "../../controller/artisanServiceController";

const router = express.Router();

const authMiddleware = new AuthMiddleware();

const offeredRepo = new OfferedServiceRepositoryImpl();
const baseRepo = new BaseServiceRepositoryImpl();
const artisanManager = new ArtisanServiceManager(offeredRepo, baseRepo);
const controller = new ArtisanServiceController(artisanManager);

/**
 * @openapi
 * /api/service/artisan:
 *   post:
 *     tags: ["Legacy"]
 *     summary: Offer an admin base service
 *     deprecated: true
 *     description: Same as `POST /api/service/offer-base-service`. Use `POST /api/service/createService` instead.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [baseServiceId, price, estimatedDuration]
 *             properties:
 *               baseServiceId: { type: string }
 *               price: { type: number, example: 15000 }
 *               estimatedDuration: { type: string, example: 1-3 hours }
 *               skillSet: { type: array, items: { type: string } }
 *     responses:
 *       201:
 *         description: Offered
 *       400:
 *         $ref: '#/components/responses/SimpleError'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.post(
  "/",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  controller.offerService
);

export { router as artisanServiceRoutes };
