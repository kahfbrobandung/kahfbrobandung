import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

// Fail-fast dengan pesan yang jelas: tanpa ini aplikasi hanya menampilkan
// layar "Memuat..." selamanya tanpa alasan yang bisa dipahami.
if (!supabaseUrl || !supabaseAnonKey) {
  const loader = document.getElementById('initial-loader');
  if (loader) {
    loader.innerHTML =
      '<div style="max-width:320px;text-align:center;font-family:Inter,sans-serif;color:#991b1b;padding:16px">' +
      '<p style="font-weight:700;margin:0 0 8px">Aplikasi belum dikonfigurasi</p>' +
      '<p style="font-size:13px;margin:0">VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY belum diisi di Environment Variables. Hubungi administrator.</p>' +
      '</div>';
  }
  throw new Error(
    'FATAL: VITE_SUPABASE_URL atau VITE_SUPABASE_ANON_KEY belum diatur di Environment Variables!',
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
