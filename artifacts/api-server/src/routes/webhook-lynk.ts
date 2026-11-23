import { Router, type Request, type Response } from "express";
import crypto from "crypto";
import { supabaseAdmin } from "../middlewares/auth";
import { logger } from "../lib/logger";

const router = Router();

const LYNK_MERCHANT_KEY = process.env.LYNK_MERCHANT_KEY || "";
// Durasi langganan default (hari). Sesuaikan dengan paket di Lynk.id
const DEFAULT_PERIOD_DAYS = Number(process.env.SUBSCRIPTION_PERIOD_DAYS || 30);

function validateLynkSignature(
  refId: string,
  amount: string | number,
  messageId: string,
  receivedSignature: string,
  secretKey: string
): boolean {
  const signatureString = `${amount}${refId}${messageId}${secretKey}`;
  const calculated = crypto
    .createHash("sha256")
    .update(signatureString)
    .digest("hex");
  return calculated === receivedSignature;
}

/**
 * POST /api/webhooks/lynk
 * Endpoint publik — keamanan lewat signature, bukan Bearer token.
 */
router.post("/", async (req: Request, res: Response) => {
  try {
    if (!LYNK_MERCHANT_KEY) {
      logger.error("LYNK_MERCHANT_KEY belum di-set di environment");
      return res.status(500).json({ error: "Webhook belum dikonfigurasi" });
    }

    const signature =
      (req.headers["x-lynk-signature"] as string) ||
      (req.headers["X-Lynk-Signature"] as string) ||
      "";

    // Struktur payload Lynk.id bisa sedikit berbeda antar versi.
    // Kita ambil field yang paling umum dipakai.
    const body = req.body || {};
    const data = body.data || body;

    const messageData = data.message_data || data;
    const refId =
      messageData.refId ||
      messageData.ref_id ||
      data.refId ||
      body.refId ||
      "";
    const messageId =
      data.message_id ||
      body.message_id ||
      messageData.message_id ||
      "";
    const grandTotal =
      messageData?.totals?.grandTotal ??
      messageData?.grandTotal ??
      data.amount ??
      body.amount ??
      "";

    const customerEmail = (
      messageData?.customer?.email ||
      messageData?.email ||
      data?.customer?.email ||
      data?.email ||
      body?.email ||
      ""
    )
      .toString()
      .trim()
      .toLowerCase();

    const status =
      (messageData?.status || data?.status || body?.status || "")
        .toString()
        .toLowerCase();

    // Hanya proses transaksi sukses
    const isPaid =
      status === "paid" ||
      status === "success" ||
      status === "completed" ||
      status === "settlement" ||
      !status; // beberapa payload tidak kirim status jika sudah success event

    if (!isPaid) {
      logger.info({ status, refId }, "Webhook Lynk diabaikan (bukan paid)");
      return res.status(200).json({ ok: true, skipped: true });
    }

    if (!signature || !refId || !messageId) {
      logger.warn({ body }, "Webhook Lynk: field wajib kurang");
      return res.status(400).json({ error: "Invalid payload" });
    }

    const valid = validateLynkSignature(
      String(refId),
      String(grandTotal),
      String(messageId),
      signature,
      LYNK_MERCHANT_KEY
    );

    if (!valid) {
      logger.warn({ refId }, "Webhook Lynk: signature tidak valid");
      return res.status(401).json({ error: "Invalid signature" });
    }

    if (!customerEmail) {
      logger.warn({ refId }, "Webhook Lynk: email pembeli tidak ada");
      return res.status(200).json({ ok: true, warning: "no_email" });
    }

    // Cari user Supabase by email
    const { data: listData, error: listError } =
      await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });

    if (listError) {
      logger.error({ err: listError }, "Gagal list users");
      return res.status(500).json({ error: "Internal error" });
    }

    const user = listData.users.find(
      (u) => u.email?.toLowerCase() === customerEmail
    );

    if (!user) {
      logger.warn(
        { email: customerEmail, refId },
        "Pembeli belum punya akun di app"
      );
      // Tetap 200 agar Lynk tidak retry terus
      return res.status(200).json({
        ok: true,
        warning: "user_not_found",
        email: customerEmail,
      });
    }

    const now = new Date();
    const periodEnd = new Date(now);
    periodEnd.setDate(periodEnd.getDate() + DEFAULT_PERIOD_DAYS);

    // Upsert subscriptions
    const { data: existing } = await supabaseAdmin
      .from("subscriptions")
      .select("id, current_period_ends_at")
      .eq("user_id", user.id)
      .maybeSingle();

    if (existing) {
      // Kalau masih aktif, perpanjang dari tanggal akhir yang lama
      let base = now;
      if (
        existing.current_period_ends_at &&
        new Date(existing.current_period_ends_at) > now
      ) {
        base = new Date(existing.current_period_ends_at);
      }
      const newEnd = new Date(base);
      newEnd.setDate(newEnd.getDate() + DEFAULT_PERIOD_DAYS);

      const { error: updateError } = await supabaseAdmin
        .from("subscriptions")
        .update({
          status: "active",
          plan_name: "Basic",
          current_period_ends_at: newEnd.toISOString(),
          updated_at: now.toISOString(),
        })
        .eq("user_id", user.id);

      if (updateError) {
        logger.error({ err: updateError, userId: user.id }, "Gagal update sub");
        return res.status(500).json({ error: "Update failed" });
      }
    } else {
      const { error: insertError } = await supabaseAdmin
        .from("subscriptions")
        .insert({
          user_id: user.id,
          plan_name: "Basic",
          status: "active",
          current_period_ends_at: periodEnd.toISOString(),
        });

      if (insertError) {
        logger.error({ err: insertError, userId: user.id }, "Gagal insert sub");
        return res.status(500).json({ error: "Insert failed" });
      }
    }

    logger.info(
      { userId: user.id, email: customerEmail, refId },
      "Langganan diaktifkan via webhook Lynk.id"
    );

    return res.status(200).json({ ok: true, activated: true });
  } catch (err) {
    logger.error({ err }, "Webhook Lynk error");
    return res.status(500).json({ error: "Internal error" });
  }
});

export default router;