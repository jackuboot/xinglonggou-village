import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const DATA_FILE = join(root, 'data.json')

const VILLAGES = {
  'village-xinglonggou': '兴隆沟村',
  'village-other': '邻村',
  'village-city': '城市',
  'village-county': '县审计',
}

/** 本地演示身份：生产环境身份只从 TCB_UUID 读取，这里仅用于 dev E2E。 */
const USERS = {
  'dev-local': { uid: 'dev-local', name: '本地农户', villageId: 'village-xinglonggou', roles: ['farmer', 'keeper', 'consumer', 'auditor', 'admin'] },
  'dev-other': { uid: 'dev-other', name: '邻村农户', villageId: 'village-other', roles: ['farmer', 'keeper'] },
  'dev-farmer': { uid: 'dev-farmer', name: '本地农户（仅农户）', villageId: 'village-xinglonggou', roles: ['farmer'] },
  'dev-keeper': { uid: 'dev-keeper', name: '邻村入库员', villageId: 'village-other', roles: ['keeper'] },
  'dev-consumer': { uid: 'dev-consumer', name: '本地消费者', villageId: 'village-city', roles: ['consumer'] },
  'dev-auditor': { uid: 'dev-auditor', name: '县审计员', villageId: 'village-county', roles: ['auditor'] },
}

class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

function now() {
  return new Date().toISOString()
}

function seed() {
  const createdAt = now()
  return {
    seq: 1000,
    goods: [
      {
        id: 'G-1001',
        type: 'produce',
        villageId: 'village-xinglonggou',
        farmerUid: 'dev-local',
        farmerName: '本地农户',
        name: '大白菜',
        quantityKg: 120,
        harvestDate: new Date().toISOString().slice(0, 10),
        status: 'submitted',
        reason: '',
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: 'G-1002',
        type: 'produce',
        villageId: 'village-other',
        farmerUid: 'dev-other',
        farmerName: '邻村农户',
        name: '土豆',
        quantityKg: 80,
        harvestDate: new Date().toISOString().slice(0, 10),
        status: 'submitted',
        reason: '',
        createdAt,
        updatedAt: createdAt,
      },
    ],
    batches: [],
    orders: [],
    idempotency: {},
    audit: [
      { id: 'A-1001', type: 'goods.submitted', actor: '农户', targetId: 'G-1001', detail: '大白菜 120kg 提交审核', createdAt },
      { id: 'A-1002', type: 'goods.submitted', actor: '邻村农户', targetId: 'G-1002', detail: '土豆 80kg 提交审核', createdAt },
    ],
  }
}

function load() {
  if (!existsSync(DATA_FILE)) {
    const state = seed()
    writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8')
    return state
  }
  try {
    const state = JSON.parse(readFileSync(DATA_FILE, 'utf8'))
    let changed = false
    if (!state.idempotency) {
      state.idempotency = {}
      changed = true
    }
    for (const item of state.goods || []) {
      if (!item.villageId) {
        item.villageId = 'village-xinglonggou'
        changed = true
      }
    }
    if (changed) writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8')
    return state
  } catch {
    const state = seed()
    writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8')
    return state
  }
}

let state = load()

function save() {
  writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8')
}

function nextId(prefix) {
  state.seq += 1
  return `${prefix}-${state.seq}`
}

function audit(type, actor, targetId, detail) {
  state.audit.unshift({ id: nextId('A'), type, actor, targetId, detail, createdAt: now() })
  if (state.audit.length > 200) state.audit.length = 200
}

function number(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function requireRole(actor, role) {
  if (!actor.roles.includes(role)) {
    throw new HttpError(403, 'AUTH_DENIED', `当前身份没有 ${role} 权限`)
  }
}

function requireVillage(actor, item) {
  if (item.villageId !== actor.villageId) {
    throw new HttpError(403, 'VILLAGE_DENIED', '不能操作其他村的数据')
  }
}

function actorOf(req) {
  const uid = String(req.headers['x-local-uid'] || 'dev-local')
  const actor = USERS[uid]
  if (!actor) throw new HttpError(401, 'IDENTITY_INVALID', '未知本地身份')
  return actor
}

function dispatchAction(action, payload = {}, actor) {
  actor = actor || USERS['dev-local']
  if (action === 'reset') {
    state = seed()
    save()
    return { ok: true }
  }
  if (action === 'farmer.submit') {
    requireRole(actor, 'farmer')
    const type = payload.type === 'service' ? 'service' : 'produce'
    const name = String(payload.name || '').trim()
    if (!name) throw new HttpError(400, 'INPUT_INVALID', '请填写名称')
    const item = {
      id: nextId('G'),
      type,
      villageId: actor.villageId,
      farmerUid: actor.uid,
      farmerName: actor.name,
      name,
      quantityKg: number(payload.quantityKg, 1),
      harvestDate: payload.harvestDate || new Date().toISOString().slice(0, 10),
      status: 'submitted',
      reason: '',
      createdAt: now(),
      updatedAt: now(),
    }
    state.goods.unshift(item)
    audit('goods.submitted', '农户', item.id, `${item.name} ${item.quantityKg}kg 提交审核`)
    save()
    return { ok: true, data: item }
  }
  if (action === 'farmer.resubmit') {
    requireRole(actor, 'farmer')
    const item = state.goods.find((g) => g.id === payload.id)
    if (!item) throw new HttpError(404, 'GOODS_NOT_FOUND', '货物不存在')
    if (item.farmerUid !== actor.uid) {
      throw new HttpError(403, 'OWNERSHIP_DENIED', '只能重提自己的货物')
    }
    item.status = 'submitted'
    item.reason = ''
    item.updatedAt = now()
    audit('goods.resubmitted', '农户', item.id, `${item.name} 重新提交`)
    save()
    return { ok: true, data: item }
  }
  if (action === 'keeper.review') {
    requireRole(actor, 'keeper')
    const item = state.goods.find((g) => g.id === payload.id)
    if (!item) throw new HttpError(404, 'GOODS_NOT_FOUND', '货物不存在')
    requireVillage(actor, item)
    if (item.status !== 'submitted') throw new HttpError(400, 'INVALID_STATUS', '当前状态不可审核')
    if (payload.decision === 'approve') {
      item.status = 'approved'
      item.reason = ''
      audit('goods.approved', '入库员', item.id, `${item.name} 审核通过`)
    } else {
      item.status = 'rejected'
      item.reason = String(payload.reason || '资料不齐').trim()
      audit('goods.rejected', '入库员', item.id, `${item.name} 驳回：${item.reason}`)
    }
    item.updatedAt = now()
    save()
    return { ok: true, data: item }
  }
  if (action === 'keeper.batch') {
    requireRole(actor, 'keeper')
    const item = state.goods.find((g) => g.id === payload.id)
    if (!item) throw new HttpError(404, 'GOODS_NOT_FOUND', '货物不存在')
    requireVillage(actor, item)
    if (item.status !== 'approved') throw new HttpError(400, 'INVALID_STATUS', '货物尚未审核通过')
    if (state.batches.some((b) => b.goodsId === item.id)) {
      throw new HttpError(409, 'BATCH_EXISTS', '该货物已有批次')
    }
    const price = number(payload.pricePerKg, 0)
    const stock = number(payload.stockKg, item.quantityKg)
    if (price <= 0) throw new HttpError(400, 'INPUT_INVALID', '请填写售价')
    if (stock <= 0) throw new HttpError(400, 'INPUT_INVALID', '库存必须大于 0')
    const batch = {
      id: nextId('B'),
      goodsId: item.id,
      villageId: item.villageId,
      productName: item.name,
      farmerName: item.farmerName,
      pricePerKg: price,
      stockKg: stock,
      status: 'available',
      createdAt: now(),
    }
    item.status = 'listed'
    item.updatedAt = now()
    state.batches.unshift(batch)
    audit('batch.created', '入库员', batch.id, `${batch.productName} 上架，库存 ${stock}kg，¥${price}/kg`)
    save()
    return { ok: true, data: batch }
  }
  if (action === 'consumer.order') {
    requireRole(actor, 'consumer')
    const batch = state.batches.find((b) => b.id === payload.batchId)
    if (!batch) throw new HttpError(404, 'BATCH_NOT_FOUND', '批次不存在')
    if (batch.status !== 'available') throw new HttpError(400, 'BATCH_UNAVAILABLE', '批次不可售')
    const qty = number(payload.quantityKg, 1)
    if (qty <= 0) throw new HttpError(400, 'INPUT_INVALID', '数量必须大于 0')
    if (qty > batch.stockKg) throw new HttpError(400, 'STOCK_INSUFFICIENT', '库存不足')
    batch.stockKg = Number((batch.stockKg - qty).toFixed(2))
    if (batch.stockKg <= 0) batch.status = 'sold_out'
    const order = {
      id: nextId('O'),
      batchId: batch.id,
      villageId: batch.villageId,
      productName: batch.productName,
      farmerName: batch.farmerName,
      consumerUid: actor.uid,
      consumerName: actor.name,
      quantityKg: qty,
      amount: Number((qty * batch.pricePerKg).toFixed(2)),
      status: 'placed',
      createdAt: now(),
    }
    state.orders.unshift(order)
    audit('order.created', '消费者', order.id, `${order.productName} ${qty}kg，¥${order.amount}`)
    save()
    return { ok: true, data: order }
  }
  throw new HttpError(404, 'ACTION_NOT_FOUND', `未知动作：${action}`)
}

const WRITE_ACTIONS = new Set(['farmer.submit', 'farmer.resubmit', 'keeper.review', 'keeper.batch', 'consumer.order'])

function act(action, payload = {}, actor) {
  actor = actor || USERS['dev-local']
  const key = String(payload.idempotencyKey || '')
  const cacheKey = key ? `${action}:${actor.uid}:${key}` : ''
  if (WRITE_ACTIONS.has(action) && cacheKey && state.idempotency[cacheKey]) {
    return state.idempotency[cacheKey]
  }
  const result = dispatchAction(action, payload, actor)
  if (WRITE_ACTIONS.has(action) && cacheKey) {
    state.idempotency[cacheKey] = result
    save()
  }
  return result
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
      if (raw.length > 1024 * 1024) reject(new Error('请求体过大'))
    })
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

export function localWorkbenchApi() {
  return {
    name: 'local-workbench-api',
    configureServer(server) {
      server.middlewares.use('/api/local', async (req, res, next) => {
        try {
          if (req.method === 'GET' && req.url === '/state') {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify({ ok: true, data: { ...state, villages: VILLAGES, users: USERS } }))
            return
          }
          if (req.method === 'POST' && req.url === '/action') {
            const body = await readBody(req)
            const result = act(body.action, body.payload, actorOf(req))
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify(result))
            return
          }
          if (req.method === 'GET' && req.url === '/health') {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify({ ok: true, data: { service: 'local-workbench-api' } }))
            return
          }
          next()
        } catch (error) {
          res.statusCode = error.status || 400
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ ok: false, error: { code: error.code || 'LOCAL_ERROR', message: error.message } }))
        }
      })
    },
  }
}
