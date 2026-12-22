import express from "express";
import "express-async-errors";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import mongoSanitize from "express-mongo-sanitize";

import { NotFoundError, errorHandler } from "@fixserv-colauncha/shared";

import rootRouter from "./routes/rootRoutes";
import { notificationRouter } from "./routes/notificationRoutes";
import { deviceTokenRouter } from "./routes/deviceTokenRoutes";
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

app.use(express.json());
app.use(cookieParser());
app.use(mongoSanitize());
app.use(morgan("dev"));

app.use("/notifications", rootRouter);

// API docs: /api/notifications/docs (JSON at /api/notifications/docs.json).
// Mounted before the routers so "/docs" is never read as a notification id.
app.get(`${DOCS_BASE}.json`, (_req, res) => res.json(swaggerSpec));
app.use(
  DOCS_BASE,
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec, {
    customSiteTitle: "Fixserv API: Notifications",
    swaggerOptions: { persistAuthorization: true }, // keeps the token after refresh
  }),
);

app.use("/api/notifications", notificationRouter);
app.use("/api/notifications/token", deviceTokenRouter);

app.all("*", async () => {
  throw new NotFoundError();
});

app.use(errorHandler);

export default app;
