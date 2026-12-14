import express from "express";
import "express-async-errors";

import cookieParser from "cookie-parser";
import cors from "cors";
import mongoSanitize from "express-mongo-sanitize";

import { NotFoundError } from "@fixserv-colauncha/shared";
import { errorHandler } from "@fixserv-colauncha/shared";
import morgan from "morgan";
import helmet from "helmet";
import { walletRouter } from "./routes/walletRoute";
import { webhookRouter } from "./routes/webHookRoute";
import { platformWalletRouter } from "./routes/platformWalletRoutes";
import { moneyRouter } from "./routes/moneyRoutes";
import swaggerUi from "swagger-ui-express";
import { swaggerSpec, DOCS_BASE } from "./swagger";

const app = express();

app.set("trust proxy", true);

app.use(helmet());

app.use(
  cors({
    origin: true,
    credentials: true,
  }),
);

app.use("/api/wallet", webhookRouter);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use(mongoSanitize());

app.use(morgan("dev"));

// API docs: /api/wallet/docs (UI) and /api/wallet/docs.json (spec).
// Mounted before the wallet routers so no route can swallow /docs.
app.get(`${DOCS_BASE}.json`, (_req, res) => res.json(swaggerSpec));
app.use(
  DOCS_BASE,
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec, {
    customSiteTitle: "Fixserv API: Wallet",
    swaggerOptions: { persistAuthorization: true }, // keeps the token after refresh
  }),
);

// Earnings / SafePay / payout accounts / withdraw / send / fixpoints (logged-in user)
app.use("/api/wallet", moneyRouter);
app.use("/api/wallet", walletRouter);
app.use("/api/wallet/platform-wallet", platformWalletRouter);

app.all("*", async () => {
  throw new NotFoundError();
});

app.use(errorHandler);
export default app;
