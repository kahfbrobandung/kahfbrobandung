// =============================================================================
// ⛔ DEPRECATED — JANGAN DI-DEPLOY.
//
// Edge Function ini TIDAK memverifikasi signature Lynk.id. Siapa pun yang tahu
// URL-nya bisa mengirim permintaan palsu dan mengaktifkan langganan gratis.
//
// Penggantinya yang aman ada di:
//   artifacts/api-server/src/routes/webhook-lynk.ts   (POST /api/webhooks/lynk)
//
// Jika fungsi ini sudah pernah Anda deploy ke Supabase, HAPUS di dashboard
// Supabase → Edge Functions, dan pastikan URL webhook di Lynk.id mengarah ke
// endpoint API di atas.
// =============================================================================

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Setup CORS agar aman diakses dari web
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  // Tangani preflight request (CORS)
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders })
  }

  try {
    // Inisialisasi Supabase Client dengan Service Role Key (Penting untuk bypass RLS)
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    const body = await req.json()
    console.log("Data Webhook Diterima:", body)

    // Ekstrak data dari payload Lynk.id (mengantisipasi berbagai format)
    const refId = body.refId || body.reference_id || body.id
    const amount = body.amount || body.total || 0
    const customerEmail = body.customer?.email || body.email

    if (!refId || !customerEmail) {
      throw new Error("Format payload tidak valid. Pastikan ada refId dan email customer.");
    }

    // 1. Cegah Duplikasi (Idempotency)
    const { data: existingLog } = await supabase
      .from('payment_logs')
      .select('id')
      .eq('lynk_ref_id', refId)
      .maybeSingle() // Gunakan maybeSingle agar tidak error jika kosong

    if (existingLog) {
      console.log("Webhook sudah pernah diproses:", refId);
      return new Response(JSON.stringify({ message: "Already processed" }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200
      })
    }

    // 2. Cari User berdasarkan Email di Supabase Auth
    const { data: { users }, error: userError } = await supabase.auth.admin.listUsers()
    if (userError) throw userError

    const user = users.find(u => u.email?.toLowerCase() === customerEmail.toLowerCase())

    if (!user) {
      throw new Error(`User dengan email ${customerEmail} tidak ditemukan. Pastikan email pembeli sama dengan email akun aplikasi.`);
    }

    // 3. Hitung Tanggal Berakhir (1 Bulan dari sekarang)
    const now = new Date()
    const oneMonthFromNow = new Date(now)
    oneMonthFromNow.setMonth(oneMonthFromNow.getMonth() + 1)

    // 4. Update / Insert ke Tabel Subscriptions
    const { error: subError } = await supabase
      .from('subscriptions')
      .upsert({
        user_id: user.id,
        status: 'active',
        plan_name: 'Basic',
        current_period_ends_at: oneMonthFromNow.toISOString(),
      }, { onConflict: 'user_id' })

    if (subError) throw subError

    // 5. Catat Log Pembayaran
    const { error: logError } = await supabase.from('payment_logs').insert({
      lynk_ref_id: refId,
      user_email: customerEmail,
      amount: amount,
      status: 'success'
    })

    if (logError) throw logError

    console.log(`Langganan berhasil diaktifkan untuk ${customerEmail}`);
    return new Response(JSON.stringify({ message: "Langganan berhasil diaktifkan!" }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200
    })

  } catch (err: any) {
    console.error("Webhook Error:", err.message)
    return new Response(JSON.stringify({ error: err.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400
    })
  }
})