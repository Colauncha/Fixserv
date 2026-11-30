import express, { Request, Response } from "express";
import { redis, connectRedis } from "@fixserv-colauncha/shared";
import { userEmailCacheKey } from "../../../infrastructure/utils/refreshUserCache";
const rootRouter = express.Router();

rootRouter.get("/", (req: Request, res: Response) => {
  res.status(200).send({
    message: "Welcome to the User Management Service",
    version: "1.0.0",
  });
});
rootRouter.get("/health", (req: Request, res: Response) => {
  res.status(200).send({
    status: "UP",
    timestamp: new Date().toISOString(),
  });
});

rootRouter.get("/debug-cache/:email", async (req, res) => {
  const key = userEmailCacheKey(
    req.params.email,
    req.query.role as string | undefined,
  );
  if (!redis) {
    res.status(500).json({ error: "Redis not initialized" });
    return;
  }
  const raw = await redis.get(key);
  res.json({ key, raw: JSON.parse(raw || "{}") });
});

export default rootRouter;
