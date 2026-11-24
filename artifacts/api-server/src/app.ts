import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import router from "./routes";
import lynkWebhookRouter from "./routes/webhook-lynk";
import { logger } from "./lib/logger";
import { requireAuth } from "./middlewares/auth";
import { requireActiveSubscription } from "./middlewares/subscription";

const app: Express = express();

// ---------------------------------------------------------------------------
// Proxy: wajib di Vercel agar req.ip berisi IP client asli (untuk rate limit).
// ---------------------------------------------------------------------------
app.set("trust proxy", 1);

// ---------------------------------------------------------------------------
// Keamanan header HTTP
// ---------------------------------------------------------------------------
app.use(
  helmet({
    // Frontend berada di domain berbeda dari API.
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);

// ---------------------------------------------------------------------------
// CORS — hanya domain frontend yang dikenal.
// Tambahan domain bisa diisi lewat env ALLOWED_ORIGINS (pisahkan dengan koma).
// ---------------------------------------------------------------------------
const defaultOrigins = [
  "https://www.kgebandung.online",
  "https://kgebandung.online",
  "https://kahfbrobandung-bay.vercel.app",
  "http://localhost:5173",
  "http://localhost:3000",
];

const extraOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const allowedOrigins = new Set([...defaultOrigins, ...extraOrigins]);
// Preview deployment Vercel milik proyek ini.
const vercelPreviewPattern = /^https:\/\/kahfbrobandung[a-z0-9-]*\.vercel\.app$/;

app.use(
  cors({
    origin(origin, callback) {
      // Request tanpa Origin (curl, server-to-server seperti webhook) diizinkan.
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(origin) || vercelPreviewPattern.test(origin)) {
        return callback(null, true);
      }
      // Tolak dengan tenang (tanpa header CORS) — bukan error 500.
      logger.warn({ origin }, "Origin ditolak oleh CORS");
      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    maxAge: 86400,
  }),
);

// ---------------------------------------------------------------------------
// Body parser
// ---------------------------------------------------------------------------
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

// ---------------------------------------------------------------------------
// Logger request (health check tidak dicatat agar log tidak penuh)
// ---------------------------------------------------------------------------
app.use(
  pinoHttp({
    logger,
    autoLogging: {
      ignore: (req) => req.url === "/api/health",
    },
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

// ---------------------------------------------------------------------------
// Endpoint publik: root & health check (benar-benar menguji koneksi database)
// ---------------------------------------------------------------------------
app.get("/", (_req, res) => res.json({ status: "ok" }));

app.get("/api/health", async (_req, res) => {
  try {
    await db.execute(sql`SELECT 1`);
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  } catch (err) {
    logger.error({ err }, "health check db failed");
    res.status(503).json({ status: "degraded" });
  }
});

// ---------------------------------------------------------------------------
// Webhook Lynk.id — publik (tanpa login); keamanannya lewat verifikasi
// signature di dalam handler. WAJIB didaftarkan SEBELUM mount "/api" di bawah.
// ---------------------------------------------------------------------------
app.use("/api/webhooks/lynk", lynkWebhookRouter);

// ---------------------------------------------------------------------------
// Rate limiter.
// Catatan: penyimpanan bawaan ada di memori per instance. Di Vercel serverless
// tiap instance punya hitungan sendiri, jadi ini perlindungan kasar saja.
// ---------------------------------------------------------------------------
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  message: { error: "Terlalu banyak permintaan. Silakan coba lagi nanti." },
  standardHeaders: true,
  legacyHeaders: false,
});

// ---------------------------------------------------------------------------
// Semua route /api lainnya: wajib login, lalu cek langganan aktif
// (cek langganan baru berlaku jika ENFORCE_SUBSCRIPTION=true).
// ---------------------------------------------------------------------------
app.use("/api", apiLimiter, requireAuth, requireActiveSubscription, router);

// ---------------------------------------------------------------------------
// 404 untuk path /api yang tidak dikenal
// ---------------------------------------------------------------------------
app.use("/api", (_req: Request, res: Response) => {
  res.status(404).json({ error: "Endpoint tidak ditemukan." });
});

// ---------------------------------------------------------------------------
// Penanganan error global (harus 4 argumen agar dikenali Express)
// ---------------------------------------------------------------------------
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  const status = typeof err?.status === "number" ? err.status : 500;
  const isProd = process.env.NODE_ENV === "production";

  logger.error({ err, url: req.url, method: req.method, status }, "Unhandled error");

  if (res.headersSent) return;

  res.status(status).json({
    // Jangan bocorkan pesan internal ke pengguna untuk error 5xx di production.
    error:
      status >= 500 && isProd
        ? "Terjadi kesalahan di server."
        : err?.message || "Terjadi kesalahan di server.",
  });
});

export default app;
