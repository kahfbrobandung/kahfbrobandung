import { Router, type Request, type Response } from "express";
import crypto from "node:crypto";
import { supabaseAdmin } from "../middlewares/auth";
import { logger } from "../lib/logger";

// ===========================================================================
// Webhook Lynk.id — mengaktifkan / memperpanjang langganan otomatis setelah
// pembeli membayar.
//
// Keamanan:
//  - Endpoint ini publik (tanpa Bearer token). Keabsahan request dijamin oleh
//    signature SHA-256 yang dihitung dengan LYNK_MERCHANT_KEY (rahasia).
//  - Pemanggilan ulang (retry) dari Lynk dengan refId yang sama TIDAK
//    memperpanjang langganan dua kali (idempotent lewat tabel payment_logs).
// ===========================================================================

const router = Router();

const LYNK_MERCHANT_KEY = process.env.LYNK_MERCHANT_KEY || "";
// Durasi langganan default (hari). Sesuaikan dengan paket di Lynk.id.
const DEFAULT_PERIOD_DAYS = Number(process.env.SUBSCRIPTION_PERIOD_DAYS || 30) || 30;
const MAX_USER_PAGES = 50; // batas pengaman saat mencari user (50 x 1000 akun)

const PAID_STATUSES = new Set(["paid", "success", "completed", "settlement"]);

function validateLynkSignature(
  refId: string,
  amount: string,
  messageId: string,
  receivedSignature: string,
  secretKey: string,
): boolean {
  const expected = crypto
    .createHash("sha256")
    .update(`${amount}${refId}${messageId}${secretKey}`)
    .digest("hex");

  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(receivedSignature.trim().toLowerCase(), "utf8");
  // Perbandingan waktu-konstan agar tidak bisa ditebak lewat selisih waktu.
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Cari user Supabase berdasarkan email.
 * Jalur cepat: fungsi database get_user_id_by_email (satu query). Kalau fungsinya
 * belum ada / gagal, jatuh ke penelusuran semua halaman lewat Auth Admin API.
 */
async function findUserByEmail(email: string): Promise<{ id: string } | null> {
  try {
    const { data, error } = await supabaseAdmin.rpc("get_user_id_by_email", { p_email: email });
    if (!error) return data ? { id: String(data) } : null;
    logger.warn({ err: error }, "get_user_id_by_email gagal, pakai cara lambat");
  } catch (err) {
    logger.warn({ err }, "get_user_id_by_email error, pakai cara lambat");
  }
  const perPage = 1000;
  for (let page = 1; page <= MAX_USER_PAGES; page += 1) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const found = data.users.find((u) => u.email?.toLowerCase() === email);
    if (found) return found;
    if (data.users.length < perPage) break;
  }
  return null;
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d;
}

/**
 * POST /api/webhooks/lynk
 */
router.post("/", async (req: Request, res: Response) => {
  let claimedRefId: string | null = null;

  // Catat setiap panggilan (best-effort; tidak boleh menggagalkan webhook) agar
  // penyebab aktivasi yang gagal bisa ditelusuri, dan ada bukti audit.
  // Dijalankan paralel dengan proses utama (tidak ditunggu) supaya balasan ke Lynk
  // secepat mungkin; batas waktu Lynk hanya 5 detik.
  const eventIdPromise: Promise<string | null> = Promise.resolve(
    supabaseAdmin
      .from("webhook_events")
      .insert({ has_signature: !!req.headers["x-lynk-signature"], body: req.body ?? null })
      .select("id")
      .single(),
  )
    .then(({ data }) => data?.id ?? null)
    .catch((err) => {
      logger.warn({ err }, "Gagal mencatat webhook_events");
      return null;
    });
  res.on("finish", () => {
    void eventIdPromise.then(async (eventId) => {
      if (!eventId) return;
      const { error } = await supabaseAdmin
        .from("webhook_events")
        .update({ status_code: res.statusCode })
        .eq("id", eventId);
      if (error) logger.warn({ err: error }, "Gagal memperbarui webhook_events");
    });
  });

  try {
    if (!LYNK_MERCHANT_KEY) {
      logger.error("LYNK_MERCHANT_KEY belum di-set di environment");
      return res.status(500).json({ error: "Webhook belum dikonfigurasi" });
    }

    // Node.js selalu membuat nama header menjadi huruf kecil.
    const signature = String(req.headers["x-lynk-signature"] ?? "");

    // Struktur payload Lynk.id bisa sedikit berbeda antar versi.
    const body = req.body || {};
    const data = body.data || body;
    const messageData = data.message_data || data;

    const refId = String(
      messageData.refId || messageData.ref_id || data.refId || body.refId || "",
    );
    const messageId = String(
      data.message_id || body.message_id || messageData.message_id || "",
    );
    const grandTotal =
      messageData?.totals?.grandTotal ??
      messageData?.grandTotal ??
      data.amount ??
      body.amount ??
      "";

    const customerEmail = String(
      messageData?.customer?.email ||
        messageData?.email ||
        data?.customer?.email ||
        data?.email ||
        body?.email ||
        "",
    )
      .trim()
      .toLowerCase();

    const status = String(messageData?.status || data?.status || body?.status || "")
      .toLowerCase();

    // Hanya proses transaksi sukses (beberapa payload tidak mengirim status
    // sama sekali jika event-nya memang pembayaran sukses).
    if (status && !PAID_STATUSES.has(status)) {
      logger.info({ status, refId }, "Webhook Lynk diabaikan (bukan paid)");
      return res.status(200).json({ ok: true, skipped: true });
    }

    if (!signature || !refId || !messageId) {
      logger.warn({ hasSignature: !!signature, refId }, "Webhook Lynk: field wajib kurang");
      return res.status(400).json({ error: "Invalid payload" });
    }

    if (!validateLynkSignature(refId, String(grandTotal), messageId, signature, LYNK_MERCHANT_KEY)) {
      logger.warn({ refId }, "Webhook Lynk: signature tidak valid");
      return res.status(401).json({ error: "Invalid signature" });
    }

    if (!customerEmail) {
      logger.warn({ refId }, "Webhook Lynk: email pembeli tidak ada");
      return res.status(200).json({ ok: true, warning: "no_email" });
    }

    // ---- Idempotency: jangan proses refId yang sama dua kali ----------------
    // Cukup satu insert: kolom lynk_ref_id unik, jadi refId yang sama ditolak (kode 23505).
    const { error: claimError } = await supabaseAdmin.from("payment_logs").insert({
      lynk_ref_id: refId,
      user_email: customerEmail,
      amount: Number(grandTotal) || 0,
      status: "success",
    });

    if (!claimError) {
      claimedRefId = refId;
    } else if (claimError.code === "23505") {
      return res.status(200).json({ ok: true, duplicate: true });
    } else {
      // Tabel payment_logs belum ada / tidak bisa ditulis: tetap lanjut agar
      // pembeli tidak dirugikan, tapi beri peringatan keras di log.
      logger.warn(
        { err: claimError, refId },
        "payment_logs tidak bisa ditulis — proteksi duplikasi webhook tidak aktif",
      );
    }

    // ---- Cari akun pembeli ---------------------------------------------------
    const user = await findUserByEmail(customerEmail);

    if (!user) {
      // Pembeli membayar sebelum mendaftar. Simpan sebagai 'pending'; trigger database
      // akan mengaktifkannya otomatis begitu email ini terdaftar & terverifikasi.
      logger.warn({ email: customerEmail, refId }, "Pembeli belum punya akun — pembayaran disimpan sebagai pending");
      if (claimedRefId) {
        await supabaseAdmin
          .from("payment_logs")
          .update({ status: "pending", period_days: DEFAULT_PERIOD_DAYS })
          .eq("lynk_ref_id", claimedRefId);
        claimedRefId = null; // jangan dihapus oleh blok catch
      }
      return res.status(200).json({ ok: true, pending: true });
    }

    // ---- Aktifkan / perpanjang langganan -------------------------------------
    const now = new Date();

    const { data: existing, error: selectError } = await supabaseAdmin
      .from("subscriptions")
      .select("id, plan_name, current_period_ends_at")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (selectError) throw selectError;

    if (existing) {
      // Akun Owner tidak boleh diturunkan menjadi paket biasa.
      if ((existing.plan_name ?? "").toLowerCase() === "owner") {
        logger.info({ userId: user.id, refId }, "Akun Owner — langganan tidak diubah");
        return res.status(200).json({ ok: true, activated: false, reason: "owner" });
      }

      // Kalau masih aktif, perpanjang dari tanggal akhir yang lama.
      let base = now;
      if (
        existing.current_period_ends_at &&
        new Date(existing.current_period_ends_at) > now
      ) {
        base = new Date(existing.current_period_ends_at);
      }

      const { error: updateError } = await supabaseAdmin
        .from("subscriptions")
        .update({
          status: "active",
          plan_name: "Basic",
          current_period_ends_at: addDays(base, DEFAULT_PERIOD_DAYS).toISOString(),
          updated_at: now.toISOString(),
        })
        .eq("id", existing.id);

      if (updateError) throw updateError;
    } else {
      const { error: insertError } = await supabaseAdmin.from("subscriptions").insert({
        user_id: user.id,
        plan_name: "Basic",
        status: "active",
        current_period_ends_at: addDays(now, DEFAULT_PERIOD_DAYS).toISOString(),
      });

      if (insertError) throw insertError;
    }

    logger.info(
      { userId: user.id, email: customerEmail, refId },
      "Langganan diaktifkan via webhook Lynk.id",
    );

    return res.status(200).json({ ok: true, activated: true });
  } catch (err) {
    logger.error({ err }, "Webhook Lynk error");

    // Gagal di tengah jalan: lepas klaim agar percobaan ulang dari Lynk bisa diproses.
    if (claimedRefId) {
      try {
        await supabaseAdmin.from("payment_logs").delete().eq("lynk_ref_id", claimedRefId);
      } catch (cleanupErr) {
        logger.error({ err: cleanupErr, refId: claimedRefId }, "Gagal melepas klaim payment_logs");
      }
    }

    return res.status(500).json({ error: "Internal error" });
  }
});

export default router;
