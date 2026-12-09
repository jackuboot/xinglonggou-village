/**
 * 工作台数据入口：本地演示（?local=1）走 /api/local；生产走 CloudBase PG。
 * 写动作统一调用事务型 RPC workbench_action；RLS 控制读范围。
 */
import { rdb } from './cloudbase'

const LOCAL_MODE =
  import.meta.env.DEV &&
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('local') === '1'

function localUid() {
  if (!import.meta.env.DEV || typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('uid') || 'dev-local'
}

async function localRequest(path, options = {}) {
  const uid = localUid()
  const response = await fetch(`/api/local${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(uid ? { 'x-local-uid': uid } : {}),
    },
    ...options,
  })
  const payload = await response.json()
  if (!response.ok || payload.ok === false) {
    throw new Error((payload.error && payload.error.message) || `HTTP ${response.status}`)
  }
  return payload.data
}

function num(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function mapGoods(row) {
  return {
    id: row.id,
    type: row.type,
    villageId: row.village_id,
    farmerUid: row.farmer_uid,
    farmerName: row.farmer_name,
    name: row.name,
    quantityKg: num(row.quantity_kg),
    harvestDate: row.harvest_date,
    status: row.status,
    reason: row.reason || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapBatch(row) {
  return {
    id: row.id,
    goodsId: row.goods_id,
    villageId: row.village_id,
    productName: row.product_name,
    farmerName: row.farmer_name,
    pricePerKg: num(row.price_per_kg),
    stockKg: num(row.stock_kg),
    status: row.status,
    createdAt: row.created_at,
  }
}

function mapOrder(row) {
  return {
    id: row.id,
    batchId: row.batch_id,
    villageId: row.village_id,
    productName: row.product_name,
    farmerName: row.farmer_name,
    consumerUid: row.consumer_uid,
    consumerName: row.consumer_name,
    quantityKg: num(row.quantity_kg),
    amount: num(row.amount),
    status: row.status,
    createdAt: row.created_at,
  }
}

function mapAudit(row) {
  return {
    id: row.id,
    type: row.type,
    actor: row.actor,
    targetId: row.target_id,
    detail: row.detail,
    createdAt: row.created_at,
  }
}

async function readCloudState() {
  const [goodsRes, batchesRes, ordersRes, auditRes, villagesRes] = await Promise.all([
    rdb.from('goods').select('*').order('created_at', { ascending: false }),
    rdb.from('batches').select('*').order('created_at', { ascending: false }),
    rdb.from('orders').select('*').order('created_at', { ascending: false }).limit(200),
    rdb.from('audit_events').select('*').order('created_at', { ascending: false }).limit(200),
    rdb.from('villages').select('*').order('sort_order', { ascending: true }),
  ])
  if (goodsRes.error) throw goodsRes.error
  if (batchesRes.error) throw batchesRes.error
  if (ordersRes.error) throw ordersRes.error
  if (villagesRes.error) throw villagesRes.error

  const villages = {}
  for (const row of villagesRes.data || []) villages[row.id] = row.name

  return {
    goods: (goodsRes.data || []).map(mapGoods),
    batches: (batchesRes.data || []).map(mapBatch),
    orders: (ordersRes.data || []).map(mapOrder),
    audit: auditRes.error ? [] : (auditRes.data || []).map(mapAudit),
    villages,
  }
}

export async function getLocalState() {
  if (LOCAL_MODE) return localRequest('/state')
  return readCloudState()
}

export async function localAction(action, payload = {}) {
  if (LOCAL_MODE) {
    return localRequest('/action', {
      method: 'POST',
      body: JSON.stringify({ action, payload }),
    })
  }
  const result = await rdb.rpc('workbench_action', { p_action: action, p_payload: payload })
  if (result.error) throw new Error(result.error.message || '操作失败')
  const body = result.data
  if (body && body.ok === false) throw new Error(body.message || '操作失败')
  return body ? body.data : null
}

export async function resetLocalState() {
  if (LOCAL_MODE) {
    await localAction('reset')
    return getLocalState()
  }
  throw new Error('云端环境不支持重置演示数据')
}
