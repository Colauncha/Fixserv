import { Router } from "express";
import { body } from "express-validator";
import {
  AuthMiddleware,
  requireRole,
  ValidateRequest,
} from "@fixserv-colauncha/shared";
import { ChatController } from "../../controller/chatController";
import { ChatService } from "../../../application/services/chatService";
import { ChatRepositoryImpl } from "../../../infrastructure/persistence/chatRepositoryImpl";
import { JobRequestRepositoryImpl } from "../../../infrastructure/persistence/jobRequestRepositoryImpl";
import { orderRepositoryImpls } from "../../../infrastructure/persistence/orderRepositoryImpl";
import { OrderModel } from "../../../infrastructure/persistence/models/orderModel";
import { MAX_MESSAGE_LENGTH } from "../../../domain/entities/conversation";

// Mounted at /api/orders/chats (expressApp.ts), before /api/orders

const router = Router();
const auth = new AuthMiddleware();
const validate = new ValidateRequest();

export const chatRepository = new ChatRepositoryImpl();
const chatService = new ChatService(
  chatRepository,
  new JobRequestRepositoryImpl(),
  new orderRepositoryImpls(OrderModel),
);
const controller = new ChatController(chatService);

const party = [auth.protect, requireRole("CLIENT", "ARTISAN")];

router.get("/", ...party, controller.list.bind(controller));

router.post("/open", ...party, controller.open.bind(controller));

router.get("/:id/messages", ...party, controller.messages.bind(controller));

router.post(
  "/:id/messages",
  ...party,
  [body("text").isString().trim().isLength({ min: 1, max: MAX_MESSAGE_LENGTH })],
  validate.validateRequest,
  controller.send.bind(controller),
);

router.post("/:id/read", ...party, controller.markRead.bind(controller));

export { router as chatRouter };
