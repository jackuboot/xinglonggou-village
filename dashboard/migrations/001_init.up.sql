-- 001_init.up.sql
-- 兴隆沟村生产工作台：最小业务数据模型
-- 目标库：PostgreSQL 14+
-- 执行：psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f 001_init.up.sql
-- 说明：幂等（IF NOT EXISTS / ON CONFLICT），可在空库或已有 user_roles 的库上执行。

BEGIN;

-- ---------------------------------------------------------------------------
-- 村庄与身份
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.villages (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 100,
  created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.villages ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 100;

INSERT INTO public.villages (id, name, sort_order) VALUES
  ('village-xinglonggou', '兴隆沟村', 10),
  ('village-other', '邻村', 20),
  ('village-city', '城市', 30),
  ('village-county', '县审计', 40)
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order;

-- 角色表由 roles-admin 云函数维护；这里补村属列，供跨村校验使用。
CREATE TABLE IF NOT EXISTS public.user_roles (
  uid         text PRIMARY KEY,
  roles       jsonb NOT NULL DEFAULT '[]'::jsonb,
  name        text NOT NULL DEFAULT '',
  village_id  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_roles ADD COLUMN IF NOT EXISTS village_id text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_roles_village_id_fkey'
  ) THEN
    ALTER TABLE public.user_roles
      ADD CONSTRAINT user_roles_village_id_fkey
      FOREIGN KEY (village_id) REFERENCES public.villages(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- ID 序列：沿用本地 G-/B-/O-/A- + 全局递增序号
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.id_sequences (
  name   text PRIMARY KEY,
  value  bigint NOT NULL CHECK (value >= 0)
);

INSERT INTO public.id_sequences (name, value) VALUES ('workbench', 1002)
ON CONFLICT (name) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 货物/服务（农户提交）
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.goods (
  id            text PRIMARY KEY,
  type          text NOT NULL CHECK (type IN ('produce', 'service')),
  village_id    text NOT NULL REFERENCES public.villages(id) ON DELETE RESTRICT,
  farmer_uid    text NOT NULL,
  farmer_name   text NOT NULL DEFAULT '',
  name          text NOT NULL CHECK (btrim(name) <> ''),
  quantity_kg   numeric(12, 2) NOT NULL DEFAULT 1 CHECK (quantity_kg > 0),
  harvest_date  date,
  status        text NOT NULL DEFAULT 'submitted'
                CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'listed', 'withdrawn')),
  reason        text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS goods_village_status_idx
  ON public.goods (village_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS goods_farmer_idx
  ON public.goods (farmer_uid, created_at DESC);

-- ---------------------------------------------------------------------------
-- 批次/库存（入库员上架；当前约束：一条货物一个批次）
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.batches (
  id            text PRIMARY KEY,
  goods_id      text NOT NULL UNIQUE REFERENCES public.goods(id) ON DELETE RESTRICT,
  village_id    text NOT NULL REFERENCES public.villages(id) ON DELETE RESTRICT,
  product_name  text NOT NULL,
  farmer_name   text NOT NULL DEFAULT '',
  price_per_kg  numeric(12, 2) NOT NULL CHECK (price_per_kg > 0),
  stock_kg      numeric(12, 2) NOT NULL CHECK (stock_kg >= 0),
  status        text NOT NULL DEFAULT 'available'
                CHECK (status IN ('available', 'sold_out', 'off_shelf')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS batches_village_status_idx
  ON public.batches (village_id, status, created_at DESC);

-- ---------------------------------------------------------------------------
-- 订单（消费者下单）
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.orders (
  id             text PRIMARY KEY,
  batch_id       text NOT NULL REFERENCES public.batches(id) ON DELETE RESTRICT,
  village_id     text NOT NULL REFERENCES public.villages(id) ON DELETE RESTRICT,
  product_name   text NOT NULL,
  farmer_name    text NOT NULL DEFAULT '',
  consumer_uid   text NOT NULL,
  consumer_name  text NOT NULL DEFAULT '',
  quantity_kg    numeric(12, 2) NOT NULL CHECK (quantity_kg > 0),
  amount         numeric(12, 2) NOT NULL CHECK (amount >= 0),
  status         text NOT NULL DEFAULT 'placed'
                 CHECK (status IN ('placed', 'paid', 'fulfilled', 'cancelled')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS orders_consumer_idx
  ON public.orders (consumer_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_batch_idx
  ON public.orders (batch_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 审计（追加写）
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.audit_events (
  id           text PRIMARY KEY,
  type         text NOT NULL,
  actor        text NOT NULL,
  actor_uid    text NOT NULL DEFAULT '',
  actor_role   text NOT NULL DEFAULT '',
  village_id   text REFERENCES public.villages(id) ON DELETE SET NULL,
  target_type  text NOT NULL DEFAULT '',
  target_id    text NOT NULL DEFAULT '',
  detail       text NOT NULL DEFAULT '',
  request_id   text NOT NULL DEFAULT '',
  metadata     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_created_idx
  ON public.audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_target_idx
  ON public.audit_events (target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_village_idx
  ON public.audit_events (village_id, created_at DESC);

COMMENT ON TABLE public.audit_events IS
  '追加写审计；应用侧禁止 UPDATE/DELETE，导出需审批';

-- ---------------------------------------------------------------------------
-- 幂等（写动作结果缓存）
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.idempotency_keys (
  action       text NOT NULL,
  actor_uid    text NOT NULL,
  key          text NOT NULL,
  result       jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz,
  PRIMARY KEY (action, actor_uid, key)
);

CREATE INDEX IF NOT EXISTS idempotency_keys_expires_idx
  ON public.idempotency_keys (expires_at)
  WHERE expires_at IS NOT NULL;

COMMENT ON TABLE public.idempotency_keys IS
  '写动作幂等结果；同一 action+actor_uid+key 只执行一次';

-- ---------------------------------------------------------------------------
-- 窗口 manifest（受理条件与材料清单，按版本保留）
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.window_manifests (
  id          text NOT NULL,
  version     integer NOT NULL CHECK (version > 0),
  title       text NOT NULL,
  body        jsonb NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, version)
);

CREATE INDEX IF NOT EXISTS window_manifests_active_idx
  ON public.window_manifests (id, is_active);

-- 同一窗口只能有一个启用版本
CREATE UNIQUE INDEX IF NOT EXISTS window_manifests_one_active_idx
  ON public.window_manifests (id)
  WHERE is_active;

-- ---------------------------------------------------------------------------
-- 证据引用、证据包评分与签名
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.evidence_refs (
  id           text PRIMARY KEY,
  goods_id     text NOT NULL REFERENCES public.goods(id) ON DELETE CASCADE,
  claim        text NOT NULL,
  kind         text NOT NULL
               CHECK (kind IN ('photo', 'certificate', 'sensor', 'invoice', 'other')),
  uri          text NOT NULL DEFAULT '',
  sha256       text NOT NULL DEFAULT '',
  issuer       text NOT NULL DEFAULT '',
  issued_at    timestamptz,
  valid_until  timestamptz,
  status       text NOT NULL DEFAULT 'valid'
               CHECK (status IN ('valid', 'expired', 'revoked')),
  metadata     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS evidence_refs_goods_idx
  ON public.evidence_refs (goods_id, status);

CREATE TABLE IF NOT EXISTS public.evidence_bundles (
  id                text PRIMARY KEY,
  goods_id          text NOT NULL REFERENCES public.goods(id) ON DELETE CASCADE,
  station_id        text NOT NULL,
  manifest_id       text,
  manifest_version  integer,
  score             numeric(5, 2) NOT NULL CHECK (score >= 0 AND score <= 100),
  verdict           text NOT NULL CHECK (verdict IN ('pass', 'review', 'reject')),
  breakdown         jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload           jsonb NOT NULL DEFAULT '{}'::jsonb,
  signature_alg     text NOT NULL DEFAULT '',
  key_id            text NOT NULL DEFAULT '',
  signature         text NOT NULL DEFAULT '',
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS evidence_bundles_goods_idx
  ON public.evidence_bundles (goods_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 窗口受理尝试（一次性告知与拒收码）
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.station_attempts (
  id            text PRIMARY KEY,
  station_id    text NOT NULL,
  goods_id      text NOT NULL REFERENCES public.goods(id) ON DELETE CASCADE,
  actor_uid     text NOT NULL DEFAULT '',
  status        text NOT NULL CHECK (status IN ('accepted', 'rejected')),
  reject_code   text NOT NULL DEFAULT '',
  missing       jsonb NOT NULL DEFAULT '[]'::jsonb,
  next_actions  jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS station_attempts_goods_idx
  ON public.station_attempts (goods_id, created_at DESC);
CREATE INDEX IF NOT EXISTS station_attempts_station_idx
  ON public.station_attempts (station_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 预警
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.alerts (
  id               text PRIMARY KEY,
  type             text NOT NULL,
  severity         text NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  village_id       text REFERENCES public.villages(id) ON DELETE SET NULL,
  target_type      text NOT NULL DEFAULT '',
  target_id        text NOT NULL DEFAULT '',
  status           text NOT NULL DEFAULT 'open'
                   CHECK (status IN ('open', 'acknowledged', 'resolved')),
  detail           text NOT NULL DEFAULT '',
  rule_id          text NOT NULL DEFAULT '',
  rule_version     integer,
  metadata         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  acknowledged_at  timestamptz,
  resolved_at      timestamptz
);

CREATE INDEX IF NOT EXISTS alerts_status_idx
  ON public.alerts (status, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS alerts_village_idx
  ON public.alerts (village_id, status);

-- ---------------------------------------------------------------------------
-- 领域事件 outbox（云函数在业务事务内写入，消费者异步处理）
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.outbox_events (
  id            bigserial PRIMARY KEY,
  topic         text NOT NULL,
  payload       jsonb NOT NULL,
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'processing', 'done', 'failed')),
  attempts      integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at  timestamptz NOT NULL DEFAULT now(),
  last_error    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz
);

CREATE INDEX IF NOT EXISTS outbox_events_ready_idx
  ON public.outbox_events (available_at)
  WHERE status = 'pending';

COMMENT ON TABLE public.outbox_events IS
  '事务内写出的领域事件；消费者按 available_at 拉取，可重试';

-- ---------------------------------------------------------------------------
-- updated_at 自动维护
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS goods_touch_updated_at ON public.goods;
CREATE TRIGGER goods_touch_updated_at
  BEFORE UPDATE ON public.goods
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS batches_touch_updated_at ON public.batches;
CREATE TRIGGER batches_touch_updated_at
  BEFORE UPDATE ON public.batches
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS orders_touch_updated_at ON public.orders;
CREATE TRIGGER orders_touch_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS alerts_touch_updated_at ON public.alerts;
CREATE TRIGGER alerts_touch_updated_at
  BEFORE UPDATE ON public.alerts
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS window_manifests_touch_updated_at ON public.window_manifests;
CREATE TRIGGER window_manifests_touch_updated_at
  BEFORE UPDATE ON public.window_manifests
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

COMMIT;
