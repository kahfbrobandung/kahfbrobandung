-- Langganan hanya boleh diubah server (service role / webhook Lynk.id).
DROP POLICY IF EXISTS "Users can insert their own subscription" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can update their own subscription" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can view their own subscription" ON public.subscriptions;

-- stock_entries: policy berbasis nama toko dihapus; policy user_id sudah mencakup semuanya.
DROP POLICY IF EXISTS "User can delete own stock_entries" ON public.stock_entries;
DROP POLICY IF EXISTS "User can insert own stock_entries" ON public.stock_entries;
DROP POLICY IF EXISTS "User can view own stock_entries" ON public.stock_entries;
DROP POLICY IF EXISTS "User can update own stock_entries" ON public.stock_entries;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION public.handle_new_user() SET search_path = public;
