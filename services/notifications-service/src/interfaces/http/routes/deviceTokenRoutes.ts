import { Router } from "express";
import { DeviceTokenController } from "../../controllers/deviceTokenController";
import { AuthMiddleware, requireRole } from "@fixserv-colauncha/shared";

const router = Router();
const authMiddleware = new AuthMiddleware();

// Register FCM token after login
router.post(
  "/device-token",
  authMiddleware.protect,
  DeviceTokenController.registerToken,
);

// Remove FCM token on logout
router.delete(
  "/device-token",
  authMiddleware.protect,
  DeviceTokenController.removeToken,
);

//test
router.post(
  "/test-push",
  authMiddleware.protect,
  requireRole("ADMIN"),
  DeviceTokenController.testPush,
);

export { router as deviceTokenRouter };
