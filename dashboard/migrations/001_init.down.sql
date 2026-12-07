-- 001_init.down.sql
-- 回滚 001_init：仅用于空库/测试库；生产回滚前先备份并确认无人依赖。
-- 执行：psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f 001_init.down.sql

BEGIN;

-- 先删依赖表，再删被引用表
DROP TABLE IF EXISTS public.station_attempts;
DROP TABLE IF EXISTS public.evidence_bundles;
DROP TABLE IF EXISTS public.evidence_refs;
DROP TABLE IF EXISTS public.window_manifests;
DROP TABLE IF EXISTS public.outbox_events;
DROP TABLE IF EXISTS public.alerts;
DROP TABLE IF EXISTS public.idempotency_keys;
DROP TABLE IF EXISTS public.audit_events;
DROP TABLE IF EXISTS public.orders;
DROP TABLE IF EXISTS public.batches;
DROP TABLE IF EXISTS public.goods;
DROP TABLE IF EXISTS public.id_sequences;

-- user_roles 由 roles-admin 维护，只撤掉本次新增的村属列，不删表
ALTER TABLE IF EXISTS public.user_roles DROP COLUMN IF EXISTS village_id;

DROP TABLE IF EXISTS public.villages;

DROP FUNCTION IF EXISTS public.touch_updated_at();

COMMIT;
