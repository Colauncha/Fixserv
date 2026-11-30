import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import cloudinary from "../../config/cloudinary";
import fs from "fs";
import path from "path";
import { UserService } from "../../application/services/userService";
import { UserRepositoryImpl } from "../../infrastructure/persistence/userRepositoryImpl";
import { BadRequestError, redis } from "@fixserv-colauncha/shared";
import { AuthService } from "../../application/services/authService";
import { UserRole } from "../../domain/repositories/userRepository";

import { JwtTokenService } from "../../infrastructure/services/jwtTokenService";
import { EmailService } from "../../infrastructure/services/emailServiceImpls";
import {
  cleanupTempFile,
  uploadToCloudinary,
} from "../../config/cloudinaryUpload";

const userRepository = new UserRepositoryImpl();
const userService = new UserService(userRepository);
const tokenService = new JwtTokenService();
const emailService = new EmailService();

const authService = new AuthService(userRepository, tokenService, emailService);

export const uploadProfilePicture = async (req: Request, res: Response) => {
  const userId = req.params.id;

  if (!req.file) {
    throw new BadRequestError("No file uploaded");
  }

  if (req.currentUser!.id !== userId && req.currentUser!.role !== "ADMIN") {
    throw new BadRequestError("You are not authorized to update this profile");
  }

  // Pass the whole file object — no path needed
  const imageUrl = await uploadToCloudinary(req.file, {
    folder: "fixserv/profile_pictures",
    resourceType: "image",
    maxFileSizeMB: 5,
    transformation: [
      { width: 400, height: 400, crop: "fill", gravity: "face" },
      { quality: "auto:good" },
      { fetch_format: "auto" },
    ],
  });

  // No fs.unlinkSync needed — nothing was written to disk
  // Use the token's role when the user updates their own picture
  // (an ADMIN updating someone else → role unknown → first profile found).
  // The picture is copied to the other profile automatically in repository save().
  const role =
    req.currentUser!.id === userId
      ? (req.currentUser!.role as UserRole)
      : undefined;
  const updatedUser = await userService.updateProfilePicture(
    userId,
    imageUrl,
    role,
  );
  await authService.invalidateUserCache(userId);
  const freshUser = await authService.findUserById(userId, role);

  res.status(200).json({
    success: true,
    imageUrl,
    message: "Profile picture uploaded successfully",
    user: freshUser.toJSON(),
  });
};

export const uploadProducts = async (req: Request, res: Response) => {
  const clientId = req.params.id;
  const currentUser = req.currentUser!.id;

  if (currentUser !== clientId) {
    throw new BadRequestError("You are not authorized to upload products");
  }

  const { description, objectName } = req.body;
  const file = req.file;

  if (!file) {
    throw new BadRequestError("Image file is required");
  }

  if (!description || !objectName) {
    cleanupTempFile(file.path);
    throw new BadRequestError("Description and object name are required");
  }

  // Upload with compression
  // const imageUrl = await uploadToCloudinary(file.path, {
  const imageUrl = await uploadToCloudinary(file, {
    folder: "fixserv/uploaded_products",
    resourceType: "image",
    maxFileSizeMB: 5,
    transformation: [
      { width: 800, height: 800, crop: "limit" }, // max 800x800, keep aspect ratio
      { quality: "auto:good" },
      { fetch_format: "auto" },
    ],
  });

  const product = {
    id: uuidv4(),
    imageUrl,
    description,
    objectName,
    uploadedAt: new Date(),
  };

  await userRepository.addUploadedProduct(clientId, product);
  await authService.invalidateUserCache(clientId);
  const freshUser = await authService.findUserById(clientId, "CLIENT");

  res.status(200).json({
    success: true,
    message: "Product uploaded successfully",
    product,
    user: freshUser.toJSON(),
  });
};
