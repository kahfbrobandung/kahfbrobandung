-- Masa percobaan 7 hari untuk akun baru.
-- Dibuat saat akun terdaftar, kecuali langganan sudah ada (mis. pembayaran yang menunggu
-- sudah diterapkan lebih dulu). current_period_ends_at sengaja dibiarkan kosong supaya
-- langganan berbayar dihitung mulai saat membayar, bukan setelah sisa masa percobaan.
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.users (id, email, name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'name', SPLIT_PART(NEW.email, '@', 1)),
    'owner'
  );

  INSERT INTO public.subscriptions (user_id, plan_name, status, trial_ends_at)
  SELECT NEW.id, 'Trial', 'trial', now() + interval '7 days'
  WHERE NOT EXISTS (SELECT 1 FROM public.subscriptions WHERE user_id = NEW.id);

  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- Akun yang sudah ada tetapi belum punya langganan: beri masa percobaan 7 hari dari sekarang.
INSERT INTO public.subscriptions (user_id, plan_name, status, trial_ends_at)
SELECT u.id, 'Trial', 'trial', now() + interval '7 days'
FROM public.users u
WHERE NOT EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.user_id = u.id);
