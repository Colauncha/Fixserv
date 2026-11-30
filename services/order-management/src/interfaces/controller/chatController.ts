import { Request, Response } from "express";
import { BadRequestError } from "@fixserv-colauncha/shared";
import { ChatService } from "../../application/services/chatService";
import { ChatRole } from "../../domain/entities/conversation";

// The token's role decides which side of the chat the user is on
// (a dual-role user acts as CLIENT or ARTISAN depending on the active role)
function chatRole(req: Request): ChatRole {
  const role = req.currentUser?.role;
  if (role !== "CLIENT" && role !== "ARTISAN") {
    throw new BadRequestError("Only clients and artisans can use chat");
  }
  return role;
}

export class ChatController {
  constructor(private chat: ChatService) {}

  // POST /api/orders/chats/open   body: { requestId } (artisan) or { orderId }
  async open(req: Request, res: Response) {
    const role = chatRole(req);
    const { requestId, orderId } = req.body ?? {};
    const userId = req.currentUser!.id;

    if (orderId) {
      return res.json(await this.chat.openForOrder(String(orderId), userId, role));
    }
    if (requestId) {
      if (role !== "ARTISAN") {
        throw new BadRequestError("Only the artisan can start questions on a request");
      }
      return res.json(await this.chat.openForRequest(String(requestId), userId));
    }
    throw new BadRequestError("Provide requestId or orderId");
  }

  // GET /api/orders/chats?page=&limit=
  async list(req: Request, res: Response) {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    res.json(await this.chat.list(req.currentUser!.id, chatRole(req), page, limit));
  }

  // GET /api/orders/chats/:id/messages?before=<ISO date>&limit=
  async messages(req: Request, res: Response) {
    const before = req.query.before ? new Date(String(req.query.before)) : undefined;
    if (before && isNaN(before.getTime())) throw new BadRequestError("Invalid 'before' date");
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    res.json(
      await this.chat.getMessages(req.params.id, req.currentUser!.id, chatRole(req), before, limit),
    );
  }

  // POST /api/orders/chats/:id/messages   body: { text }
  async send(req: Request, res: Response) {
    const message = await this.chat.send(
      req.params.id,
      req.currentUser!.id,
      chatRole(req),
      req.body?.text,
    );
    res.status(201).json(message);
  }

  // POST /api/orders/chats/:id/read
  async markRead(req: Request, res: Response) {
    await this.chat.markRead(req.params.id, req.currentUser!.id, chatRole(req));
    res.json({ ok: true });
  }
}
