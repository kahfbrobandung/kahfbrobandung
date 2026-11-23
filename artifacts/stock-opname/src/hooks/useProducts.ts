import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/supabase';

export interface Product {
  barcode: string;
  name: string;
  category: string;
}

export function useProducts() {
  const [products, setProducts] = useState<Product[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const fetchProducts = useCallback(async () => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('products')
        .select('name, barcode, category')
        .order('name');

      if (error) throw error;
      setProducts(data || []);
    } catch (error) {
      console.error('Gagal mengambil produk:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  const addProduct = async (product: Product) => {
    setProducts(prev => [...prev.filter(p => p.barcode !== product.barcode), product]);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        await supabase.from('products').insert({
          name: product.name, barcode: product.barcode, category: product.category || 'Umum', user_id: session.user.id
        });
      }
    } catch (error) { console.error(error); }
  };

  const removeProduct = async (barcode: string) => {
    setProducts(prev => prev.filter(p => p.barcode !== barcode));
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        await supabase.from('products').delete().eq('barcode', barcode).eq('user_id', session.user.id);
      }
    } catch (error) { console.error(error); }
  };

  const updateProduct = async (oldBarcode: string, updatedProduct: Product) => {
    setProducts(prev => prev.map(p => p.barcode === oldBarcode ? updatedProduct : p));
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        await supabase.from('products').update({ name: updatedProduct.name, barcode: updatedProduct.barcode, category: updatedProduct.category || 'Umum' }).eq('barcode', oldBarcode).eq('user_id', session.user.id);
      }
    } catch (error) { console.error(error); }
  };

  // === PERBAIKAN UTAMA: FILTER ANTI-DUPLIKAT & BATCH ===
  const replaceProducts = async (newProducts: Product[]) => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user?.id) throw new Error("Sesi tidak ditemukan. Silakan login ulang.");

      // 1. Hapus semua produk lama
      const { error: delError } = await supabase.from('products').delete().eq('user_id', session.user.id);
      if (delError) throw delError;

      // 2. Filter Anti-Duplikat (Mencegah error Unique Constraint)
      const uniqueProducts = Array.from(
        new Map(newProducts.map(p => [p.barcode, p])).values()
      );

      // 3. Bagi data menjadi batch dan simpan
      const BATCH_SIZE = 100;
      for (let i = 0; i < uniqueProducts.length; i += BATCH_SIZE) {
        const batch = uniqueProducts.slice(i, i + BATCH_SIZE).map(p => ({
          name: p.name,
          barcode: p.barcode,
          category: p.category || 'Umum',
          user_id: session.user.id
        }));

        const { error } = await supabase.from('products').insert(batch);
        if (error) throw error;
      }

      // 4. Tarik data terbaru dari database untuk memperbarui tampilan
      await fetchProducts();
      
    } catch (error: any) {
      console.error('Gagal import produk:', error);
      await fetchProducts(); // Kembalikan tampilan ke kondisi sebenarnya jika gagal
      throw error; 
    }
  };

  return { products, addProduct, removeProduct, updateProduct, replaceProducts, isLoading };
}