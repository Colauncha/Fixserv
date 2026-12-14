import express from "express";
import { AuthMiddleware } from "@fixserv-colauncha/shared";
import { requireRole } from "../middlewares/accessGuards"; // the shared one lets requests through
import { BaseServiceRepositoryImpl } from "../../../infrastructure/baseServiceRepoImpl";

import { AdminServiceManager } from "../../../application/services/adminService";
import { AdminServiceController } from "../../controller/adminServiceController";
import { OfferedServiceRepositoryImpl } from "../../../infrastructure/offeredServiceRepoImpl";
const router = express.Router();
const authMiddleware = new AuthMiddleware(); // assuming you have an AuthMiddleware class
// setup
const baseServiceRepo = new BaseServiceRepositoryImpl();
const offeresServiceRepo = new OfferedServiceRepositoryImpl();
const adminServiceManager = new AdminServiceManager(
  baseServiceRepo,
  offeresServiceRepo
);
const controller = new AdminServiceController(adminServiceManager);

// routes
/**
 * @openapi
 * /api/service/admin:
 *   post:
 *     tags: ["Admin"]
 *     summary: Add a catalog service (base service)
 *     description: The suggestions artisans see in `GET /api/service/catalog` for a trade.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title]
 *             properties:
 *               title: { type: string, example: Screen replacement }
 *               description: { type: string }
 *               bio: { type: string }
 *               trade: { type: string, example: Phones & Laptops }
 *               sortOrder: { type: integer, example: 1, description: Lower shows first when counts tie }
 *     responses:
 *       201:
 *         description: Created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data: { type: object }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post(
  "/",
  authMiddleware.protect,
  requireRole("ADMIN"),
  controller.createBaseService
);
/**
 * @openapi
 * /api/service/admin/getAll:
 *   get:
 *     tags: ["Catalog & insights"]
 *     summary: All catalog services (base services)
 *     description: No login needed.
 *     responses:
 *       200:
 *         description: Base services
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data: { type: array, items: { type: object } }
 */
router.get("/getAll", controller.getAllBaseServices);
/**
 * @openapi
 * /api/service/admin/get/{id}:
 *   get:
 *     tags: ["Catalog & insights"]
 *     summary: One catalog service
 *     description: No login needed.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The base service
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data: { type: object }
 */
router.get("/get/:id", controller.getBaseServiceById);
/**
 * @openapi
 * /api/service/admin/getOffered/{id}:
 *   get:
 *     tags: ["Legacy"]
 *     summary: One offered base service
 *     deprecated: true
 *     description: Belongs to the old offer-base-service flow. Use `GET /api/service/{serviceId}`.
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The offered service
 */
router.get("/getOffered/:id", controller.getOfferedServiceById);
/**
 * @openapi
 * /api/service/admin/delete/{id}:
 *   delete:
 *     tags: ["Admin"]
 *     summary: Remove a catalog service
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Deleted
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.delete(
  "/delete/:id",
  authMiddleware.protect,
  requireRole("ADMIN"),
  controller.deleteBaseService
);

export { router as adminServiceRoutes };
