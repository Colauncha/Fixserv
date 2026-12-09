import express, { Request, Response } from "express";
import {
  uploadProfilePicture,
  uploadProducts,
} from "../../../interfaces/controllers/uploadPictureController";
import {
  imageUpload,
  upload,
} from "../../../interfaces/middlewares/multerMiddleware";
import { AuthMiddleware, requireRole } from "@fixserv-colauncha/shared";
const authMiddleware = new AuthMiddleware();
const router = express.Router();

/**
 * @openapi
 * /api/upload/{id}/profile-picture:
 *   post:
 *     summary: Upload a profile picture for a user
 *     description: Allows an authenticated user to upload a profile picture.
 *     tags: [Upload]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               profilePicture:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Profile picture uploaded successfully.
 *       400:
 *         description: Invalid request parameters or file format.
 *       401:
 *         description: Authentication required or invalid authorization token.
 */
router.post(
  "/:id/profile-picture",
  authMiddleware.protect,
  // upload.single("profilePicture"),
  imageUpload.single("profilePicture"),
  //(req: Request, res: Response, next) => {
  //  Promise.resolve(uploadProfilePicture(req, res)).//catch(next);
  //}
  uploadProfilePicture,
);

/**
 * @openapi
 * /api/upload/{clientId}/upload-products:
 *   post:
 *     summary: Upload product images for a client user
 *     description: Allows an authenticated client user to upload product images.
 *     tags: [Upload]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: clientId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               productImage:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Product images uploaded successfully.
 *       400:
 *         description: Invalid request parameters or file format.
 *       401:
 *         description: Authentication required or invalid authorization token.
 */
router.post(
  "/:id/upload-products",
  authMiddleware.protect,
  requireRole("CLIENT"),
  // upload.single("productImage"),
  // (req: Request, res: Response, next) => {
  //   Promise.resolve(uploadProducts(req, res)).catch(next);
  // },
  imageUpload.single("productImage"),
  uploadProducts,
);

export { router as uploadRouter };
