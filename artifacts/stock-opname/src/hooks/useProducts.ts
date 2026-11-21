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
      // Langsung tembak ke Supabase. RLS akan otomatis menyaring sesuai user yang login.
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

  const replaceProducts = async (newProducts: Product[]) => {
    setProducts(newProducts);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        await supabase.from('products').delete().eq('user_id', session.user.id); 
        if (newProducts.length > 0) {
          await supabase.from('products').insert(
            newProducts.map(p => ({ name: p.name, barcode: p.barcode, category: p.category || 'Umum', user_id: session.user.id }))
          );
        }
      }
    } catch (error) { console.error(error); }
  };

  return { products, addProduct, removeProduct, updateProduct, replaceProducts, isLoading };
}