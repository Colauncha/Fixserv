import express, { Request, Response } from "express";
import axios from "axios";
import { ServiceService } from "../../../application/services/serviceService";
import { ArtisanRepositoryImpl } from "../../../infrastructure/artisanRepositoryImpl";
import { ServiceRepositoryImpl } from "../../../infrastructure/serviceRepositoryImpl";
import { AuthMiddleware } from "@fixserv-colauncha/shared";
import { requireRole } from "@fixserv-colauncha/shared";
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

router.post(
  "/createService",
  authenticate.protect,
  requireRole("ARTISAN"),
  serviceController.create.bind(serviceController),
);

router.post(
  "/offer-base-service",
  authenticate.protect,
  requireRole("ARTISAN"),
  serviceController.offerBaseService.bind(serviceController),
);

router.get("/services", serviceController.getServices.bind(serviceController));

// ---- "Services and rates" / "Add a service" (mobile) ----
// Registered before "/:serviceId" so these paths aren't read as an id.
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
router.get("/rates/:artisanId", ratesController.getArtisanRates.bind(ratesController));
router.get(
  "/catalog",
  authenticate.protect,
  requireRole("ARTISAN"),
  ratesController.popular.bind(ratesController),
);
router.get("/insights/price", ratesController.priceInsight.bind(ratesController));
router.get(
  "/insights/call-out-fee",
  ratesController.callOutFeeInsight.bind(ratesController),
);

router.get("/stream", serviceController.streamServices.bind(serviceController));

router.get(
  "/artisan/:artisanId",
  authenticate.protect,
  requireRole("ARTISAN", "CLIENT", "ADMIN"),
  serviceController.listByArtisan.bind(serviceController),
);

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

router.patch(
  "/:serviceId/rating",
  serviceController.updateServiceRating.bind(serviceController),
);

router.delete(
  "/:serviceId",
  authenticate.protect,
  requireRole("ARTISAN", "ADMIN"),
  serviceController.deleteService.bind(serviceController),
);

export { router as serviceRouter };
