import { useCallback, useEffect, useState } from "react";
import { Check, Pencil, Trash2, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/supabase";
import { useToast } from "@/hooks/use-toast";

// Lembar koreksi stok satu produk.
//
// Stok yang tampil di beranda = hitungan SO terakhir + barang masuk setelahnya.
// Karena itu kesalahan input dikoreksi pada catatan sumbernya (hitungan SO atau
// barang masuk), bukan dengan menimpa angka total. Laporan penjualan ikut benar.

interface CountRow {
  id: number | string;
  total_quantity: number;
  visited_at: string;
}
interface RestockRow {
  id: number | string;
  quantity: number;
  received_at: string;
  note: string | null;
}

interface Props {
  storeId: number | string;
  storeName: string;
  product: string;
  barcode: string;
  currentQuantity: number;
  onClose: () => void;
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  });

export function ProductStockSheet({ storeId, storeName, product, barcode, currentQuantity, onClose }: Props) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [counts, setCounts] = useState<CountRow[]>([]);
  const [restocks, setRestocks] = useState<RestockRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ kind: "count" | "restock"; id: number | string } | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: visits, error: vErr } = await supabase
        .from("stock_visits")
        .select("id, visited_at")
        .eq("store_id", storeId)
        .order("visited_at", { ascending: false })
        .limit(50);
      if (vErr) throw new Error(vErr.message);

      const visitDates = new Map<string | number, string>((visits ?? []).map((v) => [v.id, v.visited_at]));
      let countRows: CountRow[] = [];
      if (visitDates.size > 0) {
        const { data: lines, error: lErr } = await supabase
          .from("stocktake_lines")
          .select("id, visit_id, total_quantity")
          .in("visit_id", [...visitDates.keys()])
          .eq("barcode", barcode);
        if (lErr) throw new Error(lErr.message);
        countRows = (lines ?? [])
          .map((l) => ({
            id: l.id,
            total_quantity: Number(l.total_quantity) || 0,
            visited_at: visitDates.get(l.visit_id) ?? "",
          }))
          .sort((a, b) => b.visited_at.localeCompare(a.visited_at))
          .slice(0, 5);
      }

      const { data: rs, error: rErr } = await supabase
        .from("stock_restocks")
        .select("id, quantity, received_at, note")
        .eq("store_id", storeId)
        .eq("barcode", barcode)
        .order("received_at", { ascending: false })
        .limit(10);
      if (rErr) throw new Error(rErr.message);

      setCounts(countRows);
      setRestocks((rs ?? []).map((r) => ({ ...r, quantity: Number(r.quantity) || 0 })));
    } catch (err) {
      toast({
        title: "Gagal memuat riwayat",
        description: err instanceof Error ? err.message : "Periksa koneksi internet Anda.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [storeId, barcode, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const refreshEverywhere = async () => {
    await queryClient.invalidateQueries();
    await load();
  };

  const startEdit = (kind: "count" | "restock", id: number | string, value: number) => {
    setEditing({ kind, id });
    setDraft(String(value));
  };

  const saveEdit = async () => {
    if (!editing) return;
    const value = Number(draft);
    if (!Number.isInteger(value) || value < 0 || (editing.kind === "restock" && value === 0)) {
      toast({
        title: "Jumlah tidak valid",
        description: editing.kind === "restock" ? "Isi bilangan bulat lebih dari 0." : "Isi bilangan bulat 0 atau lebih.",
        variant: "destructive",
      });
      return;
    }
    setBusy(true);
    try {
      const { error } =
        editing.kind === "count"
          ? await supabase
              .from("stocktake_lines")
              .update({
                total_quantity: value,
                display_quantity: value,
                secondary_display_quantity: 0,
                warehouse_quantity: 0,
              })
              .eq("id", editing.id)
          : await supabase.from("stock_restocks").update({ quantity: value }).eq("id", editing.id);
      if (error) throw new Error(error.message);
      setEditing(null);
      toast({ title: "Perubahan disimpan" });
      await refreshEverywhere();
    } catch (err) {
      toast({
        title: "Gagal menyimpan",
        description: err instanceof Error ? err.message : "Coba lagi.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (kind: "count" | "restock", id: number | string, label: string) => {
    if (!window.confirm(`Hapus ${label}? Stok akan dihitung ulang.`)) return;
    setBusy(true);
    try {
      const { error } =
        kind === "count"
          ? await supabase.from("stocktake_lines").delete().eq("id", id)
          : await supabase.from("stock_restocks").delete().eq("id", id);
      if (error) throw new Error(error.message);
      toast({ title: "Catatan dihapus" });
      await refreshEverywhere();
    } catch (err) {
      toast({
        title: "Gagal menghapus",
        description: err instanceof Error ? err.message : "Coba lagi.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const row = (kind: "count" | "restock", id: number | string, value: number, date: string, label: string, note?: string | null) => {
    const isEditing = editing?.kind === kind && editing.id === id;
    return (
      <li key={`${kind}-${id}`} className="flex items-center justify-between gap-2 rounded-xl border border-sky-100 bg-white p-3 dark:border-slate-800 dark:bg-slate-950/50">
        <div className="min-w-0">
          <p className="text-xs text-slate-500 dark:text-slate-400">{fmtDate(date)}</p>
          {note ? <p className="truncate text-[11px] text-slate-400">{note}</p> : null}
          {isEditing ? (
            <input
              type="number"
              inputMode="numeric"
              min={0}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label="Jumlah baru"
              autoFocus
              className="mt-1 w-24 rounded-lg border border-sky-300 bg-sky-50 px-2 py-1.5 text-base font-bold outline-none focus:ring-2 focus:ring-sky-500 dark:bg-slate-950"
            />
          ) : (
            <p className="mt-0.5 text-lg font-bold text-sky-800 dark:text-sky-300">{value}</p>
          )}
        </div>
        <div className="flex shrink-0 gap-1">
          {isEditing ? (
            <>
              <button type="button" disabled={busy} onClick={saveEdit} aria-label="Simpan" className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-600 text-white active:scale-95 disabled:opacity-50"><Check size={18} /></button>
              <button type="button" disabled={busy} onClick={() => setEditing(null)} aria-label="Batal" className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-600 active:scale-95 dark:bg-slate-800"><X size={18} /></button>
            </>
          ) : (
            <>
              <button type="button" disabled={busy} onClick={() => startEdit(kind, id, value)} aria-label={`Ubah ${label}`} className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-50 text-sky-700 active:scale-95 dark:bg-sky-900/30"><Pencil size={17} /></button>
              <button type="button" disabled={busy} onClick={() => remove(kind, id, label)} aria-label={`Hapus ${label}`} className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-50 text-red-600 active:scale-95 dark:bg-red-900/20"><Trash2 size={17} /></button>
            </>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-sky-950/60 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={`Koreksi stok ${product}`} onClick={onClose}>
      <div
        className="max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl dark:bg-slate-900"
        style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="m-0 text-lg font-bold text-slate-800 dark:text-slate-100">{product}</h3>
            <p className="m-0 font-mono text-[11px] text-sky-600">{barcode} · {storeName}</p>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Stok saat ini: <strong>{currentQuantity}</strong></p>
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800"><X size={18} /></button>
        </div>

        <p className="mb-4 rounded-xl bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
          Stok dihitung dari hitungan SO terakhir ditambah barang masuk setelahnya. Perbaiki catatan yang salah di bawah, dan stok akan dihitung ulang otomatis.
        </p>

        {loading ? (
          <p className="py-6 text-center text-sm text-sky-600 animate-pulse">Memuat riwayat...</p>
        ) : (
          <div className="space-y-5">
            <section>
              <h4 className="mb-2 text-sm font-bold text-slate-700 dark:text-slate-200">Hitungan SO</h4>
              {counts.length === 0 ? (
                <p className="text-xs text-slate-400">Belum ada hitungan SO untuk produk ini.</p>
              ) : (
                <ul className="m-0 list-none space-y-2 p-0">
                  {counts.map((c, i) => row("count", c.id, c.total_quantity, c.visited_at, i === 0 ? "hitungan SO terakhir" : "hitungan SO ini"))}
                </ul>
              )}
            </section>
            <section>
              <h4 className="mb-2 text-sm font-bold text-slate-700 dark:text-slate-200">Barang masuk</h4>
              {restocks.length === 0 ? (
                <p className="text-xs text-slate-400">Belum ada barang masuk untuk produk ini.</p>
              ) : (
                <ul className="m-0 list-none space-y-2 p-0">
                  {restocks.map((r) => row("restock", r.id, r.quantity, r.received_at, "barang masuk ini", r.note))}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
