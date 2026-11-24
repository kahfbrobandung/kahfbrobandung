import { useState, useRef } from "react";
import type { Product } from "@/hooks/useProducts";
import { Package, Plus, Trash2, Upload, Download, Edit2, Check, X, AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

// Terjemahkan error database menjadi pesan yang mudah dipahami pengguna.
function friendlyError(err: any): string {
  if (err?.code === '23505') return 'Barcode ini sudah terdaftar di daftar produk Anda.';
  return err?.message || 'Terjadi kesalahan. Coba lagi.';
}

interface ProductManagerProps {
  products: Product[];
  onAdd: (product: Product) => Promise<void>;
  onRemove: (barcode: string) => Promise<void>;
  onUpdate: (oldBarcode: string, product: Product) => Promise<void>;
  onReplace: (products: Product[]) => Promise<void>;
}

export function ProductManager({ products, onAdd, onRemove, onUpdate, onReplace }: ProductManagerProps) {
  const { toast } = useToast();
  const [isOpen, setIsOpen] = useState(false); // Tertutup secara bawaan; dibuka hanya saat dipakai
  const [newName, setNewName] = useState("");
  const [newBarcode, setNewBarcode] = useState("");
  const [newCategory, setNewCategory] = useState("");
  
  const [editingBarcode, setEditingBarcode] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editBarcode, setEditBarcode] = useState("");
  const [editCategory, setEditCategory] = useState("");
  
  const importInputRef = useRef<HTMLInputElement>(null);
  const [isImporting, setIsImporting] = useState(false); // State untuk indikator loading

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newBarcode.trim()) return toast({ title: "Peringatan", description: "Nama dan Barcode wajib diisi.", variant: "destructive" });
    try {
      await onAdd({ name: newName.trim(), barcode: newBarcode.trim(), category: newCategory.trim() || 'Umum' });
      setNewName(""); setNewBarcode(""); setNewCategory("");
      toast({ title: "Berhasil", description: "Produk ditambahkan ke Cloud." });
    } catch (err: any) {
      toast({ title: "Gagal menambah produk", description: friendlyError(err), variant: "destructive" });
    }
  };

  const handleEditSubmit = async (oldBarcode: string) => {
    if (!editName.trim() || !editBarcode.trim()) return;
    try {
      await onUpdate(oldBarcode, { name: editName.trim(), barcode: editBarcode.trim(), category: editCategory.trim() || 'Umum' });
      setEditingBarcode(null);
    } catch (err: any) {
      toast({ title: "Gagal menyimpan perubahan", description: friendlyError(err), variant: "destructive" });
    }
  };

  const handleRemove = async (p: Product) => {
    if (!window.confirm(`Hapus produk "${p.name}"?`)) return;
    try {
      await onRemove(p.barcode);
    } catch (err: any) {
      toast({ title: "Gagal menghapus produk", description: friendlyError(err), variant: "destructive" });
    }
  };

  // FUNGSI IMPOR JSON (VERSI FINAL - ANTI DUPLIKAT & ANTI SPASI)
  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!window.confirm("Impor akan MENGGANTI seluruh daftar produk saat ini dengan isi file. Lanjutkan?")) {
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      setIsImporting(true); // Mulai loading
      try {
        const text = event.target?.result as string;
        const raw = JSON.parse(text);
        const list = Array.isArray(raw) ? raw : raw.products;
        
        if (!list || !Array.isArray(list)) throw new Error("Format JSON tidak valid.");

        const validated: Product[] = list.map((item: any) => ({
          name: String(item.name || item.product || "").trim(),
          barcode: String(item.barcode || "").trim(), // <--- Membersihkan spasi
          category: String(item.category || "Umum").trim()
        })).filter((p: Product) => p.name && p.barcode);

        // Menunggu proses batch & filter dari useProducts.ts selesai
        await onReplace(validated);
        
        toast({ title: "Sukses", description: `${validated.length} produk berhasil diimpor ke Cloud!` });
      } catch (err: any) {
        toast({ title: "Gagal Impor", description: err.message || "Terjadi kesalahan saat menyimpan ke database.", variant: "destructive" });
      } finally {
        setIsImporting(false); // Selesai loading (berhasil/gagal)
      }
    };
    reader.readAsText(file);
    e.target.value = ''; // Reset input agar bisa pilih file yang sama lagi
  };

  const handleExportCSV = () => {
    const cell = (value: string) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const csv = ["Nama,Barcode,Kategori", ...products.map(p => [cell(p.name), cell(p.barcode), cell(p.category || 'Umum')].join(','))].join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'produk_stocku.csv'; a.click(); URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-sky-100 dark:border-slate-800 shadow-sm rounded-2xl overflow-hidden">
      <button type="button" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)} className="w-full flex items-center justify-between p-5 hover:bg-sky-50/50 transition-colors">
        <div className="flex items-center gap-2">
          <Package size={18} className="text-sky-600" />
          <h2 className="font-serif text-lg font-bold text-slate-800">Kelola Produk Master</h2>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold bg-sky-100 text-sky-700 px-2 py-1 rounded-md">{products.length} produk</span>
          <span className={`transition-transform duration-200 text-sky-600 ${isOpen ? 'rotate-180' : ''}`}>▼</span>
        </div>
      </button>

      {isOpen && (
        <div className="p-5 border-t border-sky-100 space-y-5 animate-in slide-in-from-top-2">
          
          {/* TOMBOL IMPOR JSON & EXPORT */}
          <div className="flex gap-2">
            <button 
              type="button" 
              onClick={() => importInputRef.current?.click()} 
              disabled={isImporting}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 border-2 border-dashed rounded-lg text-xs font-bold transition-colors ${
                isImporting 
                  ? 'border-slate-300 bg-slate-100 text-slate-400 cursor-not-allowed' 
                  : 'border-sky-400 bg-sky-50 text-sky-700 hover:bg-sky-100'
              }`}
            >
              {isImporting ? (
                <><Loader2 size={16} className="animate-spin" /> Memproses Data...</>
              ) : (
                <><Upload size={16} /> Impor File JSON</>
              )}
            </button>
            <input ref={importInputRef} type="file" accept=".json,application/json" className="hidden" onChange={handleImportFile} />
            
            <button onClick={handleExportCSV} disabled={isImporting} className="flex-1 flex items-center justify-center gap-1.5 py-2.5 border border-slate-200 bg-slate-50 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors disabled:opacity-50">
              <Download size={16} /> Export CSV
            </button>
          </div>

          {/* FORM TAMBAH MANUAL */}
          <form onSubmit={handleAdd} className="flex gap-2 items-end bg-slate-50 p-3 rounded-lg border border-slate-100">
            <div className="flex-1 space-y-1">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Nama</label>
              <input type="text" placeholder="Nama Produk" value={newName} onChange={(e) => setNewName(e.target.value)} className="w-full px-2 py-1.5 border border-slate-200 rounded text-sm outline-none focus:border-sky-500" />
            </div>
            <div className="flex-1 space-y-1">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Kategori</label>
              <input type="text" placeholder="Kategori" value={newCategory} onChange={(e) => setNewCategory(e.target.value)} className="w-full px-2 py-1.5 border border-slate-200 rounded text-sm outline-none focus:border-sky-500" />
            </div>
            <div className="flex-1 space-y-1">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Barcode</label>
              <input type="text" placeholder="899xxx" value={newBarcode} onChange={(e) => setNewBarcode(e.target.value)} className="w-full px-2 py-1.5 border border-slate-200 rounded text-sm outline-none focus:border-sky-500" />
            </div>
            <button type="submit" className="h-[34px] px-3 bg-sky-600 text-white rounded hover:bg-sky-700 flex items-center justify-center"><Plus size={16} /></button>
          </form>

          {/* DAFTAR PRODUK */}
          <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
            {products.map((p) => (
              <div key={p.barcode} className="flex items-center justify-between p-2 rounded-lg border border-slate-100 bg-white">
                {editingBarcode === p.barcode ? (
                  <div className="flex items-center gap-1 flex-1">
                    <input type="text" value={editName} onChange={(e) => setEditName(e.target.value)} className="w-1/2 px-2 py-1 text-xs border rounded" />
                    <input type="text" value={editCategory} onChange={(e) => setEditCategory(e.target.value)} className="w-1/4 px-2 py-1 text-xs border rounded" />
                    <input type="text" value={editBarcode} onChange={(e) => setEditBarcode(e.target.value)} className="w-1/4 px-2 py-1 text-xs border rounded" />
                    <button onClick={() => handleEditSubmit(p.barcode)} className="p-1 text-green-600 hover:bg-green-50 rounded"><Check size={14} /></button>
                    <button onClick={() => setEditingBarcode(null)} className="p-1 text-red-500 hover:bg-red-50 rounded"><X size={14} /></button>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0 pr-2">
                      <p className="text-sm font-semibold text-slate-800 truncate">{p.name} <span className="text-[10px] bg-slate-100 px-1 rounded ml-1">{p.category || 'Umum'}</span></p>
                      <p className="text-[10px] text-sky-600 font-mono">{p.barcode}</p>
                    </div>
                    <div className="flex shrink-0">
                      <button onClick={() => { setEditingBarcode(p.barcode); setEditName(p.name); setEditBarcode(p.barcode); setEditCategory(p.category || ''); }} className="p-1.5 text-slate-400 hover:text-sky-600"><Edit2 size={14} /></button>
                      <button onClick={() => handleRemove(p)} className="p-1.5 text-red-400 hover:text-red-600"><Trash2 size={14} /></button>
                    </div>
                  </>
                )}
              </div>
            ))}
            {products.length === 0 && <p className="text-center text-xs text-slate-400 py-4">Belum ada produk. Silakan impor file JSON.</p>}
          </div>
        </div>
      )}
    </div>
  );
}