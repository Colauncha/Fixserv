import express from "express";
import "express-async-errors";
import cors from "cors";
import morgan from "morgan";
import { NotFoundError } from "@fixserv-colauncha/shared";
import { errorHandler } from "@fixserv-colauncha/shared";
import { reviewRouter } from "./routes/reviewRoute";
import cookieParser from "cookie-parser";
import mongoSanitize from "express-mongo-sanitize";
import helmet from "helmet";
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

app.use("/review", rootRouter);
// API docs: /api/reviews/docs (UI) and /api/reviews/docs.json (spec).
// Before reviewRouter so its /:reviewId routes never see "docs".
app.get(`${DOCS_BASE}.json`, (_req, res) => res.json(swaggerSpec));
app.use(
  DOCS_BASE,
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec, {
    customSiteTitle: "Fixserv API: Reviews",
    swaggerOptions: { persistAuthorization: true }, // keeps the token after refresh
  }),
);

app.use("/api/reviews", reviewRouter);

app.all("*", async () => {
  throw new NotFoundError();
});

app.use(errorHandler);

export default app;
