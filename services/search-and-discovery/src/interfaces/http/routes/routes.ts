import express, { Request, Response } from "express";
import { SearchController } from "../../controller/searchController";
import { SearchService } from "../../../application/searchService";
import axios from "axios";

const router = express.Router();
const searchService = new SearchService();
const searchController = new SearchController(searchService);

/**
 * @openapi
 * /api/search:
 *   get:
 *     tags: [Search]
 *     summary: Search artisans and services
 *     description: |
 *       Returns two separately paged lists: `data.artisans` and `data.services`.
 *
 *       Leave `keyword` empty to browse: artisans come highest rated first, services newest first.
 *
 *       Which filters apply to which list:
 *
 *       | Filter | Artisans | Services |
 *       |---|---|---|
 *       | keyword | yes | yes |
 *       | location | yes | yes (the artisan's location) |
 *       | rating | yes | yes |
 *       | category | no | yes (the artisan's trade or skill) |
 *       | minPrice / maxPrice | no | yes |
 *       | isAvailableNow | yes | no |
 *     parameters:
 *       - in: query
 *         name: keyword
 *         schema: { type: string, maxLength: 100 }
 *         description: What the client typed. Longer text is cut to 100 characters.
 *         examples:
 *           repair: { summary: "A repair", value: "iphone screen" }
 *           trade: { summary: "A trade", value: "plumber" }
 *           name: { summary: "An artisan's name", value: "Adewale" }
 *       - in: query
 *         name: location
 *         schema: { type: string, example: "Yaba" }
 *         description: Part of the artisan's location text, any case ("yaba" matches "Yaba, Lagos").
 *       - in: query
 *         name: category
 *         schema: { type: string, example: "PLUMBING" }
 *         description: |
 *           Services list only. Exact trade code (`PHONES_LAPTOPS`, `AC_FRIDGE`, `ELECTRICAL`, `PLUMBING`,
 *           `CARPENTRY`, `PAINTING`, `GENERATOR`, `TILING`, `WELDING`, `TAILORING`, `AUTO_MECHANIC`)
 *           or exact skill name, any case.
 *       - in: query
 *         name: minPrice
 *         schema: { type: number, example: 5000 }
 *         description: Services list only. Naira.
 *       - in: query
 *         name: maxPrice
 *         schema: { type: number, example: 50000 }
 *         description: Services list only. Naira.
 *       - in: query
 *         name: rating
 *         schema: { type: number, minimum: 1, maximum: 5, example: 4 }
 *         description: |
 *           Minimum average star rating (from published reviews; artisans and services with no reviews are 0, so they drop out).
 *           Updates within seconds of a review being published or deleted.
 *       - in: query
 *         name: isAvailableNow
 *         schema: { type: boolean }
 *         description: |
 *           Artisans list only. `true` keeps artisans who are open right now (Lagos time) by the business hours on their profile.
 *           Artisans who never set hours count as open Mon–Fri 09:00–17:00 (the default hours).
 *           Leave it out, or send `false`, to ignore hours.
 *       - in: query
 *         name: page
 *         schema: { type: integer, minimum: 1, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 50, default: 20 }
 *         description: Per list. Values above 50 become 50; invalid values use the default.
 *     responses:
 *       200:
 *         description: Matching artisans and services
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 data:
 *                   type: object
 *                   properties:
 *                     artisans: { $ref: "#/components/schemas/ArtisanPage" }
 *                     services: { $ref: "#/components/schemas/ServicePage" }
 *       500:
 *         description: Unexpected error
 *         content:
 *           application/json:
 *             schema: { $ref: "#/components/schemas/ErrorResponse" }
 */
router.get("/", searchController.search.bind(searchController));

export { router as searchRouter };
