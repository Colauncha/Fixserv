import dotenv from "dotenv";
dotenv.config();

import app from "./interfaces/http/expressApp";
import {
  connectDB,
  disconnectDB,
  connectRedis,
  disconnectRedis,
  RedisEventBus,
} from "@fixserv-colauncha/shared";
import { PlatformWalletModel } from "./infrastructure/persistence/models/platformWalletModel";
import { WalletEventsHandler } from "./events/handlers/walletEventsHandler";
import { runWalletMigrations, startWalletJobs } from "./infrastructure/jobs/walletJobs";

if (!process.env.JWT_KEY) throw new Error("JWT_KEY must be defined");
if (!process.env.MONGO_URI) throw new Error("MONGO_URI must be defined");
if (!process.env.REDIS_URL) throw new Error("REDIS_URL must be defined");

const start = async (): Promise<void> => {
  console.log("🚀 Starting wallet service...");

  await connectDB();
  await connectRedis();

  await ensurePlatformWalletExists();

  // Earnings split + SafePay artisan backfill (idempotent; non-fatal)
  await runWalletMigrations().catch((err) =>
    console.error("⚠️ Wallet migrations failed (will retry next start):", err.message),
  );

  // Friday auto-withdraw + monthly leaderboard bonus
  startWalletJobs();

  // Start HTTP server immediately — don't wait for event bus
  const server = app.listen(4005, () => {
    console.log("✅ wallet-service running on port 4005");
  });

  // Event bus is non-fatal — retry in background
  const initEventBus = async () => {
    try {
      const eventBus = RedisEventBus.instance(process.env.REDIS_URL);
      await eventBus.connect();
      const walletEventsHandler = new WalletEventsHandler(eventBus);
      await walletEventsHandler.setupSubscriptions();
      console.log("📡 Event handlers initialized");
    } catch (eventError: any) {
      console.error(
        "⚠️ Event bus failed, retrying in 10s:",
        eventError.message,
      );
      setTimeout(initEventBus, 10000); // retry after 10s
    }
  };

  initEventBus(); // fire and forget — server already running

  const shutdown = async (signal: string) => {
    console.log(`📴 ${signal} received, shutting down...`);
    server.close(async () => {
      await Promise.all([
        disconnectDB(),
        disconnectRedis(),
        RedisEventBus.instanceRef?.disconnect(),
      ]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000);
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
};

async function ensurePlatformWalletExists(): Promise<void> {
  await PlatformWalletModel.findOneAndUpdate(
    { accountId: "fixserv_platform" },
    {
      $setOnInsert: {
        accountId: "fixserv_platform",
        balance: 0,
        totalEarned: 0,
        totalWithdrawn: 0,
        totalOrders: 0,
      },
    },
    { upsert: true, new: true },
  );
  console.log("✅ Platform wallet ready");
}

start().catch((err) => {
  console.error("💀 Failed to start wallet service:", err);
  process.exit(1);
});
