-- ===== offers =====
CREATE TABLE public.offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE,
  device_id text,
  merchant_name text NOT NULL,
  merchant_category text,
  merchant_distance_m integer,
  city text,
  locality text,
  weather_temp_c integer,
  weather_condition text,
  txn_density numeric,
  signals jsonb NOT NULL DEFAULT '[]'::jsonb,
  offer jsonb NOT NULL,
  source text,
  status text NOT NULL DEFAULT 'shown' CHECK (status IN ('shown','accepted','dismissed','redeemed','expired')),
  generated_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  redeemed_at timestamptz,
  expires_at timestamptz
);

CREATE INDEX idx_offers_token ON public.offers(token);
CREATE INDEX idx_offers_merchant_name ON public.offers(merchant_name);
CREATE INDEX idx_offers_generated_at ON public.offers(generated_at DESC);
CREATE INDEX idx_offers_status ON public.offers(status);

ALTER TABLE public.offers ENABLE ROW LEVEL SECURITY;

-- Demo project: no auth, all policies open. Tighten before any real launch.
CREATE POLICY "offers_anon_select" ON public.offers FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "offers_anon_insert" ON public.offers FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "offers_anon_update" ON public.offers FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);

-- ===== offer_events =====
CREATE TABLE public.offer_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id uuid REFERENCES public.offers(id) ON DELETE CASCADE,
  event text NOT NULL CHECK (event IN ('shown','accepted','dismissed','redeemed','expired')),
  merchant_name text,
  city text,
  meta jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_offer_events_event ON public.offer_events(event);
CREATE INDEX idx_offer_events_occurred_at ON public.offer_events(occurred_at DESC);
CREATE INDEX idx_offer_events_merchant_name ON public.offer_events(merchant_name);

ALTER TABLE public.offer_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "offer_events_anon_select" ON public.offer_events FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "offer_events_anon_insert" ON public.offer_events FOR INSERT TO anon, authenticated WITH CHECK (true);