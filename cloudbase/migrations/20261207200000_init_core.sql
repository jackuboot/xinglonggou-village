-- init_core: core workbench schema for the new CloudBase PG environment
CREATE TABLE IF NOT EXISTS public.villages (
  id text PRIMARY KEY,
  name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.villages ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 100;
INSERT INTO public.villages (id, name, sort_order) VALUES
  ('village-xinglonggou','兴隆沟村',10),
  ('village-other','邻村',20),
  ('village-city','城市',30),
  ('village-county','县审计',40)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order;

CREATE TABLE IF NOT EXISTS public.user_roles (
  uid text PRIMARY KEY,
  roles jsonb NOT NULL DEFAULT '[]'::jsonb,
  name text NOT NULL DEFAULT '',
  village_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_roles ADD COLUMN IF NOT EXISTS village_id text;

CREATE TABLE IF NOT EXISTS public.goods (
  id text PRIMARY KEY,
  type text NOT NULL CHECK (type IN ('produce','service')),
  village_id text NOT NULL,
  farmer_uid text NOT NULL,
  farmer_name text NOT NULL DEFAULT '',
  name text NOT NULL CHECK (btrim(name) <> ''),
  quantity_kg numeric(12,2) NOT NULL DEFAULT 1 CHECK (quantity_kg > 0),
  harvest_date date,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('draft','submitted','approved','rejected','listed','withdrawn')),
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS goods_village_status_idx ON public.goods (village_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS goods_farmer_idx ON public.goods (farmer_uid, created_at DESC);

CREATE TABLE IF NOT EXISTS public.batches (
  id text PRIMARY KEY,
  goods_id text NOT NULL UNIQUE,
  village_id text NOT NULL,
  product_name text NOT NULL,
  farmer_name text NOT NULL DEFAULT '',
  price_per_kg numeric(12,2) NOT NULL CHECK (price_per_kg > 0),
  stock_kg numeric(12,2) NOT NULL CHECK (stock_kg >= 0),
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','sold_out','off_shelf')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS batches_village_status_idx ON public.batches (village_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.orders (
  id text PRIMARY KEY,
  batch_id text NOT NULL,
  village_id text NOT NULL,
  product_name text NOT NULL,
  farmer_name text NOT NULL DEFAULT '',
  consumer_uid text NOT NULL,
  consumer_name text NOT NULL DEFAULT '',
  quantity_kg numeric(12,2) NOT NULL CHECK (quantity_kg > 0),
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'placed' CHECK (status IN ('placed','paid','fulfilled','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_consumer_idx ON public.orders (consumer_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_batch_idx ON public.orders (batch_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.audit_events (
  id text PRIMARY KEY,
  type text NOT NULL,
  actor text NOT NULL,
  actor_uid text NOT NULL DEFAULT '',
  actor_role text NOT NULL DEFAULT '',
  village_id text,
  target_type text NOT NULL DEFAULT '',
  target_id text NOT NULL DEFAULT '',
  detail text NOT NULL DEFAULT '',
  request_id text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_created_idx ON public.audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_target_idx ON public.audit_events (target_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.idempotency_keys (
  action text NOT NULL,
  actor_uid text NOT NULL,
  key text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  PRIMARY KEY (action, actor_uid, key)
);

CREATE TABLE IF NOT EXISTS public.id_sequences (
  name text PRIMARY KEY,
  value bigint NOT NULL CHECK (value >= 0)
);
INSERT INTO public.id_sequences (name, value) VALUES ('workbench', 1002)
ON CONFLICT (name) DO NOTHING;

CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS goods_touch_updated_at ON public.goods;
CREATE TRIGGER goods_touch_updated_at BEFORE UPDATE ON public.goods
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
DROP TRIGGER IF EXISTS batches_touch_updated_at ON public.batches;
CREATE TRIGGER batches_touch_updated_at BEFORE UPDATE ON public.batches
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
DROP TRIGGER IF EXISTS orders_touch_updated_at ON public.orders;
CREATE TRIGGER orders_touch_updated_at BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
