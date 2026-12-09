-- 20261209090000_workbench_rpc.sql
-- 业务闭环：写动作统一走事务型 RPC；前端只读 + rpc，RLS 控制数据范围。
CREATE OR REPLACE FUNCTION public.current_village() RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT village_id FROM public.user_roles WHERE uid = auth.uid() LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.has_role(role_name text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE uid = auth.uid() AND roles ? role_name)
$$;

CREATE OR REPLACE FUNCTION public.next_id(prefix text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v bigint;
BEGIN
  UPDATE public.id_sequences SET value = value + 1 WHERE name = 'workbench' RETURNING value INTO v;
  IF v IS NULL THEN
    INSERT INTO public.id_sequences (name, value) VALUES ('workbench', 1002) RETURNING value INTO v;
  END IF;
  RETURN prefix || '-' || v;
END;
$$;

CREATE OR REPLACE FUNCTION public.workbench_action(p_action text, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_variable
DECLARE
  uid text := auth.uid();
  village text;
  actor_name text;
  idem_key text := COALESCE(p_payload->>'idempotencyKey', '');
  cached jsonb;
  rec jsonb;
  g public.goods%ROWTYPE;
  b public.batches%ROWTYPE;
  qty numeric;
  price numeric;
  stock numeric;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION '请先登录'; END IF;
  SELECT u.village_id, COALESCE(NULLIF(u.name, ''), '用户') INTO village, actor_name
  FROM public.user_roles u WHERE u.uid = uid;

  IF idem_key <> '' THEN
    SELECT result INTO cached FROM public.idempotency_keys
    WHERE action = p_action AND actor_uid = uid AND key = idem_key;
    IF FOUND THEN RETURN cached; END IF;
  END IF;

  IF p_action = 'farmer.submit' THEN
    IF NOT public.has_role('farmer') THEN RAISE EXCEPTION '当前账号没有农户权限'; END IF;
    IF village IS NULL THEN RAISE EXCEPTION '当前账号未设置所属村庄'; END IF;
    IF btrim(COALESCE(p_payload->>'name', '')) = '' THEN RAISE EXCEPTION '请填写名称'; END IF;
    INSERT INTO public.goods (id, type, village_id, farmer_uid, farmer_name, name, quantity_kg, harvest_date, status, reason)
    VALUES (public.next_id('G'), COALESCE(p_payload->>'type', 'produce'), village, uid, actor_name,
            btrim(p_payload->>'name'), COALESCE((p_payload->>'quantityKg')::numeric, 1),
            COALESCE((p_payload->>'harvestDate')::date, current_date), 'submitted', '')
    RETURNING to_jsonb(goods.*) INTO rec;
    INSERT INTO public.audit_events (id, type, actor, actor_uid, actor_role, village_id, target_type, target_id, detail)
    VALUES (public.next_id('A'), 'goods.submitted', actor_name, uid, 'farmer', village, 'goods', rec->>'id',
            (rec->>'name') || ' ' || (rec->>'quantity_kg') || 'kg 提交审核');
  ELSIF p_action = 'farmer.resubmit' THEN
    IF NOT public.has_role('farmer') THEN RAISE EXCEPTION '当前账号没有农户权限'; END IF;
    SELECT * INTO g FROM public.goods WHERE id = p_payload->>'id' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION '货物不存在'; END IF;
    IF g.farmer_uid <> uid THEN RAISE EXCEPTION '只能重提自己的货物'; END IF;
    UPDATE public.goods SET status = 'submitted', reason = '', updated_at = now() WHERE id = g.id
    RETURNING to_jsonb(goods.*) INTO rec;
    INSERT INTO public.audit_events (id, type, actor, actor_uid, actor_role, village_id, target_type, target_id, detail)
    VALUES (public.next_id('A'), 'goods.resubmitted', actor_name, uid, 'farmer', g.village_id, 'goods', g.id, g.name || ' 重新提交');
  ELSIF p_action = 'keeper.review' THEN
    IF NOT public.has_role('keeper') THEN RAISE EXCEPTION '当前账号没有入库员权限'; END IF;
    IF village IS NULL THEN RAISE EXCEPTION '当前账号未设置所属村庄'; END IF;
    SELECT * INTO g FROM public.goods WHERE id = p_payload->>'id' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION '货物不存在'; END IF;
    IF g.village_id <> village THEN RAISE EXCEPTION '不能操作其他村的数据'; END IF;
    IF g.status <> 'submitted' THEN RAISE EXCEPTION '当前状态不可审核'; END IF;
    IF p_payload->>'decision' = 'approve' THEN
      UPDATE public.goods SET status = 'approved', reason = '', updated_at = now() WHERE id = g.id
      RETURNING to_jsonb(goods.*) INTO rec;
      INSERT INTO public.audit_events (id, type, actor, actor_uid, actor_role, village_id, target_type, target_id, detail)
      VALUES (public.next_id('A'), 'goods.approved', actor_name, uid, 'keeper', g.village_id, 'goods', g.id, g.name || ' 审核通过');
    ELSE
      UPDATE public.goods SET status = 'rejected', reason = COALESCE(p_payload->>'reason', '资料不齐'), updated_at = now() WHERE id = g.id
      RETURNING to_jsonb(goods.*) INTO rec;
      INSERT INTO public.audit_events (id, type, actor, actor_uid, actor_role, village_id, target_type, target_id, detail)
      VALUES (public.next_id('A'), 'goods.rejected', actor_name, uid, 'keeper', g.village_id, 'goods', g.id,
              g.name || ' 驳回：' || COALESCE(p_payload->>'reason', '资料不齐'));
    END IF;
  ELSIF p_action = 'keeper.batch' THEN
    IF NOT public.has_role('keeper') THEN RAISE EXCEPTION '当前账号没有入库员权限'; END IF;
    IF village IS NULL THEN RAISE EXCEPTION '当前账号未设置所属村庄'; END IF;
    SELECT * INTO g FROM public.goods WHERE id = p_payload->>'id' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION '货物不存在'; END IF;
    IF g.village_id <> village THEN RAISE EXCEPTION '不能操作其他村的数据'; END IF;
    IF g.status <> 'approved' THEN RAISE EXCEPTION '货物尚未审核通过'; END IF;
    IF EXISTS (SELECT 1 FROM public.batches WHERE goods_id = g.id) THEN RAISE EXCEPTION '该货物已有批次'; END IF;
    price := COALESCE((p_payload->>'pricePerKg')::numeric, 0);
    stock := COALESCE((p_payload->>'stockKg')::numeric, g.quantity_kg);
    IF price <= 0 THEN RAISE EXCEPTION '请填写售价'; END IF;
    IF stock <= 0 THEN RAISE EXCEPTION '库存必须大于 0'; END IF;
    INSERT INTO public.batches (id, goods_id, village_id, product_name, farmer_name, price_per_kg, stock_kg, status)
    VALUES (public.next_id('B'), g.id, g.village_id, g.name, g.farmer_name, price, stock, 'available')
    RETURNING to_jsonb(batches.*) INTO rec;
    UPDATE public.goods SET status = 'listed', updated_at = now() WHERE id = g.id;
    INSERT INTO public.audit_events (id, type, actor, actor_uid, actor_role, village_id, target_type, target_id, detail)
    VALUES (public.next_id('A'), 'batch.created', actor_name, uid, 'keeper', g.village_id, 'batch', rec->>'id',
            g.name || ' 上架，库存 ' || stock || 'kg，¥' || price || '/kg');
  ELSIF p_action = 'consumer.order' THEN
    SELECT * INTO b FROM public.batches WHERE id = p_payload->>'batchId' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION '批次不存在'; END IF;
    IF b.status <> 'available' THEN RAISE EXCEPTION '批次不可售'; END IF;
    qty := COALESCE((p_payload->>'quantityKg')::numeric, 1);
    IF qty <= 0 THEN RAISE EXCEPTION '数量必须大于 0'; END IF;
    IF qty > b.stock_kg THEN RAISE EXCEPTION '库存不足'; END IF;
    UPDATE public.batches
    SET stock_kg = stock_kg - qty,
        status = CASE WHEN stock_kg - qty <= 0 THEN 'sold_out' ELSE 'available' END,
        updated_at = now()
    WHERE id = b.id;
    INSERT INTO public.orders (id, batch_id, village_id, product_name, farmer_name, consumer_uid, consumer_name, quantity_kg, amount, status)
    VALUES (public.next_id('O'), b.id, b.village_id, b.product_name, b.farmer_name, uid, actor_name, qty,
            ROUND(qty * b.price_per_kg, 2), 'placed')
    RETURNING to_jsonb(orders.*) INTO rec;
    INSERT INTO public.audit_events (id, type, actor, actor_uid, actor_role, village_id, target_type, target_id, detail)
    VALUES (public.next_id('A'), 'order.created', actor_name, uid, 'consumer', b.village_id, 'order', rec->>'id',
            b.product_name || ' ' || qty || 'kg，¥' || (rec->>'amount'));
  ELSE
    RAISE EXCEPTION '未知动作：%', p_action;
  END IF;

  rec := jsonb_build_object('ok', true, 'data', rec);
  IF idem_key <> '' THEN
    INSERT INTO public.idempotency_keys (action, actor_uid, key, result)
    VALUES (p_action, uid, idem_key, rec) ON CONFLICT DO NOTHING;
  END IF;
  RETURN rec;
END;
$$;

GRANT EXECUTE ON FUNCTION public.current_village() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_role(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.next_id(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.workbench_action(text, jsonb) TO authenticated;
GRANT SELECT ON public.goods, public.batches, public.orders, public.audit_events TO authenticated;

ALTER TABLE public.goods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS goods_select_policy ON public.goods;
CREATE POLICY goods_select_policy ON public.goods FOR SELECT TO authenticated
USING (
  farmer_uid = auth.uid()
  OR public.is_admin()
  OR public.has_role('auditor')
  OR (public.has_role('keeper') AND village_id = public.current_village())
);

DROP POLICY IF EXISTS batches_select_policy ON public.batches;
CREATE POLICY batches_select_policy ON public.batches FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS orders_select_policy ON public.orders;
CREATE POLICY orders_select_policy ON public.orders FOR SELECT TO authenticated
USING (
  consumer_uid = auth.uid()
  OR public.is_admin()
  OR public.has_role('auditor')
  OR (public.has_role('keeper') AND village_id = public.current_village())
);

DROP POLICY IF EXISTS audit_select_policy ON public.audit_events;
CREATE POLICY audit_select_policy ON public.audit_events FOR SELECT TO authenticated
USING (public.is_admin() OR public.has_role('auditor'));
