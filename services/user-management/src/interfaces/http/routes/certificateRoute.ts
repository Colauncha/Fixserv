import express, { Request, Response } from "express";
import {
  uploadCertificates,
  deleteCertificate,
  getArtisanCertificates,
  reviewCertificate,
  getPendingCertificates,
  getCertificateStats,
} from "../../../interfaces/controllers/uploadCertificateController";
import {
  upload,
  certificateUpload,
} from "../../../interfaces/middlewares/multerMiddleware";
import { AuthMiddleware, requireRole } from "@fixserv-colauncha/shared";

const authMiddleware = new AuthMiddleware();
const router = express.Router();

/**
 * ARTISAN ROUTES
 */

// Upload multiple certificates
// POST /api/artisan/:id/upload-certificates
// Body (multipart/form-data):
//   - files: certificate files (max 5)
//   - certificateNames: JSON array of names ["Certificate 1", "Certificate 2"]

/**
 * @openapi
 * /api/certificate/{artisanId}/upload-certificates:
 *   post:
 *     summary: Upload Artisan Certificates and Verification Documents
 *     description: |
 *       Allows an authenticated artisan to upload professional certificates
 *       and verification documents for administrative review.
 *
 *       Supported document kinds:
 *       - SKILL: Professional certificates and credentials (up to 5 files).
 *       - GOVERNMENT_ID: Government-issued identification (exactly 1 file).
 *       - WORKSHOP_PHOTO: Workshop photos (FRONT and INSIDE slots).
 *       - PROOF_OF_ADDRESS: Documents verifying the artisan's workshop address.
 *
 *       All uploaded documents are stored on Cloudinary.
 *       Skill certificates are initially assigned a PENDING verification status.
 *
 *       IMPORTANT:
 *       - WORKSHOP_PHOTO uploads require the artisan's workshop address
 *         and location pin to be configured beforehand.
 *       - Workshop photos must be taken within 150 metres of the registered
 *         workshop location and submitted within 15 minutes of capture.
 *
 *     tags: [Certificates]
 *
 *     security:
 *       - bearerAuth: []
 *
 *     parameters:
 *       - in: path
 *         name: artisanId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Unique identifier of the artisan uploading the documents.
 *
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required:
 *               - certificates
 *             properties:
 *               kind:
 *                 type: string
 *                 enum:
 *                   - SKILL
 *                   - GOVERNMENT_ID
 *                   - WORKSHOP_PHOTO
 *                   - PROOF_OF_ADDRESS
 *                 default: SKILL
 *                 description: Type of document being uploaded. Defaults to SKILL.
 *
 *               certificateNames:
 *                 type: string
 *                 example: '["Samsung Repair Cert","iPhone Board Level"]'
 *                 description: |
 *                   JSON-encoded array of certificate names.
 *                   Required for SKILL uploads. The number of names must
 *                   match the number of uploaded files.
 *
 *               idType:
 *                 type: string
 *                 enum:
 *                   - NIN_SLIP
 *                   - NIN_CARD
 *                   - VOTERS_CARD
 *                   - DRIVERS_LICENCE
 *                   - INTERNATIONAL_PASSPORT
 *                 description: Required for GOVERNMENT_ID uploads.
 *
 *               slot:
 *                 type: string
 *                 enum:
 *                   - FRONT
 *                   - INSIDE
 *                 description: Required for WORKSHOP_PHOTO uploads.
 *
 *               takenAt:
 *                 type: string
 *                 format: date-time
 *                 example: "{{$isoTimestamp}}"
 *                 description: Capture timestamp of the workshop photo. Must be less than 15 minutes old.
 *
 *               latitude:
 *                 type: number
 *                 example: 6.5965
 *                 description: Latitude where the workshop photo was captured.
 *
 *               longitude:
 *                 type: number
 *                 example: 3.3421
 *                 description: Longitude where the workshop photo was captured.
 *
 *               docType:
 *                 type: string
 *                 enum:
 *                   - SHOP_RENT_RECEIPT
 *                   - UTILITY_BILL
 *                   - MARKET_ASSOCIATION_CARD
 *                   - BUSINESS_REGISTRATION
 *                 description: Required for PROOF_OF_ADDRESS uploads.
 *
 *               issuedAt:
 *                 type: string
 *                 format: date
 *                 example: "2026-11-01"
 *                 description: Document issue date. Must be within the last 6 months and not in the future.
 *
 *               certificates:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: binary
 *                 description: |
 *                   Document files to upload.
 *                   - SKILL: Up to 5 files.
 *                   - GOVERNMENT_ID: Exactly 1 file (image or PDF).
 *                   - WORKSHOP_PHOTO: Exactly 1 JPG, PNG or WEBP image per request.
 *                   - PROOF_OF_ADDRESS: Exactly 1 file (image or PDF).
 *
 *     responses:
 *       200:
 *         description: Documents uploaded successfully. Returns the updated artisan profile.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                   example: Certificates uploaded successfully
 *                 user:
 *                   type: object
 *                   description: Updated artisan profile, including uploaded certificates.
 *
 *       400:
 *         description: Invalid document type, missing fields, invalid file count, unsupported file format, or failed location/date validation.
 *
 *       401:
 *         description: Authentication required or invalid authorization token.
 *
 *       403:
 *         description: User is not authorized to upload documents for this artisan.
 *
 *       404:
 *         description: Artisan not found.
 *
 *       500:
 *         description: Internal server error during document upload.
 */
router.post(
  "/:id/upload-certificates",
  authMiddleware.protect,
  requireRole("ARTISAN", "ADMIN"),
  // upload.array("certificates", 5), // Accept up to 5 files
  // (req: Request, res: Response, next) => {
  //   Promise.resolve(uploadCertificates(req, res)).catch(next);
  // },
  certificateUpload.array("certificates", 5), // Accept up to 5 files
  uploadCertificates,
);

// Get artisan's certificates

/**
 * @openapi
 * /api/certificate/{artisanId}/certificates:
 *   get:
 *     summary: Get all certificates for a specific artisan
 *     description: |
 *       Allows an authenticated artisan or admin to retrieve all certificates
 *       associated with a specific artisan, including their verification status.
 *     tags: [Certificates]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: artisanId
 *         required: true
 *         schema:
 *           type: string
 *         description: Unique identifier of the artisan whose certificates are being retrieved.
 *     responses:
 *       200:
 *         description: Successfully retrieved the artisan's certificates.
 *       401:
 *         description: Authentication required or invalid authorization token.
 */
router.get(
  "/:id/certificates",
  authMiddleware.protect,
  (req: Request, res: Response, next) => {
    Promise.resolve(getArtisanCertificates(req, res)).catch(next);
  },
);

// Delete a certificate
// DELETE /api/certificate/:id/certificates/:certificateId

/**
 * @openapi
 * /api/certificate/{artisanId}/certificates/{certificateId}:
 *   delete:
 *     summary: Delete a specific certificate for an artisan
 *     description: |
 *       Allows an authenticated artisan or admin to delete a specific certificate
 *       associated with a particular artisan.
 *     tags: [Certificates]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: artisanId
 *         required: true
 *         schema:
 *           type: string
 *         description: Unique identifier of the artisan whose certificate is being deleted.
 *       - in: path
 *         name: certificateId
 *         required: true
 *         schema:
 *           type: string
 *         description: The certificate to delete.
 *     responses:
 *       200:
 *         description: Certificate deleted successfully.
 *       400:
 *         description: Invalid request parameters or certificate not found.
 *       401:
 *         description: Authentication required or invalid authorization token.
 *       403:
 *         description: User is not authorized to delete this certificate.
 *       404:
 *         description: Certificate not found.
 */
router.delete(
  "/:id/certificates/:certificateId",
  authMiddleware.protect,
  requireRole("ARTISAN", "ADMIN"),
  (req: Request, res: Response, next) => {
    Promise.resolve(deleteCertificate(req, res)).catch(next);
  },
);

/**
 * ADMIN ROUTES
 */

// Review a certificate (approve/reject)
// PATCH /api/admin/artisan/:id/certificates/:certificateId/review
// Body: { status: "APPROVED" | "REJECTED", rejectionReason?: string }

/**
 * @openapi
 * /api/certificate/admin/artisan/{artisanId}/certificates/{certificateId}/review:
 *   patch:
 *     tags: [Certificates]
 *     summary: Review a certificate (approve/reject)
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: artisanId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: certificateId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [APPROVED, REJECTED]
 *               rejectionReason:
 *                 type: string
 *     responses:
 *       200:
 *         description: Certificate reviewed successfully.
 *       400:
 *         description: Invalid request parameters.
 *       401:
 *         description: Authentication required or invalid authorization token.
 *       403:
 *         description: User is not authorized to review this certificate.
 */
router.patch(
  "/admin/artisan/:id/certificates/:certificateId/review",
  authMiddleware.protect,
  requireRole("ADMIN"),
  (req: Request, res: Response, next) => {
    Promise.resolve(reviewCertificate(req, res)).catch(next);
  },
);

// Get all artisans with pending certificates
// GET /api/admin/certificates/pending?page=1&limit=10
/**
 * @openapi
 * /api/certificate/admin/certificates/pending:
 *   get:
 *     tags: [Certificates]
 *     summary: Get all artisans with pending certificates
 *     description: |
 *       Retrieve a list of all artisans who have pending certificates for review.
 *       Query parameters can be used for pagination (page and limit).
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: page
 *         in: query
 *         required: false
 *         schema:
 *           type: integer
 *       - name: limit
 *         in: query
 *         required: false
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Artisans with pending certificates.
 *       401:
 *         description: Authentication required or invalid authorization token.
 *       403:
 *         description: Admins only.
 */
router.get(
  "/admin/certificates/pending",
  authMiddleware.protect,
  requireRole("ADMIN"),
  (req: Request, res: Response, next) => {
    Promise.resolve(getPendingCertificates(req, res)).catch(next);
  },
);

// Get certificate statistics
// GET /api/admin/certificates/stats
router.get(
  "/admin/certificates/stats",
  authMiddleware.protect,
  requireRole("ADMIN"),
  (req: Request, res: Response, next) => {
    Promise.resolve(getCertificateStats(req, res)).catch(next);
  },
);

export { router as certificateRouter };
