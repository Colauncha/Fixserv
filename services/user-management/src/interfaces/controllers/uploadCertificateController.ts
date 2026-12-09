import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import cloudinary from "../../config/cloudinary";
import fs from "fs";
import path from "path";
import { UserRepositoryImpl } from "../../infrastructure/persistence/userRepositoryImpl";
import {
  BadRequestError,
  RedisEventBus,
  publishActivity,
  ACTIVITY_ACTIONS,
} from "@fixserv-colauncha/shared";
import { AuthService } from "../../application/services/authService";
import { JwtTokenService } from "../../infrastructure/services/jwtTokenService";
import { EmailService } from "../../infrastructure/services/emailServiceImpls";
import {
  CertificateType,
  DocumentKind,
} from "../../domain/value-objects/certificate";
import {
  buildDocumentMeta,
  parseDocumentKind,
} from "../../domain/value-objects/verification";
import { WorkshopService } from "../../application/services/workshopService";

const UPLOAD_FOLDERS: Record<DocumentKind, string> = {
  [DocumentKind.SKILL]: "fixserv/artisan_certificates",
  [DocumentKind.GOVERNMENT_ID]: "fixserv/artisan_verification/id",
  [DocumentKind.WORKSHOP_PHOTO]: "fixserv/artisan_verification/workshop",
  [DocumentKind.PROOF_OF_ADDRESS]: "fixserv/artisan_verification/address",
};
import {
  cleanupTempFile,
  uploadToCloudinary,
} from "../../config/cloudinaryUpload";

const eventBus = RedisEventBus.instance(process.env.REDIS_URL);

const userRepository = new UserRepositoryImpl();
const tokenService = new JwtTokenService();
const emailService = new EmailService();
const authService = new AuthService(userRepository, tokenService, emailService);

/**
 * Upload multiple certificates for an artisan
 * POST /api/artisan/:id/upload-certificates
 */
/*
export const uploadCertificates = async (req: Request, res: Response) => {
  const artisanId = req.params.id;
  const currentUser = req.currentUser!;

  // Authorization check
  if (currentUser.id !== artisanId && currentUser.role !== "ADMIN") {
    throw new BadRequestError(
      "You are not authorized to upload certificates for this artisan",
    );
  }

  // Verify user is an artisan
  const user = await authService.findUserById(artisanId, "ARTISAN");
  if (user.role !== "ARTISAN") {
    throw new BadRequestError("Only artisans can upload certificates");
  }

  const files = req.files as Express.Multer.File[];
  const { certificateNames } = req.body; // JSON array of names for each certificate

  if (!files || files.length === 0) {
    throw new BadRequestError("At least one certificate file is required");
  }

  if (files.length > 5) {
    // Limit per upload
    throw new BadRequestError("Maximum 5 certificates can be uploaded at once");
  }

  // Parse certificate names if provided
  let names: string[] = [];
  if (certificateNames) {
    try {
      names = JSON.parse(certificateNames);
    } catch (error) {
      throw new BadRequestError("Invalid certificate names format");
    }
  }

  try {
    const uploadedCertificates = [];

    // Process each file
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const certificateName = names[i] || `Certificate ${i + 1}`;

      // Determine file type
      const fileExtension = path.extname(file.originalname).toLowerCase();
      const isPDF = fileExtension === ".pdf";
      const isImage = [".jpg", ".jpeg", ".png", ".webp"].includes(
        fileExtension,
      );

      if (!isPDF && !isImage) {
        // Clean up already processed files
        files.forEach((f) => {
          if (fs.existsSync(f.path)) {
            fs.unlinkSync(f.path);
          }
        });
        throw new BadRequestError(
          "Only PDF and image files (JPG, PNG, WEBP) are allowed",
        );
      }

      // Upload to Cloudinary
      const uploadOptions: any = {
        folder: "fixserv/artisan_certificates",
        resource_type: isPDF ? "raw" : "image",
      };

      const result = await cloudinary.uploader.upload(file.path, uploadOptions);

      // Create certificate object
      const certificate = {
        id: uuidv4(),
        name: certificateName,
        fileUrl: result.secure_url,
        fileType: isPDF ? CertificateType.PDF : CertificateType.IMAGE,
        uploadedAt: new Date(),
        status: "PENDING", // Always pending for review
      };

      // Add to database
      await userRepository.addCertificate(artisanId, certificate);
      uploadedCertificates.push(certificate);

      // Delete local temporary file
      fs.unlinkSync(path.resolve(file.path));
    }

    // Invalidate cache and get fresh data
    await authService.invalidateUserCache(artisanId);
    const freshUser = await authService.findUserById(artisanId, "ARTISAN");

    // Notify admin (optional - you can implement this later)
    // await emailService.notifyAdminOfPendingCertificates(artisanId, uploadedCertificates.length);

    res.status(200).json({
      success: true,
      message: `${uploadedCertificates.length} certificate(s) uploaded successfully and submitted for review`,
      certificates: uploadedCertificates,
      user: freshUser.toJSON(),
    });
  } catch (error: any) {
    console.error("Error uploading certificates:", error);

    // Clean up any remaining temporary files
    if (files) {
      files.forEach((file) => {
        if (fs.existsSync(file.path)) {
          fs.unlinkSync(file.path);
        }
      });
    }

    throw new BadRequestError(error.message || "Failed to upload certificates");
  }
};
*/

/* latest
export const uploadCertificates = async (req: Request, res: Response) => {
  const artisanId = req.params.id;
  const currentUser = req.currentUser!;

  if (currentUser.id !== artisanId && currentUser.role !== "ADMIN") {
    throw new BadRequestError(
      "You are not authorized to upload certificates for this artisan",
    );
  }

  const user = await authService.findUserById(artisanId, "ARTISAN");
  if (user.role !== "ARTISAN") {
    throw new BadRequestError("Only artisans can upload certificates");
  }

  const files = req.files as Express.Multer.File[];

  if (!files || files.length === 0) {
    throw new BadRequestError("At least one certificate file is required");
  }

  if (files.length > 5) {
    // Clean up all files
    files.forEach((f) => cleanupTempFile(f.path));
    throw new BadRequestError("Maximum 5 certificates can be uploaded at once");
  }

  let names: string[] = [];
  if (req.body.certificateNames) {
    try {
      names = JSON.parse(req.body.certificateNames);
    } catch {
      files.forEach((f) => cleanupTempFile(f.path));
      throw new BadRequestError("Invalid certificate names format");
    }
  }

  const uploadedCertificates = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const certificateName = names[i] || `Certificate ${i + 1}`;

    const fileExtension = path.extname(file.originalname).toLowerCase();
    const isPDF =
      fileExtension === ".pdf" || file.mimetype === "application/pdf";
    const isImage = [
      "image/jpeg",
      "image/jpg",
      "image/png",
      "image/webp",
    ].includes(file.mimetype);

    if (!isPDF && !isImage) {
      // Clean up remaining files
      files.slice(i).forEach((f) => cleanupTempFile(f.path));
      throw new BadRequestError(
        "Only PDF and image files (JPG, PNG, WEBP) are allowed",
      );
    }

    const fileUrl = await uploadToCloudinary(file.path, {
      folder: "fixserv/artisan_certificates",
      resourceType: isPDF ? "raw" : "image",
      maxFileSizeMB: isPDF ? 10 : 5,
      // Images get compressed, PDFs uploaded as-is
      ...(!isPDF && {
        transformation: [
          { width: 1200, crop: "limit" },
          { quality: "auto:good" },
          { fetch_format: "auto" },
        ],
      }),
    });

    const certificate = {
      id: uuidv4(),
      name: certificateName,
      fileUrl,
      fileType: isPDF ? CertificateType.PDF : CertificateType.IMAGE,
      uploadedAt: new Date(),
      status: "PENDING",
    };

    await userRepository.addCertificate(artisanId, certificate);
    uploadedCertificates.push(certificate);
  }

  await authService.invalidateUserCache(artisanId);
  const freshUser = await authService.findUserById(artisanId, "ARTISAN");

  res.status(200).json({
    success: true,
    message: `${uploadedCertificates.length} certificate(s) uploaded successfully and submitted for review`,
    certificates: uploadedCertificates,
    user: freshUser.toJSON(),
  });
};
*/

export const uploadCertificates = async (req: Request, res: Response) => {
  const artisanId = req.params.id;
  const currentUser = req.currentUser!;

  if (currentUser.id !== artisanId && currentUser.role !== "ADMIN") {
    throw new BadRequestError(
      "You are not authorized to upload certificates for this artisan",
    );
  }

  const user = await authService.findUserById(artisanId, "ARTISAN");
  if (user.role !== "ARTISAN") {
    throw new BadRequestError("Only artisans can upload certificates");
  }

  const files = req.files as Express.Multer.File[];

  if (!files || files.length === 0) {
    throw new BadRequestError("At least one certificate file is required");
  }

  if (files.length > 5) {
    throw new BadRequestError("Maximum 5 certificates can be uploaded at once");
  }

  // kind: SKILL (default) | GOVERNMENT_ID | WORKSHOP_PHOTO | PROOF_OF_ADDRESS
  const kind = parseDocumentKind(req.body.kind);
  if (kind !== DocumentKind.SKILL) {
    return uploadVerificationDocument(req, res, artisanId, kind, files);
  }

  let names: string[] = [];
  if (req.body.certificateNames) {
    try {
      names = JSON.parse(req.body.certificateNames);
    } catch {
      throw new BadRequestError("Invalid certificate names format");
    }
  }

  const uploadedCertificates = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const certificateName = names[i] || `Certificate ${i + 1}`;
    const isPDF = file.mimetype === "application/pdf";

    const fileUrl = await uploadToCloudinary(file, {
      folder: "fixserv/artisan_certificates",
      resourceType: isPDF ? "raw" : "image",
      maxFileSizeMB: isPDF ? 10 : 5,
      ...(!isPDF && {
        transformation: [
          { width: 1200, crop: "limit" },
          { quality: "auto:good" },
          { fetch_format: "auto" },
        ],
      }),
    });

    // No fs.unlinkSync needed
    const certificate = {
      id: uuidv4(),
      name: certificateName,
      fileUrl,
      fileType: isPDF ? CertificateType.PDF : CertificateType.IMAGE,
      uploadedAt: new Date(),
      status: "PENDING",
    };

    await userRepository.addCertificate(artisanId, certificate);
    uploadedCertificates.push(certificate);
  }

  const { verification } = await WorkshopService.refresh(artisanId);
  const freshUser = await authService.findUserById(artisanId, "ARTISAN");

  res.status(200).json({
    success: true,
    message: `${uploadedCertificates.length} certificate(s) uploaded successfully`,
    certificates: uploadedCertificates,
    verification,
    user: freshUser.toJSON(),
  });
};

/**
 * ID / workshop photo / proof of address: one file per request. It replaces
 * the previous document of the same kind (and photo slot).
 * Extra multipart fields:
 *   GOVERNMENT_ID:    idType = NIN_SLIP | NIN_CARD | VOTERS_CARD | DRIVERS_LICENCE | INTERNATIONAL_PASSPORT
 *   WORKSHOP_PHOTO:   slot = FRONT | INSIDE, takenAt (ISO), latitude, longitude  (camera only)
 *   PROOF_OF_ADDRESS: docType = SHOP_RENT_RECEIPT | UTILITY_BILL | MARKET_ASSOCIATION_CARD | BUSINESS_REGISTRATION,
 *                     issuedAt (date printed on the document, last 6 months)
 */
async function uploadVerificationDocument(
  req: Request,
  res: Response,
  artisanId: string,
  kind: DocumentKind,
  files: Express.Multer.File[],
) {
  if (files.length !== 1) {
    throw new BadRequestError("Upload one file at a time for this document");
  }
  const file = files[0];
  const isPDF = file.mimetype === "application/pdf";

  // Validate everything before uploading anything
  const pin = await WorkshopService.getPin(artisanId);
  const { name, meta } = buildDocumentMeta(kind, req.body, file, pin);
  const replaces = await WorkshopService.documentsReplacedBy(
    artisanId,
    kind,
    meta,
  );

  const fileUrl = await uploadToCloudinary(file, {
    folder: UPLOAD_FOLDERS[kind],
    resourceType: isPDF ? "raw" : "image",
    maxFileSizeMB: isPDF ? 10 : 5,
    ...(!isPDF && {
      transformation: [
        { width: 1600, crop: "limit" },
        { quality: "auto:good" },
        { fetch_format: "auto" },
      ],
    }),
  });

  const document = {
    id: uuidv4(),
    kind,
    meta,
    name,
    fileUrl,
    fileType: isPDF ? CertificateType.PDF : CertificateType.IMAGE,
    uploadedAt: new Date(),
    status: "PENDING",
  };
  await userRepository.addCertificate(artisanId, document);
  await WorkshopService.removeDocuments(artisanId, replaces);

  const { verification } = await WorkshopService.refresh(artisanId);
  res.status(200).json({
    success: true,
    message: replaces.length
      ? `${name} replaced and sent for review`
      : `${name} uploaded and sent for review`,
    document,
    verification,
  });
}

/**
 * Delete a certificate
 * DELETE /api/artisan/:id/certificates/:certificateId
 */
export const deleteCertificate = async (req: Request, res: Response) => {
  const artisanId = req.params.id;
  const certificateId = req.params.certificateId;
  const currentUser = req.currentUser!;

  // Authorization check
  if (currentUser.id !== artisanId && currentUser.role !== "ADMIN") {
    throw new BadRequestError(
      "You are not authorized to delete certificates for this artisan",
    );
  }

  try {
    await userRepository.removeCertificate(artisanId, certificateId);

    // Recompute workshop status (this also clears the user cache)
    await WorkshopService.refresh(artisanId);
    const freshUser = await authService.findUserById(artisanId, "ARTISAN");

    res.status(200).json({
      success: true,
      message: "Certificate deleted successfully",
      user: freshUser.toJSON(),
    });
  } catch (error: any) {
    console.error("Error deleting certificate:", error);
    throw new BadRequestError(error.message || "Failed to delete certificate");
  }
};

/**
 * Get artisan's certificates
 */
export const getArtisanCertificates = async (req: Request, res: Response) => {
  const artisanId = req.params.id;

  try {
    const user = await authService.findUserById(artisanId, "ARTISAN");

    if (user.role !== "ARTISAN") {
      throw new BadRequestError("User is not an artisan");
    }
    // Owner/admin see every document + the verification checklist.
    // Everyone else sees skill certificates only (never ID or workshop docs).
    const viewer = req.currentUser!;
    const isOwnerOrAdmin = viewer.id === artisanId || viewer.role === "ADMIN";
    const certificates = user
      .getCertificates()
      .filter((cert) => isOwnerOrAdmin || cert.kind === DocumentKind.SKILL);

    // Convert to JSON format
    const certificatesJSON = certificates.map((cert) => cert.toJSON());
    const owner = isOwnerOrAdmin
      ? await WorkshopService.getForOwner(artisanId)
      : null;

    // Count by status
    const pendingCount = certificatesJSON.filter(
      (c: any) => c.status === "PENDING",
    ).length;
    const approvedCount = certificatesJSON.filter(
      (c: any) => c.status === "APPROVED",
    ).length;
    const rejectedCount = certificatesJSON.filter(
      (c: any) => c.status === "REJECTED",
    ).length;

    res.status(200).json({
      success: true,
      artisanId,
      totalCertificates: certificatesJSON.length,
      pendingCount,
      approvedCount,
      rejectedCount,
      certificates: certificatesJSON,
      // "Verification" screen (owner/admin only)
      ...(owner && {
        verification: owner.verification,
        workshop: owner.workshop,
      }),
    });
  } catch (error: any) {
    console.error("Error fetching certificates:", error);
    throw new BadRequestError(error.message || "Failed to fetch certificates");
  }
};

/**
 * ADMIN: Review certificate (approve/reject)
 * PATCH /api/admin/artisan/:id/certificates/:certificateId/review
 */
export const reviewCertificate = async (req: Request, res: Response) => {
  const artisanId = req.params.id;
  const certificateId = req.params.certificateId;
  const { status, rejectionReason } = req.body;
  const adminId = req.currentUser!.id;

  if (!status || !["APPROVED", "REJECTED"].includes(status)) {
    throw new BadRequestError('Status must be either "APPROVED" or "REJECTED"');
  }

  if (status === "REJECTED" && !rejectionReason) {
    throw new BadRequestError("Rejection reason is required");
  }

  try {
    await userRepository.updateCertificateStatus(
      artisanId,
      certificateId,
      status,
      adminId,
      rejectionReason,
    );

    // Invalidate cache and get fresh data
    await authService.invalidateUserCache(artisanId);
    const freshUser = await authService.findUserById(artisanId, "ARTISAN");

    // Send notification to artisan (optional)
    // await emailService.notifyArtisanOfCertificateReview(
    //   freshUser.email,
    //   status,
    //   rejectionReason
    // );

    // Find the reviewed certificate from the fresh user data
    const reviewedCertificate = freshUser
      .getCertificates()
      .find((c) => c.id === certificateId);

    // ── Emit event to notification-service ───
    try {
      if (status === "APPROVED") {
        // 1. Notify artisan of approval
        await eventBus.publish("user_events", {
          eventName: "CertificateApprovedEvent",
          payload: {
            userId: artisanId,
            certificateId,
            certificateName: reviewedCertificate?.name ?? "Certificate",
            kind: reviewedCertificate?.kind ?? "SKILL",
            approvedBy: adminId,
            approvedAt: new Date(),
          },
        });

        // 2. Also trigger artisan verification bonus in wallet-service
        //    An artisan is "verified" the moment their FIRST certificate
        //    is approved. The wallet-service handler guards against double-awarding.
        // Only a skill certificate or an ID makes the artisan "verified"
        // (workshop photos / proof of address do not).
        if (
          reviewedCertificate?.kind === DocumentKind.SKILL ||
          reviewedCertificate?.kind === DocumentKind.GOVERNMENT_ID
        ) {
          await eventBus.publish("user_events", {
            eventName: "ArtisanVerifiedEvent",
            payload: {
              userId: artisanId,
              certificateId,
              verifiedAt: new Date(),
            },
          });
        }
        console.log(
          `📢 CertificateApprovedEvent + ArtisanVerifiedEvent emitted for artisan ${artisanId}`,
        );

        await publishActivity({
          action: ACTIVITY_ACTIONS.ARTISAN_CERTIFICATE_APPROVED,
          actorId: adminId,
          actorRole: "ADMIN",
          targetId: artisanId,
          targetType: "USER",
          service: "user-management",
          metadata: {
            certificateId,
            certificateName: reviewedCertificate?.name,
          },
        });
      } else {
        // Notify artisan of rejection
        await eventBus.publish("user_events", {
          eventName: "CertificateRejectedEvent",
          payload: {
            userId: artisanId,
            certificateId,
            certificateName: reviewedCertificate?.name ?? "Certificate",
            kind: reviewedCertificate?.kind ?? "SKILL",
            rejectionReason,
            rejectedBy: adminId,
            rejectedAt: new Date(),
          },
        });
        console.log(
          `📢 CertificateRejectedEvent emitted for artisan ${artisanId}`,
        );

        await publishActivity({
          action: ACTIVITY_ACTIONS.ARTISAN_CERTIFICATE_REJECTED,
          actorId: adminId,
          actorRole: "ADMIN",
          targetId: artisanId,
          targetType: "USER",
          service: "user-management",
          metadata: { certificateId, rejectionReason },
        });
      }
    } catch (eventError) {
      // Never let event failure break the core review response
      console.error("Failed to emit certificate review event:", eventError);
    }

    // The workshop becomes VERIFIED when its last missing approval lands
    const { verification } = await WorkshopService.refresh(artisanId);

    res.status(200).json({
      success: true,
      message: `${reviewedCertificate?.name ?? "Certificate"} ${status.toLowerCase()} successfully`,
      verification,
      user: freshUser.toJSON(),
    });
  } catch (error: any) {
    console.error("Error reviewing certificate:", error);
    throw new BadRequestError(error.message || "Failed to review certificate");
  }
};

/**
 * ADMIN: Get all artisans with pending certificates
 * GET /api/admin/certificates/pending
 */
export const getPendingCertificates = async (req: Request, res: Response) => {
  const page = parseInt(req.query.page as string) || 1;
  const limit = parseInt(req.query.limit as string) || 10;
  // optional ?kind=SKILL|GOVERNMENT_ID|WORKSHOP_PHOTO|PROOF_OF_ADDRESS
  const kindFilter = req.query.kind ? parseDocumentKind(req.query.kind) : null;

  try {
    const result = await userRepository.getArtisansWithPendingCertificates(
      page,
      limit,
    );

    // Extract pending certificates from each artisan
    const artisansWithCertificates = result.artisans
      .map((artisan) => {
        const artisanJSON = artisan.toJSON();
        const pendingCertificates = (artisanJSON.certificates || []).filter(
          (cert: any) =>
            cert.status === "PENDING" &&
            (!kindFilter || (cert.kind ?? "SKILL") === kindFilter),
        );

        return {
          artisanId: artisan.id,
          artisanName: artisan.fullName, // compare with the ID / proof of address
          artisanEmail: artisan.email,
          businessName: (artisan as any).businessName,
          location: (artisan as any).location,
          // exact address + pin, to check the photos (meta.distanceM) and proof of address
          workshop: artisan.workshop ?? null,
          pendingCertificates,
        };
      })
      .filter((a) => a.pendingCertificates.length > 0);

    res.status(200).json({
      success: true,
      results: artisansWithCertificates.length,
      total: result.total,
      currentPage: page,
      totalPages: Math.ceil(result.total / limit),
      artisans: artisansWithCertificates,
    });
  } catch (error: any) {
    console.error("Error fetching pending certificates:", error);
    throw new BadRequestError(
      error.message || "Failed to fetch pending certificates",
    );
  }
};

/**
 * ADMIN: Get certificate statistics
 * GET /api/admin/certificates/stats
 */
export const getCertificateStats = async (req: Request, res: Response) => {
  try {
    const pendingCertificates =
      await userRepository.getAllPendingCertificates();

    const totalPending = pendingCertificates.reduce(
      (sum, artisan) => sum + artisan.certificates.length,
      0,
    );

    res.status(200).json({
      success: true,
      stats: {
        totalArtisansWithPendingCertificates: pendingCertificates.length,
        totalPendingCertificates: totalPending,
      },
      artisans: pendingCertificates,
    });
  } catch (error: any) {
    console.error("Error fetching certificate stats:", error);
    throw new BadRequestError(
      error.message || "Failed to fetch certificate statistics",
    );
  }
};
