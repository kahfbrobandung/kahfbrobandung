-- Cari id akun berdasarkan email dengan satu query cepat.
-- Dipakai webhook Lynk.id supaya tidak perlu menelusuri daftar akun lewat Auth Admin API
-- (lambat dan makin lambat seiring bertambahnya akun). Hanya service_role yang boleh memanggil.
CREATE OR REPLACE FUNCTION public.get_user_id_by_email(p_email text)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
  SELECT id FROM auth.users WHERE lower(email) = lower(p_email) LIMIT 1;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_user_id_by_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_id_by_email(text) TO service_role;
