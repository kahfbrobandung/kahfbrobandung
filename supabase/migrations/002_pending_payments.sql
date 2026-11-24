-- Pembayaran sebelum pendaftaran: kalau pembeli Lynk.id membayar sebelum punya akun,
-- pembayaran disimpan dengan status 'pending' dan otomatis diterapkan begitu
-- email tersebut terdaftar DAN terverifikasi.
ALTER TABLE public.payment_logs ADD COLUMN IF NOT EXISTS period_days integer NOT NULL DEFAULT 30;

CREATE OR REPLACE FUNCTION public.apply_pending_payments()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p record;
  sub record;
  base timestamptz;
BEGIN
  IF NEW.email IS NULL OR NEW.email_confirmed_at IS NULL THEN
    RETURN NEW;
  END IF;

  FOR p IN
    SELECT id, period_days FROM public.payment_logs
    WHERE status = 'pending' AND lower(user_email) = lower(NEW.email)
    ORDER BY created_at
    FOR UPDATE
  LOOP
    SELECT id, plan_name, current_period_ends_at INTO sub
    FROM public.subscriptions WHERE user_id = NEW.id
    ORDER BY updated_at DESC LIMIT 1;

    IF FOUND THEN
      IF lower(coalesce(sub.plan_name, '')) <> 'owner' THEN
        base := now();
        IF sub.current_period_ends_at IS NOT NULL AND sub.current_period_ends_at > now() THEN
          base := sub.current_period_ends_at;
        END IF;
        UPDATE public.subscriptions
        SET status = 'active', plan_name = 'Basic',
            current_period_ends_at = base + make_interval(days => p.period_days),
            updated_at = now()
        WHERE id = sub.id;
      END IF;
    ELSE
      INSERT INTO public.subscriptions (user_id, plan_name, status, current_period_ends_at)
      VALUES (NEW.id, 'Basic', 'active', now() + make_interval(days => p.period_days));
    END IF;

    UPDATE public.payment_logs SET status = 'success' WHERE id = p.id;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.apply_pending_payments() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_apply_pending_payments ON auth.users;
CREATE TRIGGER on_auth_user_apply_pending_payments
  AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.apply_pending_payments();
