import "express-session";

declare module "express-session" {
  interface SessionData {
    userId?: number;
    userRole?: string;
    userName?: string;
    legalAcceptanceVersion?: string;
  }
}

import express, { type ErrorRequestHandler, type Express } from "express";
import path from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import cors from "cors";
import pinoHttp from "pino-http";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { pool } from "@workspace/db";
import router from "./routes";
import razorpayWebhookRouter from "./routes/razorpay-webhook";
import { logger } from "./lib/logger";

pool.on("error", (error: NodeJS.ErrnoException) => {
  // pg removes the failed idle connection and opens a new one when needed.
  logger.warn({ code: error.code }, "Idle PostgreSQL connection closed unexpectedly");
});

const PgSession = connectPgSimple(session);

const app: Express = express();
const isProduction = process.env.NODE_ENV === "production";
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (isProduction) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000");
  }
  next();
});
const sessionSecret = process.env["SESSION_SECRET"];
const configuredOrigins =
  (process.env["CORS_ALLOWED_ORIGINS"] ?? (isProduction ? "" : "http://localhost:5173,http://127.0.0.1:5173"))
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
const renderOrigin = process.env["RENDER_EXTERNAL_HOSTNAME"]
  ? `https://${process.env["RENDER_EXTERNAL_HOSTNAME"]}`
  : null;
const allowedOrigins = new Set([
  ...configuredOrigins,
  ...(renderOrigin ? [renderOrigin] : []),
  "https://localhost",
  "capacitor://localhost",
]);

if (isProduction && !sessionSecret) {
  throw new Error("SESSION_SECRET must be configured in production.");
}
if (isProduction && !renderOrigin && configuredOrigins.length === 0) {
  throw new Error("CORS_ALLOWED_ORIGINS must be configured in production.");
}

if (isProduction) {
  app.set("trust proxy", 1);
}

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(razorpayWebhookRouter);
app.use((req, res, next) => {
  const origin = req.get("Origin");
  if (origin && !allowedOrigins.has(origin)) {
    res.status(403).json({ error: "Request origin is not allowed." });
    return;
  }
  next();
});
app.use(cors({
  credentials: true,
  exposedHeaders: ["X-Directory-Has-More", "X-Plan-Result-Limit"],
  origin: true,
}));
app.use((req, res, next) => {
  if (isProduction && !req.get("Origin") && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    res.status(403).json({ error: "Request origin is not allowed." });
    return;
  }
  next();
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const handleBodyError: ErrorRequestHandler = (error, _req, res, _next) => {
  // Parser errors can contain excerpts or copies of the submitted body.
  res.setHeader("Cache-Control", "no-store");
  switch (error.status) {
    case 400:
      res.status(400).json({ error: "Invalid request body." });
      return;
    case 413:
      res.status(413).json({ error: "Request body is too large." });
      return;
    case 415:
      res.status(415).json({ error: "Unsupported request body encoding." });
      return;
    default:
      logger.error("Request body parser failed unexpectedly");
      res.status(500).json({ error: "Could not read the request body." });
  }
};
app.use(handleBodyError);

app.use(
  session({
    store: new PgSession({
      pool,
      tableName: "sessions",
      createTableIfMissing: false,
      pruneSessionInterval: 15 * 60,
    }),
    secret: sessionSecret ?? "local-development-only-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: isProduction,
      httpOnly: true,
      maxAge: 7 * 24 * 60 * 60 * 1000,
      sameSite: isProduction ? "none" : "lax",
    },
  }),
);

app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
}, router);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found" });
});

if (process.env["SERVE_WEB_APP"] === "true") {
  const serverDistDir = path.dirname(fileURLToPath(import.meta.url));
  const webRoot = path.resolve(serverDistDir, "../../adhikaar/dist/public");
  const indexFile = path.join(webRoot, "index.html");
  if (!existsSync(indexFile)) {
    throw new Error("Web build not found. Build @workspace/adhikaar before starting with SERVE_WEB_APP=true.");
  }
  // Only fingerprinted Vite assets are safe to reuse across releases.
  app.use("/assets", express.static(path.join(webRoot, "assets"), { index: false, maxAge: "1y", immutable: true }));
  app.use("/assets", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.sendStatus(404);
  });
  app.use(express.static(webRoot, {
    index: false,
    setHeaders(res, file) {
      res.setHeader("Cache-Control", file.endsWith(".html") ? "no-store" : "no-cache");
    },
  }));
  app.get(/.*/, (req, res, next) => {
    if (req.path === "/api" || req.path.startsWith("/api/")) {
      next();
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.sendFile("index.html", { root: webRoot }, (err) => { if (err) next(err); });
  });
}

const handleUnexpectedError: ErrorRequestHandler = (error, req, res, _next) => {
  req.log.error({ err: error }, "Unhandled request error");
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.status(500).json({ error: "Internal server error" });
};
app.use(handleUnexpectedError);

export default app;
