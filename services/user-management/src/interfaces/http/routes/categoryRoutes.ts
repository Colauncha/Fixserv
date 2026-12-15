import express from "express";
import { CategoryController } from "../../controllers/categoryController";
import { CategoryService } from "../../../application/services/categoryService";
import { UserRepositoryImpl } from "../../../infrastructure/persistence/userRepositoryImpl";
import { AuthMiddleware } from "@fixserv-colauncha/shared";
import { requireRole } from "@fixserv-colauncha/shared";
import { JwtTokenService } from "../../../infrastructure/services/jwtTokenService";
import { EmailService } from "../../../infrastructure/services/emailServiceImpls";
import { AuthService } from "../../../application/services/authService";
import { TradeService } from "../../../application/services/tradeService";
import { TradeController } from "../../controllers/tradeController";

const router = express.Router();

// Initialize dependencies
const userRepository = new UserRepositoryImpl();
const categoryService = new CategoryService(userRepository);
const emailService = new EmailService();
const tokenService = new JwtTokenService();
const authService = new AuthService(userRepository, tokenService, emailService);
const categoryController = new CategoryController(categoryService, authService);

const tradeController = new TradeController(new TradeService(authService));

const authMiddleware = new AuthMiddleware();

/**
 * Public Routes
 */

// Get all categories
router.get(
  "/categories",
  categoryController.getAllCategories.bind(categoryController),
);

// Get artisans by category
// Example: GET /api/category/artisans/category/PHONES?page=1&limit=10&location=Lagos
/**
 * @openapi
 * /api/category/artisans/category/{category}:
 *   get:
 *     summary: Get artisans by category
 *     description: Returns a list of artisans associated with the specified category.
 *     tags: [Artisans]
 *     parameters:
 *       - name: category
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: A list of artisans in the specified category.
 */
router.get(
  "/artisans/category/:category",
  categoryController.getArtisansByCategory.bind(categoryController),
);

// Search artisans with filters
// Example: POST /api/artisans/search
// Body: { categories: ["PHONES", "TABLETS"], location: "Lagos", page: 1, limit: 10 }
router.post(
  "/artisans/search",
  categoryController.searchArtisans.bind(categoryController),
);

/**
 * Trades — the fixed list + the artisan's own ("Your trade", "+ Add a trade")
 */
/**
 * @openapi
 * /api/category/trades:
 *   get:
 *     summary: Get all trades (categories) in the system
 *     description: Returns a list of all trades (categories) available in the system.
 *     tags: [Trades]
 *     responses:
 *       200:
 *         description: A list of all trades (categories).
 */
router.get("/trades", tradeController.listAll.bind(tradeController));

/**
 * @openapi
 * /api/category/my-trades:
 *   get:
 *     summary: Get the authenticated artisan's trades
 *     description: Returns a list of trades (categories) associated with the authenticated artisan.
 *     tags: [Trades]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: A list of the artisan's trades.
 *       401:
 *         description: Unauthorized.
 */
router.get(
  "/my-trades",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  tradeController.listMine.bind(tradeController),
);

/**
 * @openapi
 * /api/category/my-trades:
 *   post:
 *     summary: Add a trade to the artisan's profile
 *     description: Allows an authenticated artisan to add a trade (category) to their profile.
 *     tags: [Trades]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               trade: { type: string, example: PHONES }
 *               otherTrade: { type: string, example: "Other trade name" }
 *     responses:
 *       200:
 *         description: Trade added successfully.
 *       400:
 *         description: Invalid request parameters or trade already exists.
 *       401:
 *         description: Unauthorized.
 */
router.post(
  "/my-trades",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  tradeController.add.bind(tradeController),
);

router.delete(
  "/my-trades/:trade",
  authMiddleware.protect,
  requireRole("ARTISAN"),
  tradeController.remove.bind(tradeController),
);

/**
 * Protected Routes (Admin only)
 */

// Update artisan categories
router.patch(
  "/admin/artisan/:id/categories",
  authMiddleware.protect,
  requireRole("ADMIN"),
  categoryController.updateArtisanCategories.bind(categoryController),
);

export { router as categoryRouter };
