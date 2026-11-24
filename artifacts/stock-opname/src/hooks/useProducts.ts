import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/supabase';
import { fetchAllRows } from '@/lib/supabase-helpers';

export interface Product {
  barcode: string;
  name: string;
  category: string;
}

const BATCH_SIZE = 100;

async function requireUserId(): Promise<string> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const userId = session?.user?.id;
  if (!userId) throw new Error('Sesi tidak ditemukan. Silakan login ulang.');
  return userId;
}

async function loadProducts(userId: string): Promise<Product[]> {
  return fetchAllRows<Product>((from, to) =>
    supabase
      .from('products')
      .select('name, barcode, category')
      .eq('user_id', userId)
      .order('name')
      .order('barcode')
      .range(from, to),
  );
}

async function insertInBatches(rows: Array<Product & { user_id: string }>) {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const { error } = await supabase.from('products').insert(rows.slice(i, i + BATCH_SIZE));
    if (error) throw error;
  }
}

export function useProducts() {
  const [products, setProducts] = useState<Product[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const fetchProducts = useCallback(async () => {
    setIsLoading(true);
    try {
      const userId = await requireUserId();
      setProducts(await loadProducts(userId));
    } catch (error) {
      console.error('Gagal mengambil produk:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  // Setiap operasi di bawah: tampilan diperbarui lebih dulu agar terasa cepat,
  // tetapi jika database menolak, tampilan dikembalikan dan error dilempar
  // supaya pemanggil bisa memberi tahu pengguna (tidak gagal diam-diam).

  const addProduct = async (product: Product) => {
    const userId = await requireUserId();
    setProducts((prev) => [...prev.filter((p) => p.barcode !== product.barcode), product]);
    const { error } = await supabase.from('products').insert({
      name: product.name,
      barcode: product.barcode,
      category: product.category || 'Umum',
      user_id: userId,
    });
    if (error) {
      await fetchProducts();
      throw error;
    }
  };

  const removeProduct = async (barcode: string) => {
    const userId = await requireUserId();
    setProducts((prev) => prev.filter((p) => p.barcode !== barcode));
    const { error } = await supabase
      .from('products')
      .delete()
      .eq('barcode', barcode)
      .eq('user_id', userId);
    if (error) {
      await fetchProducts();
      throw error;
    }
  };

  const updateProduct = async (oldBarcode: string, updatedProduct: Product) => {
    const userId = await requireUserId();
    setProducts((prev) => prev.map((p) => (p.barcode === oldBarcode ? updatedProduct : p)));
    const { error } = await supabase
      .from('products')
      .update({
        name: updatedProduct.name,
        barcode: updatedProduct.barcode,
        category: updatedProduct.category || 'Umum',
      })
      .eq('barcode', oldBarcode)
      .eq('user_id', userId);
    if (error) {
      await fetchProducts();
      throw error;
    }
  };

  // Impor massal: mengganti seluruh daftar produk.
  // Jika proses gagal di tengah jalan, daftar lama dipulihkan otomatis
  // sehingga pengguna tidak kehilangan data.
  const replaceProducts = async (newProducts: Product[]) => {
    const userId = await requireUserId();

    // Cadangan daftar lama (dibaca langsung dari database).
    const backup = await loadProducts(userId);

    try {
      // 1. Hapus semua produk lama
      const { error: delError } = await supabase.from('products').delete().eq('user_id', userId);
      if (delError) throw delError;

      // 2. Buang barcode ganda (mencegah error Unique Constraint)
      const uniqueProducts = Array.from(new Map(newProducts.map((p) => [p.barcode, p])).values());

      // 3. Simpan per batch
      await insertInBatches(
        uniqueProducts.map((p) => ({
          name: p.name,
          barcode: p.barcode,
          category: p.category || 'Umum',
          user_id: userId,
        })),
      );

      // 4. Muat ulang dari database agar tampilan sesuai kondisi sebenarnya
      await fetchProducts();
    } catch (error) {
      console.error('Gagal import produk, memulihkan daftar lama:', error);
      try {
        await supabase.from('products').delete().eq('user_id', userId);
        await insertInBatches(
          backup.map((p) => ({
            name: p.name,
            barcode: p.barcode,
            category: p.category || 'Umum',
            user_id: userId,
          })),
        );
      } catch (restoreError) {
        console.error('Pemulihan daftar produk lama juga gagal:', restoreError);
      }
      await fetchProducts();
      throw error;
    }
  };

  return { products, addProduct, removeProduct, updateProduct, replaceProducts, isLoading };
}
