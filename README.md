# Stocku

Stocku adalah aplikasi web untuk mencatat stok toko, kunjungan stock opname (SO), dan laporan penjualan. Bisa dipakai di HP (PWA), tetap mencatat saat offline, lalu sinkron otomatis. Dijual dengan sistem langganan lewat Lynk.id.

## Struktur proyek

| Folder | Isi |
| --- | --- |
| `artifacts/stock-opname` | Aplikasi (React + Vite, PWA). Dipasang sebagai project Vercel **frontend**. |
| `artifacts/api-server` | API Express + webhook Lynk.id. Dipasang sebagai project Vercel **API**. |
| `lib/db` | Skema database (Drizzle). |
| `supabase/migrations` | Perubahan database yang sudah diterapkan, berurutan. |

Alur data: aplikasi membaca/menulis data pengguna langsung ke Supabase (dilindungi RLS per akun). API dipakai untuk hal yang harus aman di server: webhook pembayaran Lynk.id, pengecekan langganan, dan buku besar stok.

## Setup (sekali saja)

### 1. Supabase
Buat project, lalu catat **Project URL**, **anon key**, **service_role key**, dan **connection string** (Settings → Database).
Aktifkan **Leaked Password Protection**: Authentication → Sign In / Providers → Password.

### 2. Vercel — dua project dari repo yang sama
| | Frontend | API |
| --- | --- | --- |
| Root Directory | `artifacts/stock-opname` | `artifacts/api-server` |
| Env wajib | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_URL` (alamat API) | `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LYNK_MERCHANT_KEY` |

Isi env untuk **Production dan Preview**. Daftar lengkap dan penjelasannya ada di `.env.example`.
Kunci `service_role` hanya boleh ada di project API, tidak pernah di frontend.

### 3. Lynk.id (aktivasi otomatis)
1. Di dashboard Lynk.id, isi URL webhook: `https://<alamat-api>/api/webhooks/lynk`
2. Salin **Merchant Key** ke env `LYNK_MERCHANT_KEY` di project API, lalu redeploy.
3. Uji dengan satu pembayaran kecil. Pastikan baris di tabel `subscriptions` menjadi aktif.
4. Baru setelah itu nyalakan penguncian: `ENFORCE_SUBSCRIPTION=true` (API) dan `VITE_ENFORCE_SUBSCRIPTION=true` + `VITE_AUTO_ACTIVATION=true` (frontend). Pastikan semua pelanggan lama sudah punya baris langganan sebelum menyalakannya.

Alur otomatis: pembeli bayar di Lynk.id, lalu langganan aktif sendiri. Pembeli yang membayar **sebelum** mendaftar juga aman: pembayarannya disimpan dan otomatis aktif begitu emailnya terdaftar dan terverifikasi. Pastikan pembeli memakai email yang sama di Lynk.id dan di aplikasi.

Webhook memverifikasi tanda tangan Lynk.id, tidak memproses pembayaran yang sama dua kali, dan tidak pernah mengubah akun Owner.

## Menjalankan lokal
```bash
pnpm install
cp .env.example .env   # isi nilainya
pnpm --filter @workspace/api-server run dev
pnpm --filter @workspace/stock-opname run dev
pnpm run typecheck
```

## Pemecahan masalah
- **Layar putih / "terjadi kesalahan"**: muat ulang; data yang sudah tersimpan tetap aman. Lihat log di Vercel → Logs.
- **API error 500 `DATABASE_URL must be set`**: env API belum diisi (lihat langkah 2).
- **Langganan tidak aktif setelah bayar**: cek Vercel → Logs project API untuk `/api/webhooks/lynk`, dan pastikan `LYNK_MERCHANT_KEY` benar.
