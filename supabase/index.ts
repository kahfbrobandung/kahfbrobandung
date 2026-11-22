import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
)

serve(async (req) => {
  // Hanya menerima request POST
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })

  try {
    const body = await req.json()
    console.log("Data dari Lynk:", body)

    // Asumsi format dari Lynk.id (biasanya ada refId, amount, dan customer)
    const { refId, amount, customer } = body

    if (!refId || !customer?.email) {
      throw new Error("Data tidak lengkap. Pastikan ada refId dan email customer.");
    }

    // 1. Cegah Duplikasi (Jika Lynk kirim webhook 2x)
    const { data: existingLog } = await supabase
      .from('payment_logs')
      .select('id')
      .eq('lynk_ref_id', refId)
      .single()
    
    if (existingLog) {
      return new Response('Webhook sudah pernah diproses', { status: 200 })
    }

    // 2. Cari User berdasarkan Email di tabel auth.users
    const { data: users, error: userError } = await supabase
      .from('users') // Mengambil dari auth.users bawaan Supabase
      .select('id')
      .eq('email', customer.email)
      .single()

    if (userError || !users) {
      throw new Error(`User dengan email ${customer.email} tidak ditemukan di database.`);
    }

    const userId = users.id
    const oneMonthFromNow = new Date()
    oneMonthFromNow.setMonth(oneMonthFromNow.getMonth() + 1)

    // 3. Update Status Langganan (Menjadi Active & Perpanjang 1 Bulan)
    const { error: subError } = await supabase
      .from('subscriptions')
      .upsert({
        user_id: userId,
        status: 'active',
        plan_name: 'Basic',
        current_period_ends_at: oneMonthFromNow.toISOString(),
      }, { onConflict: 'user_id' })

    if (subError) throw subError

    // 4. Catat Log Pembayaran (Agar tidak dobel)
    await supabase.from('payment_logs').insert({
      lynk_ref_id: refId,
      user_email: customer.email,
      amount: amount,
      status: 'success'
    })

    return new Response(JSON.stringify({ message: "Langganan berhasil diaktifkan!" }), { 
      headers: { 'Content-Type': 'application/json' }, status: 200 
    })
  } catch (err: any) {
    console.error("Error Webhook:", err.message)
    return new Response(JSON.stringify({ error: err.message }), { 
      headers: { 'Content-Type': 'application/json' }, status: 400 
    })
  }
})