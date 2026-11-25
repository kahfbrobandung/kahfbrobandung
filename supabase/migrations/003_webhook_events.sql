-- Catatan setiap panggilan webhook Lynk.id (untuk audit & mencari penyebab jika aktivasi gagal).
-- Hanya server (service role) yang bisa membaca/menulis.
CREATE TABLE IF NOT EXISTS public.webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  received_at timestamptz NOT NULL DEFAULT now(),
  has_signature boolean NOT NULL DEFAULT false,
  body jsonb,
  status_code integer
);
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.webhook_events FROM anon, authenticated;
CREATE INDEX IF NOT EXISTS webhook_events_received_at_idx ON public.webhook_events (received_at DESC);
