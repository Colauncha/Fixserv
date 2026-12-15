import { Router } from "express";
import { body } from "express-validator";
import { AuthMiddleware, ValidateRequest } from "@fixserv-colauncha/shared";
import { requireRole } from "../middlewares/accessGuards"; // the shared one lets requests through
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

/**
 * @openapi
 * /api/orders/chats:
 *   get:
 *     tags: ["Chat"]
 *     summary: My conversations (inbox)
 *     description: Most recent first. The token's role decides the side, so a dual-role user sees separate inboxes.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/page'
 *       - $ref: '#/components/parameters/limit'
 *     responses:
 *       200:
 *         description: A page of conversations
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/RequestPage'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: array
 *                       items: { $ref: '#/components/schemas/Conversation' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get("/", ...party, controller.list.bind(controller));

/**
 * @openapi
 * /api/orders/chats/open:
 *   post:
 *     tags: ["Chat"]
 *     summary: Open (or get) a conversation
 *     description: |
 *       Returns the existing conversation if there is one. Send exactly one of:
 *       - `requestId`: **artisan only**, to ask the client questions before quoting (max 3 questions)
 *       - `orderId`: either side, the job chat of a booked order
 *
 *       A conversation that started from a request continues as the job chat once that quote is booked.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               requestId: { type: string }
 *               orderId: { type: string }
 *             example:
 *               orderId: 3f2b8c1e-5d4a-4e7b-9c2d-1a0b9e8f7c6d
 *     responses:
 *       200:
 *         description: The conversation
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Conversation'
 *       400:
 *         description: Not a party to this request/order, questions closed, or neither id sent
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post("/open", ...party, controller.open.bind(controller));

/**
 * @openapi
 * /api/orders/chats/{id}/messages:
 *   get:
 *     tags: ["Chat"]
 *     summary: Messages in a conversation
 *     description: |
 *       Newest messages first. For older pages, pass the `createdAt` of the oldest message you have as `before`.
 *       Opening the thread also marks it as read.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: before
 *         schema: { type: string, format: date-time }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 30 }
 *     responses:
 *       200:
 *         description: The conversation and a page of messages
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 conversation: { $ref: '#/components/schemas/Conversation' }
 *                 messages:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/ChatMessage' }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *   post:
 *     tags: ["Chat"]
 *     summary: Send a message
 *     description: |
 *       Check `canSend` on the conversation first; when it's false, `reason` says why (show it as a banner).
 *       Phone numbers, emails and links are masked before saving (`masked: true`) to keep payments on Fixserv.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [text]
 *             properties:
 *               text: { type: string, minLength: 1, maxLength: 1000, example: Is the touch still working? }
 *     responses:
 *       201:
 *         description: The saved message
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ChatMessage'
 *       400:
 *         description: Empty or too long, question limit reached, or the chat is closed
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ErrorResponse' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.get("/:id/messages", ...party, controller.messages.bind(controller));

router.post(
  "/:id/messages",
  ...party,
  [body("text").isString().trim().isLength({ min: 1, max: MAX_MESSAGE_LENGTH })],
  validate.validateRequest,
  controller.send.bind(controller),
);

/**
 * @openapi
 * /api/orders/chats/{id}/read:
 *   post:
 *     tags: ["Chat"]
 *     summary: Mark a conversation as read
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Done
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok: { type: boolean, example: true }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
router.post("/:id/read", ...party, controller.markRead.bind(controller));

export { router as chatRouter };
