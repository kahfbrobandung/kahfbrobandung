import { Link } from "wouter";
import { ArrowLeft } from "lucide-react";
import { Brand } from "@/components/brand";

const WA_NUMBER =
  (import.meta.env.VITE_WA_NUMBER as string | undefined) || "6285173033115";
const WA_URL = `https://wa.me/${WA_NUMBER}`;
const UPDATED = "28 November 2026";

type Section = { title: string; body: string[] };

const TERMS: Section[] = [
  {
    title: "1. Tentang layanan",
    body: [
      "Stocku adalah aplikasi web untuk mencatat stok toko: hitung stok (stock opname), catat barang masuk, dan baca laporan penjualan dari selisih stok. Layanan dapat dipakai lewat browser dan dipasang di layar utama HP.",
    ],
  },
  {
    title: "2. Akun",
    body: [
      "Anda mendaftar dengan email aktif dan password. Anda bertanggung jawab menjaga kerahasiaan password dan semua aktivitas di akun Anda.",
      "Satu akun dipakai untuk satu pemilik usaha. Jangan membagikan akun kepada pihak yang tidak Anda percaya.",
    ],
  },
  {
    title: "3. Masa percobaan dan langganan",
    body: [
      "Akun baru mendapat masa percobaan gratis 7 hari. Setelah masa percobaan berakhir, akses ke fitur dikunci sampai Anda berlangganan.",
      "Langganan dibayar lewat Lynk.id dan berlaku 30 hari sejak pembayaran. Jika dibayar sebelum langganan berakhir, masa aktif diperpanjang dari tanggal berakhir yang lama.",
      "Agar langganan aktif otomatis, gunakan email yang sama dengan email akun Stocku saat checkout di Lynk.id. Bila email berbeda, hubungi kami lewat WhatsApp dengan bukti pembayaran.",
    ],
  },
  {
    title: "4. Data Anda",
    body: [
      "Data stok, produk, dan toko yang Anda masukkan adalah milik Anda. Kami memakainya hanya untuk menjalankan layanan ini.",
      "Anda dapat mengekspor daftar produk ke CSV kapan saja dari Beranda. Kami menyarankan Anda menyimpan cadangan data penting sendiri.",
    ],
  },
  {
    title: "5. Penggunaan yang wajar",
    body: [
      "Dilarang memakai layanan untuk tujuan melanggar hukum, mencoba membobol akun atau sistem, atau mengganggu pengguna lain.",
      "Kami dapat membatasi atau menghentikan akun yang melanggar ketentuan ini.",
    ],
  },
  {
    title: "6. Ketersediaan dan batas tanggung jawab",
    body: [
      "Kami berusaha menjaga layanan tetap berjalan, tetapi tidak menjamin layanan bebas gangguan. Gangguan dapat terjadi karena pemeliharaan, masalah jaringan, atau penyedia pihak ketiga.",
      "Laporan penjualan dihitung dari data yang Anda masukkan. Keakuratannya bergantung pada ketelitian hitung stok dan pencatatan barang masuk. Keputusan usaha tetap menjadi tanggung jawab Anda.",
    ],
  },
  {
    title: "7. Perubahan syarat",
    body: [
      "Syarat ini dapat diperbarui. Versi terbaru selalu ada di halaman ini. Dengan terus memakai layanan setelah perubahan, Anda dianggap menyetujuinya.",
    ],
  },
];

const PRIVACY: Section[] = [
  {
    title: "1. Data yang kami simpan",
    body: [
      "Akun: alamat email Anda. Password disimpan dalam bentuk terenkripsi oleh penyedia autentikasi, sehingga kami tidak dapat membacanya.",
      "Data usaha: nama toko, daftar produk (nama, barcode, kategori), hasil hitung stok, dan catatan barang masuk.",
      "Pembayaran: email pembeli, nominal, dan nomor referensi transaksi yang dikirim Lynk.id. Kami tidak menyimpan data kartu atau rekening Anda.",
    ],
  },
  {
    title: "2. Untuk apa data dipakai",
    body: [
      "Menjalankan fitur Stocku, mengaktifkan dan memperpanjang langganan, serta membantu Anda bila ada masalah. Kami tidak menjual data Anda kepada pihak lain.",
    ],
  },
  {
    title: "3. Di mana data disimpan",
    body: [
      "Data disimpan di Supabase (database dan autentikasi). Aplikasi dan API berjalan di Vercel. Pembayaran diproses oleh Lynk.id. Pihak-pihak ini memproses data sesuai kebijakan masing-masing.",
      "Setiap akun hanya dapat melihat data tokonya sendiri.",
    ],
  },
  {
    title: "4. Penyimpanan di HP Anda",
    body: [
      "Agar aplikasi tetap bisa dipakai tanpa sinyal, sebagian data disimpan sementara di HP: draf keranjang hitung stok, antrean data offline, dan cache data terakhir. Data ini hilang jika Anda keluar dari akun atau membersihkan data browser.",
    ],
  },
  {
    title: "5. Hak Anda",
    body: [
      "Anda dapat meminta data Anda diperbaiki atau akun beserta datanya dihapus dengan menghubungi kami lewat WhatsApp.",
    ],
  },
  {
    title: "6. Perubahan kebijakan",
    body: [
      "Kebijakan ini dapat diperbarui. Versi terbaru selalu ada di halaman ini.",
    ],
  },
];

export default function Legal({ type }: { type: "terms" | "privacy" }) {
  const isTerms = type === "terms";
  const sections = isTerms ? TERMS : PRIVACY;

  return (
    <div className="min-h-[100dvh] w-full bg-sky-50/50 dark:bg-slate-950 flex flex-col items-center pb-16">
      <header className="w-full max-w-md bg-gradient-to-br from-sky-600 to-blue-700 text-white pt-[max(2.5rem,calc(env(safe-area-inset-top)+1rem))] pb-6 px-6 shadow-lg rounded-b-[2rem] mb-6">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-100 hover:text-white mb-3">
          <ArrowLeft size={16} /> Kembali
        </Link>
        <h1 className="m-0 mb-2"><Brand tone="light" size={30} /></h1>
        <p className="text-xl font-serif font-bold">{isTerms ? "Syarat Layanan" : "Kebijakan Privasi"}</p>
        <p className="text-xs text-sky-100 mt-1">Diperbarui {UPDATED}</p>
      </header>

      <main className="w-full max-w-md px-4 flex flex-col gap-4">
        {sections.map((s) => (
          <section key={s.title} className="bg-white dark:bg-slate-900 border border-sky-100 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
            <h2 className="font-serif text-base font-bold text-slate-800 dark:text-slate-100 mb-2">{s.title}</h2>
            {s.body.map((p, i) => (
              <p key={i} className="text-sm leading-relaxed text-slate-600 dark:text-slate-300 mt-2 first:mt-0">{p}</p>
            ))}
          </section>
        ))}

        <section className="bg-white dark:bg-slate-900 border border-sky-100 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
          <h2 className="font-serif text-base font-bold text-slate-800 dark:text-slate-100 mb-2">Kontak</h2>
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Pertanyaan atau kendala pembayaran? Hubungi kami lewat{" "}
            <a href={WA_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-sky-700 underline">WhatsApp</a>.
          </p>
        </section>

        <p className="text-center text-xs text-slate-500">
          <Link href={isTerms ? "/privasi" : "/syarat"} className="font-semibold text-sky-700 underline">
            {isTerms ? "Baca Kebijakan Privasi" : "Baca Syarat Layanan"}
          </Link>
        </p>
      </main>
    </div>
  );
}
