import { supabase } from '@/supabase';

// ===========================================================================
// Helper data Supabase yang dipakai bersama oleh beberapa halaman.
//
// Kenapa perlu:
//  - Supabase membatasi setiap permintaan maksimal 1000 baris. Tanpa paginasi,
//    data yang lebih besar terpotong diam-diam sehingga stok & laporan salah.
//  - Pencarian toko harus dibatasi pada akun yang sedang login dan memakai
//    pencocokan nama yang tepat (bukan ILIKE yang menganggap "_" dan "%"
//    sebagai karakter pengganti).
// ===========================================================================

const PAGE_SIZE = 1000;
const ID_CHUNK_SIZE = 100;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

/** Menyamakan nama toko: abaikan spasi ganda, huruf besar/kecil, dan variasi Unicode. */
export function normalizeStoreName(name: string): string {
  return name.trim().normalize('NFKC').replace(/\s+/g, ' ').toLocaleLowerCase('id-ID');
}

/**
 * Mengambil SEMUA baris dengan membaca halaman demi halaman (1000 baris/halaman).
 * `buildPage` harus memanggil `.range(from, to)` pada query-nya.
 */
export async function fetchAllRows<T>(
  buildPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await buildPage(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  return rows;
}

/** Mengambil baris stocktake_lines untuk banyak kunjungan sekaligus (aman dari batas 1000 baris). */
export async function fetchLinesForVisits<T>(
  visitIds: Array<string | number>,
  columns: string,
): Promise<T[]> {
  const all: T[] = [];
  for (let i = 0; i < visitIds.length; i += ID_CHUNK_SIZE) {
    const chunk = visitIds.slice(i, i + ID_CHUNK_SIZE);
    const rows = await fetchAllRows<T>(
      (from, to) =>
        supabase
          .from('stocktake_lines')
          .select(columns)
          .in('visit_id', chunk)
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<PageResult<T>>,
    );
    all.push(...rows);
  }
  return all;
}

/**
 * Mencari ID toko milik pengguna yang sedang login berdasarkan nama.
 * Mengembalikan null jika tidak ada. Melempar error jika permintaan gagal
 * (mis. tidak ada koneksi), supaya pemanggil bisa membedakannya.
 */
export async function getStoreIdByName(name: string): Promise<number | string | null> {
  const wanted = normalizeStoreName(name);
  if (!wanted) return null;

  const {
    data: { session },
  } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) return null;

  const { data, error } = await supabase
    .from('stores')
    .select('id, name')
    .eq('user_id', userId);

  if (error) throw new Error(error.message);

  const match = (data ?? []).find((s) => normalizeStoreName(String(s.name)) === wanted);
  return match ? match.id : null;
}

/** Awal hari (00:00) pada tanggal "YYYY-MM-DD" menurut zona waktu Jakarta, dalam format ISO UTC. */
export function jakartaDayStartIso(date: string): string {
  return new Date(`${date}T00:00:00+07:00`).toISOString();
}

/** Akhir hari (23:59:59.999) pada tanggal "YYYY-MM-DD" menurut zona waktu Jakarta, dalam format ISO UTC. */
export function jakartaDayEndIso(date: string): string {
  return new Date(`${date}T23:59:59.999+07:00`).toISOString();
}

/** Hapus cache offline yang berisi data akun sebelumnya (dipanggil saat logout). */
export async function clearLocalUserCaches(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.includes('supabase')).map((n) => caches.delete(n)));
    }
  } catch (err) {
    console.warn('Gagal membersihkan cache lokal:', err);
  }
}


/**
 * Sesi login yang tersimpan di HP. Dipakai saat offline: Supabase mencoba memperbarui
 * token yang kedaluwarsa lewat internet, dan jika gagal, getSession() mengembalikan
 * "tidak login" padahal pengguna sebenarnya masih login.
 */
export function readStoredSession(): { user: { id: string } } | null {
  try {
    const ref = new URL(import.meta.env.VITE_SUPABASE_URL).hostname.split('.')[0];
    const raw = localStorage.getItem(`sb-${ref}-auth-token`);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed?.user?.id ? parsed : null;
  } catch {
    return null;
  }
}
