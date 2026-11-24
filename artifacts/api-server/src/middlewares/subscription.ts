import type { NextFunction, Response } from "express";
import { supabaseAdmin, type AuthenticatedRequest } from "./auth";
import { logger } from "../lib/logger";

// ===========================================================================
// Middleware cek langganan aktif.
//
// Aturan:
//  - Hanya berlaku jika ENFORCE_SUBSCRIPTION=true (default: mati, supaya
//    akun lama tidak terkunci sebelum semuanya siap).
//  - Paket "Owner" tidak pernah kedaluwarsa.
//  - Status "active" / "trial" hanya dianggap sah jika tanggal berakhirnya
//    belum lewat (ditambah masa tenggang SUBSCRIPTION_GRACE_DAYS).
//  - Logika ini SAMA dengan frontend (src/lib/subscription.ts).
// ===========================================================================

const ENFORCE = process.env.ENFORCE_SUBSCRIPTION === "true";
const GRACE_DAYS = Math.max(0, Number(process.env.SUBSCRIPTION_GRACE_DAYS || 0) || 0);
const GRACE_MS = GRACE_DAYS * 24 * 60 * 60 * 1000;

// Cache singkat per user agar tidak query database di setiap request.
const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { allowed: boolean; reason: string; at: number }>();

type SubRow = {
  plan_name: string | null;
  status: string | null;
  current_period_ends_at: string | null;
  trial_ends_at: string | null;
};

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function evaluate(sub: SubRow | null, now: number): { allowed: boolean; reason: string } {
  if (!sub) return { allowed: false, reason: "none" };

  if ((sub.plan_name ?? "").toLowerCase() === "owner") {
    return { allowed: true, reason: "owner" };
  }

  const status = (sub.status ?? "inactive").toLowerCase();
  if (status !== "active" && status !== "trial") {
    return { allowed: false, reason: status };
  }

  const end =
    status === "trial"
      ? parseDate(sub.trial_ends_at) ?? parseDate(sub.current_period_ends_at)
      : parseDate(sub.current_period_ends_at);

  if (end && end.getTime() + GRACE_MS < now) {
    return { allowed: false, reason: "expired" };
  }
  return { allowed: true, reason: status };
}

export async function requireActiveSubscription(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!ENFORCE || req.method === "OPTIONS") {
    return next();
  }

  // Health check selalu boleh lewat.
  if (req.path === "/health") {
    return next();
  }

  const userId = req.user?.id;
  if (!userId) {
    res.status(401).json({ error: "Akses ditolak." });
    return;
  }

  const now = Date.now();
  const cached = cache.get(userId);
  if (cached && now - cached.at < CACHE_TTL_MS) {
    if (cached.allowed) return next();
    res.status(402).json({
      error: "Langganan Anda tidak aktif. Silakan perpanjang untuk melanjutkan.",
      code: "SUBSCRIPTION_REQUIRED",
      reason: cached.reason,
    });
    return;
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("subscriptions")
      .select("plan_name, status, current_period_ends_at, trial_ends_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      logger.error({ err: error, userId }, "[subscription] gagal membaca langganan");
      res.status(500).json({ error: "Gagal memeriksa status langganan." });
      return;
    }

    const result = evaluate((data as SubRow | null) ?? null, now);
    cache.set(userId, { ...result, at: now });

    if (result.allowed) return next();

    res.status(402).json({
      error: "Langganan Anda tidak aktif. Silakan perpanjang untuk melanjutkan.",
      code: "SUBSCRIPTION_REQUIRED",
      reason: result.reason,
    });
  } catch (err) {
    logger.error({ err, userId }, "[subscription] error tak terduga");
    res.status(500).json({ error: "Gagal memeriksa status langganan." });
  }
}
