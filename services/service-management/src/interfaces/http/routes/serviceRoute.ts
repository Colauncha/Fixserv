import express, { Request, Response } from "express";
import axios from "axios";
import { ServiceService } from "../../../application/services/serviceService";
import { ArtisanRepositoryImpl } from "../../../infrastructure/artisanRepositoryImpl";
import { ServiceRepositoryImpl } from "../../../infrastructure/serviceRepositoryImpl";
import { AuthMiddleware } from "@fixserv-colauncha/shared";
import {
  requireRole, // local version: the shared one lets the request through
  internalOrRole,
} from "../middlewares/accessGuards";
import { ServiceController } from "../../controller/serviceController";
import { OfferedServiceRepositoryImpl } from "../../../infrastructure/offeredServiceRepoImpl";
import { ArtisanRatesRepositoryImpl } from "../../../infrastructure/artisanRatesRepositoryImpl";
import { BaseServiceRepositoryImpl } from "../../../infrastructure/baseServiceRepoImpl";
import { PriceInsightsService } from "../../../application/services/priceInsightsService";
import { ArtisanRatesService } from "../../../application/services/artisanRatesService";
import { ServiceCatalogService } from "../../../application/services/serviceCatalogService";
import { RatesAndCatalogController } from "../../controller/ratesAndCatalogController";

const router = express.Router();

const artisanRepository = new ArtisanRepositoryImpl();
const serviceRepository = new ServiceRepositoryImpl();
const offeredRepository = new OfferedServiceRepositoryImpl();
const authenticate = new AuthMiddleware();

const serviceService = new ServiceService(
  serviceRepository,
  artisanRepository,
  offeredRepository,
);
const ratesRepository = new ArtisanRatesRepositoryImpl();
const insights = new PriceInsightsService(ratesRepository);
const serviceController = new ServiceController(serviceService, insights);
const ratesController = new RatesAndCatalogController(
  new ArtisanRatesService(ratesRepository, insights),
  new ServiceCatalogService(new BaseServiceRepositoryImpl(), serviceRepository, insights),
  insights,
);

/**
 * @openapi
 * /api/service/createService:
 *   post:
 *     tags: ["My services"]
 *     summary: Add a service to my profile
 *     description: |
 *       The "Add a service" screen. Pick a title from `GET /api/service/catalog` or type your own.
 *       - `STARTING_FROM` needs a `price`. Clients can book it directly.
 *       - `QUOTE_AFTER_INSPECTION` has no price. Clients send a repair request and get a quote.
 *       - `trade` must be one of the artisan's trades (user-management `POST /api/category/my-trades`).
 *       - One service per title per artisan.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             allOf:
 *               - $ref: '#/components/schemas/ServiceInput'
 *               - type: object
 *                 required: [title]
 *     responses:
 *       201:
 *         description: Created
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Service'
 *       400:
 *         description: |
 *           Bad title, missing price, unknown pricing type or service mode, a trade not on the profile,
 *           or "You already offer … — edit it instead"
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         description: Artisan profile not found
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 */
router.post(
  "/createService",
  authenticate.protect,
  requireRole("ARTISAN"),
  serviceController.create.bind(serviceController),
);

/**
 * @openapi
 * /api/service/offer-base-service:
 *   post:
 *     tags: ["Legacy"]
 *     summary: Offer an admin base service
 *     deprecated: true
 *     description: Use `POST /api/service/createService` with the title from `GET /api/service/catalog` instead.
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
  "/offer-base-service",
  authenticate.protect,
  requireRole("ARTISAN"),
  serviceController.offerBaseService.bind(serviceController),
);

/**
 * @openapi
 * /api/service/services:
 *   get:
 *     tags: ["Browse"]
 *     summary: All services, paged
 *     description: No login needed.
 *     parameters:
 *       - in: query
 *         name: page
 *         schema: { type: integer, minimum: 1, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, default: 10 }
 *     responses:
 *       200:
 *         description: Services (a plain array)
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items: { $ref: '#/components/schemas/Service' }
 */
router.get("/services", serviceController.getServices.bind(serviceController));

// ---- "Services and rates" / "Add a service" (mobile) ----
// Registered before "/:serviceId" so these paths aren't read as an id.
/**
 * @openapi
 * /api/service/rates/me:
 *   get:
 *     tags: ["Rates"]
 *     summary: My call-out fee and guarantee ("Services and rates")
 *     description: Includes the market call-out fee range to show under the fee field, and the guarantee wording.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: My rates
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/Rates'
 *                 - type: object
 *                   properties:
 *                     callOutFeeRange: { $ref: '#/components/schemas/PriceRange' }
 *                     guaranteePolicy:
 *                       type: string
 *                       example: If the same problem comes back within 7 days of the client confirming the job, the artisan returns to fix it without charging for labour. …
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *   put:
 *     tags: ["Rates"]
 *     summary: Update my call-out fee and/or guarantee
 *     description: |
 *       Send one or both fields. Turning the guarantee on gives every new quote a 7-day guarantee badge.
 *       Quotes already sent keep the setting they were sent with.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               callOutFee: { type: number, minimum: 0, maximum: 200000, example: 2000 }
 *               offersGuarantee: { type: boolean, example: true }
 *     responses:
 *       200:
 *         description: Updated (same shape as GET)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Rates'
 *       400:
 *         description: Validation or business rule failed
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/rates/me",
  authenticate.protect,
  requireRole("ARTISAN"),
  ratesController.getMyRates.bind(ratesController),
);
router.put(
  "/rates/me",
  authenticate.protect,
  requireRole("ARTISAN"),
  ratesController.updateMyRates.bind(ratesController),
);
/**
 * @openapi
 * /api/service/rates/{artisanId}:
 *   get:
 *     tags: ["Browse"]
 *     summary: An artisan's call-out fee and guarantee badge
 *     description: No login needed. For the profile and quote screens.
 *     parameters:
 *       - $ref: '#/components/parameters/artisanId'
 *     responses:
 *       200:
 *         description: Rates
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Rates'
 */
router.get("/rates/:artisanId", ratesController.getArtisanRates.bind(ratesController));
/**
 * @openapi
 * /api/service/catalog:
 *   get:
 *     tags: ["Catalog & insights"]
 *     summary: Popular services for a trade ("Add a service")
 *     description: |
 *       Suggested service names for the trade, most offered first, with the typical price range.
 *       `alreadyOffered` marks the ones the artisan already has.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: trade
 *         required: true
 *         schema: { type: string, example: PHONES_LAPTOPS }
 *         description: The trade code or name ("Phones & Laptops" works too)
 *     responses:
 *       200:
 *         description: Suggestions
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 trade: { type: string, example: PHONES_LAPTOPS }
 *                 services:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       baseServiceId: { type: string }
 *                       title: { type: string, example: Screen replacement }
 *                       trade: { type: string, example: PHONES_LAPTOPS }
 *                       offeredByCount: { type: integer, example: 41 }
 *                       typicalRange: { $ref: '#/components/schemas/PriceRange' }
 *                       alreadyOffered: { type: boolean, example: false }
 *                       sortOrder: { type: integer, example: 1 }
 *       400:
 *         description: Validation or business rule failed
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get(
  "/catalog",
  authenticate.protect,
  requireRole("ARTISAN"),
  ratesController.popular.bind(ratesController),
);
/**
 * @openapi
 * /api/service/insights/price:
 *   get:
 *     tags: ["Catalog & insights"]
 *     summary: Typical price for a service name
 *     description: No login needed. Shows "Typical ₦10k – ₦45k" while the artisan types a price. Case and extra spaces don't matter.
 *     parameters:
 *       - in: query
 *         name: title
 *         required: true
 *         schema: { type: string, example: Screen replacement }
 *     responses:
 *       200:
 *         description: The range (null if fewer than 3 artisans offer it)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 title: { type: string, example: Screen replacement }
 *                 typicalRange: { $ref: '#/components/schemas/PriceRange' }
 *       400:
 *         description: Validation or business rule failed
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 */
router.get("/insights/price", ratesController.priceInsight.bind(ratesController));
/**
 * @openapi
 * /api/service/insights/call-out-fee:
 *   get:
 *     tags: ["Catalog & insights"]
 *     summary: Typical call-out fee
 *     description: No login needed.
 *     responses:
 *       200:
 *         description: The range (null if fewer than 3 artisans set a fee)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 callOutFeeRange: { $ref: '#/components/schemas/PriceRange' }
 */
router.get(
  "/insights/call-out-fee",
  ratesController.callOutFeeInsight.bind(ratesController),
);

/**
 * @openapi
 * /api/service/stream:
 *   get:
 *     tags: ["Browse"]
 *     summary: Every service in one streamed JSON array
 *     description: No login needed. For bulk export or indexing; apps should use the paged `/services` list instead.
 *     responses:
 *       200:
 *         description: A JSON array of services, streamed
 */
router.get("/stream", serviceController.streamServices.bind(serviceController));

/**
 * @openapi
 * /api/service/artisan/{artisanId}:
 *   get:
 *     tags: ["Browse"]
 *     summary: An artisan's services, with typical prices
 *     description: The profile's services list, and the artisan's own "Services and rates" list.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/artisanId'
 *     responses:
 *       200:
 *         description: Services (a plain array)
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 allOf:
 *                   - $ref: '#/components/schemas/Service'
 *                   - type: object
 *                     properties:
 *                       typicalRange: { $ref: '#/components/schemas/PriceRange' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get(
  "/artisan/:artisanId",
  authenticate.protect,
  requireRole("ARTISAN", "CLIENT", "ADMIN"),
  serviceController.listByArtisan.bind(serviceController),
);

/**
 * @openapi
 * /api/service/{serviceId}:
 *   get:
 *     tags: ["Browse"]
 *     summary: One service
 *     description: |
 *       No login needed. **Different shape from the lists:** title, description, bio, price and estimatedDuration
 *       are inside `details` (order-management reads `details.price`).
 *     parameters:
 *       - $ref: '#/components/parameters/serviceId'
 *     responses:
 *       200:
 *         description: The service
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id: { type: string }
 *                 artisanId: { type: string }
 *                 details:
 *                   type: object
 *                   properties:
 *                     title: { type: string, example: Screen replacement }
 *                     description: { type: string }
 *                     bio: { type: string }
 *                     price: { type: number, example: 15000 }
 *                     estimatedDuration: { type: string, example: 1-3 hours }
 *                 isActive: { type: boolean }
 *                 rating: { type: number, example: 4.7 }
 *                 pricingType: { $ref: '#/components/schemas/PricingType' }
 *                 serviceModes: { type: array, items: { $ref: '#/components/schemas/ServiceMode' } }
 *                 trade: { type: string }
 *                 reviewCount: { type: integer }
 *       404:
 *         description: Service not found
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *   patch:
 *     tags: ["My services"]
 *     summary: Edit my service
 *     description: |
 *       Only the artisan who owns it. Send only the fields to change.
 *       Set `isActive: false` to hide it from clients without deleting it.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/serviceId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             allOf:
 *               - $ref: '#/components/schemas/ServiceInput'
 *               - type: object
 *                 properties:
 *                   isActive: { type: boolean, example: true }
 *     responses:
 *       200:
 *         description: Updated
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: Service updated successfully }
 *       400:
 *         description: No fields sent, validation failed, or not my service
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         description: Service not found
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *   delete:
 *     tags: ["My services"]
 *     summary: Remove my service
 *     description: Only the artisan who owns it.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/serviceId'
 *     responses:
 *       204:
 *         description: Deleted
 *       400:
 *         description: Not my service
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         description: Service not found
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/SimpleError' }
 */
router.get(
  "/:serviceId",
  serviceController.getServiceById.bind(serviceController),
);

router.patch(
  "/:serviceId",
  authenticate.protect,
  requireRole("ARTISAN"),
  serviceController.updateService.bind(serviceController),
);

// review-and-feedback recalculates ratings (x-internal-key), or an admin
router.patch(
  "/:serviceId/rating",
  internalOrRole("ADMIN"),
  serviceController.updateServiceRating.bind(serviceController),
);

router.delete(
  "/:serviceId",
  authenticate.protect,
  requireRole("ARTISAN", "ADMIN"),
  serviceController.deleteService.bind(serviceController),
);

export { router as serviceRouter };
