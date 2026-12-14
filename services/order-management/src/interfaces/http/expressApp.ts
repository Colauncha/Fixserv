import express from "express";
import "express-async-errors";
import cors from "cors";

import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import mongoSanitize from "express-mongo-sanitize";

import { NotFoundError } from "@fixserv-colauncha/shared";
import { errorHandler } from "@fixserv-colauncha/shared";
import { orderRouter } from "./routes/orderRoute";
import { baseOrderRouter } from "./routes/baseOrderRoute";
import { jobRequestRouter } from "./routes/jobRequestRoute";
import { chatRouter } from "./routes/chatRoute";
import rootRouter from "./routes/rootRoutes";
import swaggerUi from "swagger-ui-express";
import { swaggerSpec, DOCS_BASE } from "./swagger";

const app = express();

app.set("trust proxy", true);

app.use(helmet());

app.use(
  cors({
    origin: true,
    credentials: true,
  })
);

app.use(express.json());
app.use(cookieParser());
app.use(mongoSanitize());
app.use(morgan("dev"));

// const requireDB = (
//   req: express.Request,
//   res: express.Response,
//   next: express.NextFunction
// ): any => {
//   if (!isDBReady()) {
//     return res.status(503).json({
//       error: "Database not available",
//       message:
//         "Service is starting up or database connection is unavailable. Please try again in a moment.",
//     });
//   }
//   next();
// };

app.use("/order", rootRouter);
// API docs: /api/orders/docs (UI) and /api/orders/docs.json (spec).
// Mounted before the order routers so no route can swallow /docs.
app.get(`${DOCS_BASE}.json`, (_req, res) => res.json(swaggerSpec));
app.use(
  DOCS_BASE,
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec, {
    customSiteTitle: "Fixserv API: Orders",
    swaggerOptions: { persistAuthorization: true }, // keeps the token after refresh
  }),
);

// Must come BEFORE /api/orders so "/requests/..." isn't taken as an :orderId
app.use("/api/orders/requests", jobRequestRouter);
app.use("/api/orders/chats", chatRouter);
app.use("/api/orders", orderRouter);
app.use("/api/baseOrders", baseOrderRouter);

app.all("*", async () => {
  throw new NotFoundError();
});

app.use(errorHandler);

export default app;
