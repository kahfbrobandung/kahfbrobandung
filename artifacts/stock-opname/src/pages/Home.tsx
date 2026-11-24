import React, { useCallback, useEffect, useState } from 'react';
import { useStoreName } from '@/hooks/useStoreName';
import { useProducts } from '@/hooks/useProducts';
import { ProductManager } from '@/components/ProductManager';
import { ThemeToggle } from '@/components/theme-toggle';
import { useToast } from '@/hooks/use-toast';
import { Box, LogOut, Package, Pencil, Store, Plus, X } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { supabase } from '@/supabase';
import { clearLocalUserCaches, fetchAllRows, fetchLinesForVisits, getStoreIdByName } from '@/lib/supabase-helpers';
import { Brand } from '@/components/brand';
import { ProductStockSheet } from '@/components/ProductStockSheet';

export default function Home() {
  const [storeName, setStoreName] = useStoreName();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  
  const { products, addProduct, removeProduct, updateProduct, replaceProducts } = useProducts();

  const [isAddStoreOpen, setIsAddStoreOpen] = useState(false);
  const [newStoreName, setNewStoreName] = useState('');
  const [isAddingStore, setIsAddingStore] = useState(false);
  const [dbStores, setDbStores] = useState<string[]>([]);
  const [correcting, setCorrecting] = useState<{ product: string; barcode: string; totalQuantity: number } | null>(null);
  const [correctionStoreId, setCorrectionStoreId] = useState<number | string | null>(null);
  const [isLoadingStores, setIsLoadingStores] = useState(true);

  const activeStore = storeName.trim();

  // 1. AMBIL DAFTAR TOKO
  const fetchStores = useCallback(async () => {
    setIsLoadingStores(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user?.id) return;
      const { data, error } = await supabase
        .from('stores')
        .select('name')
        .eq('user_id', session.user.id)
        .order('name');
      if (error) throw error;
      if (data) {
        const names = data.map((s) => s.name);
        setDbStores(names);
        if (!storeName && names.length > 0) setStoreName(names[0]);
      }
    } catch (error) {
      console.error('Gagal mengambil daftar toko:', error);
    } finally {
      setIsLoadingStores(false);
    }
  }, [storeName, setStoreName]);

  useEffect(() => { fetchStores(); }, [fetchStores]);

  // 2. HITUNG SALDO STOK SAAT INI
  //    Aturan: hitungan fisik (SO) terakhir tiap produk menjadi patokan, lalu
  //    ditambah barang masuk yang diterima SETELAH hitungan tersebut.
  //    Produk yang belum pernah dihitung = total semua barang masuknya.
  const { data: stockBalances = [], isLoading: isLoadingStocks } = useQuery({
    queryKey: ['stockBalances', activeStore],
    queryFn: async () => {
      if (!activeStore) return [];

      const storeId = await getStoreIdByName(activeStore);
      if (!storeId) return [];

      // A. 50 kunjungan SO terbaru (urut dari yang paling baru)
      const { data: visits, error: visitsError } = await supabase
        .from('stock_visits')
        .select('id, visited_at')
        .eq('store_id', storeId)
        .order('visited_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(50);
      if (visitsError) throw new Error(visitsError.message);

      type Balance = {
        store: string;
        product: string;
        barcode: string;
        totalQuantity: number;
        lastUpdated: string;
        baseAt: number; // waktu hitungan fisik terakhir (-Infinity jika belum pernah dihitung)
      };
      const balances = new Map<string, Balance>();

      // B. Detail barang per kunjungan (dibaca per halaman agar tidak terpotong 1000 baris)
      if (visits && visits.length > 0) {
        const lines = await fetchLinesForVisits<{
          visit_id: string | number;
          barcode: string;
          product: string;
          total_quantity: number;
        }>(visits.map((v) => v.id), 'visit_id, barcode, product, total_quantity');

        const linesByVisit = new Map<string | number, typeof lines>();
        for (const line of lines) {
          const list = linesByVisit.get(line.visit_id) ?? [];
          list.push(line);
          linesByVisit.set(line.visit_id, list);
        }

        // Kunjungan sudah urut dari terbaru: hitungan pertama yang ditemukan = hitungan terakhir.
        for (const visit of visits) {
          for (const line of linesByVisit.get(visit.id) ?? []) {
            if (balances.has(line.barcode)) continue;
            balances.set(line.barcode, {
              store: activeStore,
              product: line.product,
              barcode: line.barcode,
              totalQuantity: Number(line.total_quantity) || 0,
              lastUpdated: visit.visited_at,
              baseAt: new Date(visit.visited_at).getTime(),
            });
          }
        }
      }

      // C. Tambahkan barang masuk yang diterima setelah hitungan terakhir
      const restocks = await fetchAllRows<{
        product: string;
        barcode: string;
        quantity: number;
        received_at: string;
      }>(
        (from, to) =>
          supabase
            .from('stock_restocks')
            .select('product, barcode, quantity, received_at')
            .eq('store_id', storeId)
            .order('received_at', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to),
      );

      for (const r of restocks) {
        let balance = balances.get(r.barcode);
        if (!balance) {
          balance = {
            store: activeStore,
            product: r.product,
            barcode: r.barcode,
            totalQuantity: 0,
            lastUpdated: r.received_at,
            baseAt: Number.NEGATIVE_INFINITY,
          };
          balances.set(r.barcode, balance);
        }
        if (new Date(r.received_at).getTime() > balance.baseAt) {
          balance.totalQuantity += Number(r.quantity) || 0;
          if (new Date(r.received_at) > new Date(balance.lastUpdated)) {
            balance.lastUpdated = r.received_at;
          }
        }
      }

      return [...balances.values()].sort((a, b) => a.product.localeCompare(b.product, 'id'));
    },
    enabled: !!activeStore,
    // Cukup segarkan tiap 1 menit. Data juga otomatis diperbarui setelah
    // pengguna menyimpan kunjungan / barang masuk (lihat Operations).
    refetchInterval: 60_000,
  });

  const openCorrection = async (balance: { product: string; barcode: string; totalQuantity: number }) => {
    try {
      const id = await getStoreIdByName(activeStore);
      if (!id) throw new Error('Toko tidak ditemukan.');
      setCorrectionStoreId(id);
      setCorrecting(balance);
    } catch (error: any) {
      toast({ title: 'Gagal membuka koreksi', description: error.message, variant: 'destructive' });
    }
  };

  const handleLogout = async () => {
    if (!window.confirm('Apakah Anda yakin ingin keluar?')) return;
    queryClient.clear();
    await supabase.auth.signOut();
    await clearLocalUserCaches();
    setLocation('/login');
  };

  const handleAddStore = async () => {
    if (!newStoreName.trim()) return toast({ title: 'Peringatan', description: 'Nama toko tidak boleh kosong.', variant: 'destructive' });
    setIsAddingStore(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Sesi tidak ditemukan');
      const { error } = await supabase.from('stores').insert({ name: newStoreName.trim(), user_id: session.user.id });
      if (error) throw error;
      toast({ title: 'Sukses', description: 'Toko berhasil ditambahkan.' });
      setIsAddStoreOpen(false); setNewStoreName(''); fetchStores();
    } catch (error: any) {
      toast({ title: 'Gagal', description: error.message, variant: 'destructive' });
    } finally { setIsAddingStore(false); }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-sky-50/50 dark:bg-slate-950 flex flex-col items-center pb-24">
      <header className="w-full max-w-md bg-gradient-to-br from-sky-600 to-blue-700 text-white pt-[max(3rem,calc(env(safe-area-inset-top)+1rem))] pb-6 px-6 shadow-lg rounded-b-[2rem] mb-6 sticky top-0 z-20">
        <div className="flex justify-between items-start mb-4">
          <div>
            <h1 className="m-0"><Brand tone="light" size={38} /></h1>
            <p className="text-sky-100 text-sm mt-2">Catat stok toko dari HP</p>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <button onClick={handleLogout} className="flex items-center gap-1 bg-red-500/90 hover:bg-red-600 active:scale-95 transition-all px-3 py-2 rounded-lg text-xs font-bold shadow-sm">
              <LogOut size={14} /> Logout
            </button>
          </div>
        </div>
        
      </header>

      <main className="w-full max-w-md px-4 flex flex-col gap-5">
        
        <div className="bg-white dark:bg-slate-900 border border-sky-100 dark:border-slate-800 shadow-sm rounded-2xl p-5">
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-sky-700 dark:text-sky-500 uppercase tracking-wider flex items-center gap-1"><Box size={12} /> Toko Aktif</label>
                <div className="flex gap-1">
                  <select value={storeName} onChange={(e) => setStoreName(e.target.value)} disabled={isLoadingStores} className="w-full px-2 py-2 bg-sky-50 dark:bg-slate-950 border border-sky-200 dark:border-slate-800 rounded-lg text-sm font-medium focus:ring-2 focus:ring-sky-500 outline-none appearance-none">
                    <option value="" disabled>{isLoadingStores ? 'Memuat toko...' : 'Pilih Toko...'}</option>
                    {dbStores.map((s) => (<option key={s} value={s}>{s}</option>))}
                  </select>
                  <button onClick={() => setIsAddStoreOpen(true)} className="flex-none px-2 bg-sky-100 text-sky-700 hover:bg-sky-200 dark:bg-sky-900/30 dark:text-sky-400 rounded-lg flex items-center justify-center transition-colors shadow-sm" title="Tambah Toko"><Plus size={18} /></button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <ProductManager 
          products={products} 
          onAdd={addProduct} 
          onRemove={removeProduct} 
          onUpdate={updateProduct} 
          onReplace={replaceProducts} 
        />

        <section className="bg-white dark:bg-slate-900 border border-sky-100 dark:border-slate-800 shadow-sm rounded-2xl p-5">
          <h2 className="font-serif text-lg font-bold flex items-center gap-2 mb-4 text-slate-800 dark:text-slate-100">
            <Package size={18} className="text-sky-600" /> Stok Produk Saat Ini
          </h2>
          {isLoadingStocks ? (
            <p className="text-center text-sm text-sky-500 py-4 animate-pulse">Menghubungkan ke Database...</p>
          ) : stockBalances.length === 0 ? (
            <p className="text-center text-sm text-sky-500 py-4">Belum ada stok barang di toko ini.</p>
          ) : (
            <div className="space-y-2">
              {stockBalances.map((balance: any) => (
                <div key={`${balance.store}-${balance.barcode}`} className="flex items-center justify-between p-3 rounded-xl border border-sky-50 dark:border-slate-800 bg-sky-50/30 dark:bg-slate-950/50">
                  <div className="min-w-0 pr-2">
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-200 truncate">{balance.product}</p>
                    <p className="text-[11px] text-sky-500 font-mono mt-0.5">{balance.barcode}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-lg font-bold text-sky-700 dark:text-sky-400 bg-sky-100 dark:bg-sky-900/30 px-3 py-1 rounded-lg">{balance.totalQuantity}</span>
                    <button
                      type="button"
                      onClick={() => openCorrection(balance)}
                      aria-label={`Koreksi stok ${balance.product}`}
                      className="flex h-10 w-10 items-center justify-center rounded-lg bg-white text-sky-700 shadow-sm border border-sky-100 active:scale-95 dark:bg-slate-900 dark:border-slate-800"
                    ><Pencil size={16} /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

      </main>

      {correcting && correctionStoreId !== null && (
        <ProductStockSheet
          storeId={correctionStoreId}
          storeName={activeStore}
          product={correcting.product}
          barcode={correcting.barcode}
          currentQuantity={correcting.totalQuantity}
          onClose={() => setCorrecting(null)}
        />
      )}

      {isAddStoreOpen && (
        <div className="fixed inset-0 bg-sky-950/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4 animate-in fade-in zoom-in-95">
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 w-full max-w-sm shadow-2xl space-y-4 border border-sky-100 dark:border-slate-800">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-lg flex items-center gap-2 text-sky-900 dark:text-sky-100"><Store size={18} /> Tambah Toko</h3>
              <button onClick={() => setIsAddStoreOpen(false)} className="text-sky-400 hover:text-sky-600"><X size={20} /></button>
            </div>
            <p className="text-xs text-sky-600">Tambahkan cabang atau toko baru untuk akun Anda.</p>
            <div>
              <label className="text-xs font-bold text-sky-700 uppercase mb-1 block">Nama Toko</label>
              <input type="text" value={newStoreName} onChange={(e) => setNewStoreName(e.target.value)} placeholder="Contoh: Cabang Dago" className="w-full px-3 py-2 bg-sky-50 dark:bg-slate-950 border border-sky-200 dark:border-slate-800 rounded-lg text-sm focus:ring-2 focus:ring-sky-500 outline-none" autoFocus />
            </div>
            <div className="flex gap-2 pt-2">
              <button onClick={() => setIsAddStoreOpen(false)} className="flex-1 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg text-sm font-bold hover:bg-slate-200 transition-colors">Batal</button>
              <button onClick={handleAddStore} disabled={isAddingStore} className="flex-1 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-sm font-bold disabled:opacity-50 transition-colors shadow-sm">{isAddingStore ? 'Menyimpan...' : 'Simpan Toko'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}