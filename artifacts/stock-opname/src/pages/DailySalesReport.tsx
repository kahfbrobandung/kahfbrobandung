import { useState, useMemo, useEffect } from "react";
import { Link } from "wouter";
import { ArrowLeft, TrendingUp, PackageMinus, PackagePlus, AlertCircle, Trash2, Info, ChevronDown, Search } from "lucide-react";
import { useStoreName } from "@/hooks/useStoreName";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/supabase";
import { fetchAllRows, fetchLinesForVisits, getStoreIdByName, jakartaDayEndIso, jakartaDayStartIso } from "@/lib/supabase-helpers";
import { useToast } from "@/hooks/use-toast";

type VisitData = { id: string; visited_at: string; };
type LineData = { visit_id: string; barcode: string; product: string; total_quantity: number; };
type RestockData = { id: string; received_at: string; barcode: string; product: string; quantity: number; };

const DAYS_FIRST = 1; // awalnya hanya hari terbaru
const DAYS_STEP = 3; // tiap "Lihat lebih banyak" menambah 3 hari sebelumnya

type SaleItem = {
  date: string; product: string; barcode: string;
  startQty: number; restock: number; endQty: number; sold: number; endVisitId: string;
};

/** Kunci hari "YYYY-MM-DD" menurut zona waktu Jakarta. */
const dayKey = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

export default function DailySalesReport() {
  const [storeName] = useStoreName();
  const activeStore = storeName.trim();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  
  const [visibleDays, setVisibleDays] = useState(DAYS_FIRST);
  const [dateRange, setDateRange] = useState(() => {
    const today = new Date();
    const lastYear = new Date();
    lastYear.setFullYear(today.getFullYear() - 1);
    return {
      from: lastYear.toLocaleDateString('en-CA'),
      to: today.toLocaleDateString('en-CA'),
    };
  });

  // 1. AMBIL DATA
  const { data: rawData, isLoading, isError } = useQuery({
    queryKey: ['salesReport', activeStore, dateRange.from, dateRange.to],
    queryFn: async () => {
      if (!activeStore) return { visits: [], lines: [], restocks: [] };

      const storeId = await getStoreIdByName(activeStore);
      if (!storeId) return { visits: [], lines: [], restocks: [] };

      // Rentang tanggal dihitung menurut zona waktu Jakarta (WIB).
      const fromIso = jakartaDayStartIso(dateRange.from);
      const toIso = jakartaDayEndIso(dateRange.to);

      const visits = await fetchAllRows<VisitData>(
        (from, to) =>
          supabase
            .from('stock_visits')
            .select('id, visited_at')
            .eq('store_id', storeId)
            .gte('visited_at', fromIso)
            .lte('visited_at', toIso)
            .order('visited_at', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to),
      );

      const lines = await fetchLinesForVisits<LineData>(
        visits.map((v) => v.id),
        'visit_id, barcode, product, total_quantity',
      );

      const restocks = await fetchAllRows<RestockData>(
        (from, to) =>
          supabase
            .from('stock_restocks')
            .select('id, received_at, barcode, product, quantity')
            .eq('store_id', storeId)
            .gte('received_at', fromIso)
            .lte('received_at', toIso)
            .order('received_at', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to),
      );

      return { visits, lines, restocks };
    },
    enabled: !!activeStore,
  });

  // 2. HITUNG LAPORAN
  const report = useMemo(() => {
    if (!rawData) return { totalSold: 0, totalRestocked: 0, items: [], skipped: 0 };

    const productMap = new Map<string, { product: string, visits: { date: string, qty: number, id: string }[], restocks: { date: string, qty: number }[] }>();

    rawData.visits.forEach(visit => {
      const visitLines = rawData.lines.filter(l => l.visit_id === visit.id);
      visitLines.forEach(line => {
        if (!productMap.has(line.barcode)) {
          productMap.set(line.barcode, { product: line.product, visits: [], restocks: [] });
        }
        productMap.get(line.barcode)!.visits.push({ date: visit.visited_at, qty: line.total_quantity, id: visit.id });
      });
    });

    rawData.restocks.forEach(r => {
      if (!productMap.has(r.barcode)) {
         productMap.set(r.barcode, { product: r.product, visits: [], restocks: [] });
      }
      productMap.get(r.barcode)!.restocks.push({ date: r.received_at, qty: r.quantity });
    });

    let totalSold = 0;
    let totalRestocked = 0;
    let skippedCount = 0;
    const reportItems: SaleItem[] = [];

    productMap.forEach((data, barcode) => {
      if (data.visits.length < 2) return; 

      const sortedVisits = data.visits.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      for (let i = 0; i < sortedVisits.length - 1; i++) {
        const start = sortedVisits[i];
        const end = sortedVisits[i + 1];

        let restockBetween = 0;
        data.restocks.forEach(r => {
          const rTime = new Date(r.date).getTime();
          if (rTime > new Date(start.date).getTime() && rTime <= new Date(end.date).getTime()) {
            restockBetween += r.qty;
          }
        });

        const sold = (start.qty + restockBetween) - end.qty;

        totalRestocked += restockBetween;

        if (sold > 0) {
          totalSold += sold;
          reportItems.push({
            date: end.date, product: data.product, barcode,
            startQty: start.qty, restock: restockBetween, endQty: end.qty, sold, endVisitId: end.id
          });
        } else if (sold < 0) {
          skippedCount++; 
        }
      }
    });

    reportItems.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return { totalSold, totalRestocked, items: reportItems, skipped: skippedCount };
  }, [rawData]);

  // Kelompokkan penjualan per hari (terbaru lebih dulu).
  const days = useMemo(() => {
    const groups = new Map<string, SaleItem[]>();
    for (const item of report.items) {
      const key = dayKey(item.date);
      const list = groups.get(key) ?? [];
      list.push(item);
      groups.set(key, list);
    }
    return [...groups.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, items]) => ({
        key,
        date: items[0].date,
        items: items.sort((a, b) => a.product.localeCompare(b.product, "id")),
        totalSold: items.reduce((sum, i) => sum + i.sold, 0),
      }));
  }, [report.items]);

  const [tab, setTab] = useState<"sold" | "in">("sold");
  const [search, setSearch] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const query = search.trim().toLowerCase();
  const matches = (i: { product: string; barcode: string }) =>
    !query || i.product.toLowerCase().includes(query) || i.barcode.includes(query);

  // Semua barang masuk pada rentang tanggal, termasuk yang belum diapit dua SO.
  const incoming = useMemo(() => rawData?.restocks ?? [], [rawData]);
  const totalIncoming = incoming.reduce((sum, r) => sum + r.quantity, 0);

  const topItem = useMemo(() => {
    const totals = new Map<string, { product: string; sold: number }>();
    for (const i of report.items) {
      const t = totals.get(i.barcode) ?? { product: i.product, sold: 0 };
      t.sold += i.sold;
      totals.set(i.barcode, t);
    }
    return [...totals.values()].sort((a, b) => b.sold - a.sold)[0];
  }, [report.items]);

  const soldDays = days
    .map((d) => {
      const items = d.items.filter(matches);
      return { ...d, items, totalSold: items.reduce((sum, i) => sum + i.sold, 0) };
    })
    .filter((d) => d.items.length > 0);

  const incomingDays = (() => {
    const groups = new Map<string, RestockData[]>();
    for (const r of incoming.filter(matches)) {
      const key = dayKey(r.received_at);
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    return [...groups.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, items]) => ({
        key,
        date: items[0].received_at,
        items: [...items].sort((a, b) => a.product.localeCompare(b.product, "id")),
        total: items.reduce((sum, i) => sum + i.quantity, 0),
      }));
  })();

  const setLastDays = (n: number) => {
    const today = new Date();
    const from = new Date();
    from.setDate(today.getDate() - (n - 1));
    setDateRange({ from: from.toLocaleDateString("en-CA"), to: today.toLocaleDateString("en-CA") });
  };

  // Ganti toko atau rentang tanggal: kembali menampilkan hari terbaru saja.
  useEffect(() => {
    setVisibleDays(DAYS_FIRST);
  }, [activeStore, dateRange.from, dateRange.to, tab, query]);

  const activeDays = tab === "sold" ? soldDays.length : incomingDays.length;
  const hiddenDays = Math.max(activeDays - visibleDays, 0);

  const handleDelete = async (visitId: string) => {
    if (!window.confirm("Hapus SELURUH kunjungan SO ini (semua barang di dalamnya)? Laporan dan stok akan dihitung ulang.")) return;
    try {
      await supabase.from('stocktake_lines').delete().eq('visit_id', visitId);
      const { error } = await supabase.from('stock_visits').delete().eq('id', visitId);
      if (error) throw error;
      
      // PERBAIKAN: Invalidasi SEMUA cache agar Laporan & Home langsung terupdate
      queryClient.invalidateQueries(); 
      
      toast({ title: "Berhasil", description: "Data kunjungan dihapus." });
    } catch (error: any) {
      toast({ title: "Gagal", description: error.message, variant: "destructive" });
    }
  };

  const formatDateIndo = (dateString: string) => {
    const d = new Date(dateString); 
    return d.toLocaleDateString("id-ID", { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
  };

  return (
    <div className="min-h-[100dvh] w-full bg-slate-50 dark:bg-slate-950 flex flex-col items-center pb-12">
      <header className="w-full max-w-md bg-gradient-to-br from-sky-600 to-blue-700 text-white pt-[max(1.5rem,calc(env(safe-area-inset-top)+0.5rem))] pb-4 px-6 shadow-lg rounded-b-[1.5rem] mb-4 sticky top-0 z-20">
        <div className="flex justify-between items-start mb-2">
          <div>
            <Link href="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-100 hover:text-white mb-2 transition-colors">
              <ArrowLeft size={16} /> Kembali ke Home
            </Link>
            <h1 className="text-2xl font-serif font-bold tracking-tight">Laporan Penjualan</h1>
            <h2 className="text-sm text-sky-100 font-medium">Toko: {activeStore || "-"}</h2>
          </div>
        </div>
      </header>

      <main className="w-full max-w-md px-4 flex-1 flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-2">
          {([[7, "7 hari"], [30, "30 hari"], [366, "1 tahun"]] as const).map(([n, label]) => (
            <button key={n} type="button" onClick={() => setLastDays(n)} className="rounded-full border border-sky-200 bg-white py-2 text-xs font-bold text-sky-700 active:bg-sky-100">{label}</button>
          ))}
        </div>

        <div className="bg-white border border-sky-100 shadow-sm rounded-2xl p-4 flex gap-3">
          <div className="flex-1">
            <label className="text-xs font-semibold text-sky-700 block mb-1">Dari</label>
            <input type="date" value={dateRange.from} max={dateRange.to} onChange={(e) => setDateRange({ ...dateRange, from: e.target.value })} className="w-full px-3 py-2 bg-sky-50 border border-sky-200 rounded-xl text-sm outline-none" />
          </div>
          <div className="flex-1">
            <label className="text-xs font-semibold text-sky-700 block mb-1">Sampai</label>
            <input type="date" value={dateRange.to} min={dateRange.from} onChange={(e) => setDateRange({ ...dateRange, to: e.target.value })} className="w-full px-3 py-2 bg-sky-50 border border-sky-200 rounded-xl text-sm outline-none" />
          </div>
        </div>

        {isError && (
          <div className="bg-red-50 border border-red-200 text-red-600 rounded-2xl p-4 flex items-center gap-3">
            <AlertCircle size={20} />
            <p className="text-sm font-medium">Gagal memuat data. Periksa koneksi internet Anda.</p>
          </div>
        )}

        {isLoading ? (
           <div className="h-32 animate-pulse rounded-2xl bg-sky-100" />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-sky-100 bg-white p-4 shadow-sm">
                <p className="m-0 flex items-center gap-1.5 text-xs font-semibold text-sky-700"><TrendingUp size={14} /> Terjual</p>
                <p className="m-0 mt-1 text-3xl font-bold text-sky-700">{report.totalSold} <span className="text-sm font-normal">pcs</span></p>
              </div>
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
                <p className="m-0 flex items-center gap-1.5 text-xs font-semibold text-amber-700"><PackagePlus size={14} /> Barang Masuk</p>
                <p className="m-0 mt-1 text-3xl font-bold text-amber-700">{totalIncoming} <span className="text-sm font-normal">pcs</span></p>
              </div>
              {topItem && (
                <div className="col-span-2 flex items-center justify-between gap-3 rounded-2xl border border-sky-100 bg-white px-4 py-3 shadow-sm">
                  <div className="min-w-0">
                    <p className="m-0 text-xs font-semibold text-slate-500">Paling laris</p>
                    <p className="m-0 truncate text-sm font-bold text-slate-800">{topItem.product}</p>
                  </div>
                  <p className="m-0 shrink-0 text-lg font-bold text-sky-700">{topItem.sold} pcs</p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-xl bg-sky-100 p-1.5">
              <button type="button" aria-pressed={tab === "sold"} onClick={() => setTab("sold")} className={`flex h-11 items-center justify-center gap-2 rounded-lg text-sm font-bold ${tab === "sold" ? "bg-white text-sky-700 shadow-sm" : "text-sky-700/60"}`}><PackageMinus size={16} /> Penjualan</button>
              <button type="button" aria-pressed={tab === "in"} onClick={() => setTab("in")} className={`flex h-11 items-center justify-center gap-2 rounded-lg text-sm font-bold ${tab === "in" ? "bg-white text-sky-700 shadow-sm" : "text-sky-700/60"}`}><PackagePlus size={16} /> Barang Masuk</button>
            </div>

            <label className="relative block">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-sky-500" />
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari nama produk atau barcode..." aria-label="Cari produk" className="h-12 w-full rounded-xl border border-sky-200 bg-white pl-9 pr-3 text-base outline-none focus:border-sky-500" />
            </label>

            {tab === "sold" && report.skipped > 0 && (
              <div className="bg-amber-50 border border-amber-200 text-amber-700 rounded-2xl p-3 flex items-start gap-2 text-xs">
                <Info size={16} className="shrink-0" />
                <p className="m-0">{report.skipped} data SO <strong>stoknya bertambah</strong> sehingga tidak dihitung. Pastikan semua kiriman dicatat di Barang Masuk.</p>
              </div>
            )}

            {activeDays === 0 && (
              <div className="rounded-xl border border-dashed border-sky-200 bg-white px-4 py-8 text-center text-sm text-sky-700">
                {query ? "Produk tidak ditemukan." : tab === "sold" ? "Belum ada penjualan terdeteksi. Perlu minimal 2 SO untuk produk yang sama." : "Belum ada barang masuk pada rentang tanggal ini."}
              </div>
            )}

            {tab === "sold" && soldDays.slice(0, visibleDays).map((day) => (
              <section key={day.key} aria-label={formatDateIndo(day.date)} className="rounded-2xl border border-sky-100 bg-white p-3 shadow-sm">
                <div className="mb-1 border-b border-sky-100 pb-2">
                  <h4 className="m-0 text-sm font-bold text-slate-800">{formatDateIndo(day.date)}</h4>
                  <p className="m-0 text-xs font-semibold text-sky-700">{day.totalSold} pcs terjual · {day.items.length} produk</p>
                </div>
                <ul className="m-0 list-none divide-y divide-sky-50 p-0">
                  {day.items.map((item) => {
                    const key = `${item.endVisitId}-${item.barcode}`;
                    const open = openKey === key;
                    return (
                      <li key={key}>
                        <button type="button" aria-expanded={open} onClick={() => setOpenKey(open ? null : key)} className="flex w-full items-center gap-3 py-3 text-left">
                          <div className="min-w-0 flex-1">
                            <p className="m-0 text-sm font-bold text-slate-800">{item.product}</p>
                            {item.restock > 0 && <span className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">+{item.restock} masuk</span>}
                          </div>
                          <p className="m-0 shrink-0 text-lg font-bold text-sky-700">{item.sold} <span className="text-xs font-normal">pcs</span></p>
                          <ChevronDown size={16} className={`shrink-0 text-sky-400 transition-transform ${open ? "rotate-180" : ""}`} />
                        </button>
                        {open && (
                          <div className="pb-3">
                            <div className="grid grid-cols-3 gap-2 text-center">
                              {([["SO awal", item.startQty], ["Masuk", item.restock], ["SO akhir", item.endQty]] as const).map(([label, qty]) => (
                                <div key={label} className="rounded-lg bg-sky-50 py-2"><p className="m-0 text-[10px] font-semibold text-slate-500">{label}</p><p className="m-0 text-base font-bold text-slate-800">{qty}</p></div>
                              ))}
                            </div>
                            <div className="mt-2 flex items-center justify-between gap-2">
                              <p className="m-0 font-mono text-[11px] text-sky-600">{item.barcode}</p>
                              <button type="button" onClick={() => handleDelete(item.endVisitId)} className="flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1.5 text-[11px] font-bold text-red-500"><Trash2 size={13} /> Hapus kunjungan SO</button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}

            {tab === "in" && incomingDays.slice(0, visibleDays).map((day) => (
              <section key={day.key} aria-label={formatDateIndo(day.date)} className="rounded-2xl border border-amber-200 bg-white p-3 shadow-sm">
                <div className="mb-1 border-b border-amber-100 pb-2">
                  <h4 className="m-0 text-sm font-bold text-slate-800">{formatDateIndo(day.date)}</h4>
                  <p className="m-0 text-xs font-semibold text-amber-700">{day.total} pcs masuk · {day.items.length} catatan</p>
                </div>
                <ul className="m-0 list-none divide-y divide-amber-50 p-0">
                  {day.items.map((r) => (
                    <li key={r.id} className="flex items-center gap-3 py-3">
                      <div className="min-w-0 flex-1"><p className="m-0 text-sm font-bold text-slate-800">{r.product}</p><p className="m-0 font-mono text-[11px] text-slate-500">{r.barcode}</p></div>
                      <p className="m-0 shrink-0 text-lg font-bold text-amber-700">+{r.quantity}</p>
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            {hiddenDays > 0 && (
              <button type="button" onClick={() => setVisibleDays((n) => n + DAYS_STEP)} className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 py-3 text-sm font-bold text-sky-700">
                <ChevronDown size={16} /> Lihat lebih banyak ({hiddenDays} hari lagi)
              </button>
            )}
          </>
        )}
      </main>
    </div>
  );
}