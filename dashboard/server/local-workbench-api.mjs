import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const DATA_FILE = join(root, 'data.json')

function seed() {
  return {
    seq: 1000,
    goods: [
      {
        id: 'G-1001',
        type: 'produce',
        farmerUid: 'dev-local',
        farmerName: '本地农户',
        name: '大白菜',
        quantityKg: 120,
        harvestDate: new Date().toISOString().slice(0, 10),
        status: 'submitted',
        reason: '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    batches: [],
    orders: [],
    audit: [
      {
        id: 'A-1001',
        type: 'goods.submitted',
        actor: '农户',
        targetId: 'G-1001',
        detail: '大白菜 120kg 提交审核',
        createdAt: new Date().toISOString(),
      },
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
    return JSON.parse(readFileSync(DATA_FILE, 'utf8'))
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
  state.audit.unshift({
    id: nextId('A'),
    type,
    actor,
    targetId,
    detail,
    createdAt: new Date().toISOString(),
  })
  if (state.audit.length > 200) state.audit.length = 200
}

function number(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function act(action, payload = {}) {
  if (action === 'reset') {
    state = seed()
    save()
    return { ok: true }
  }
  if (action === 'farmer.submit') {
    const type = payload.type === 'service' ? 'service' : 'produce'
    const name = String(payload.name || '').trim()
    if (!name) throw new Error('请填写名称')
    const item = {
      id: nextId('G'),
      type,
      farmerUid: payload.farmerUid || 'dev-local',
      farmerName: payload.farmerName || '本地农户',
      name,
      quantityKg: number(payload.quantityKg, 1),
      harvestDate: payload.harvestDate || new Date().toISOString().slice(0, 10),
      status: 'submitted',
      reason: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    state.goods.unshift(item)
    audit('goods.submitted', '农户', item.id, `${item.name} ${item.quantityKg}kg 提交审核`)
    save()
    return { ok: true, data: item }
  }
  if (action === 'farmer.resubmit') {
    const item = state.goods.find((g) => g.id === payload.id)
    if (!item) throw new Error('货物不存在')
    item.status = 'submitted'
    item.reason = ''
    item.updatedAt = new Date().toISOString()
    audit('goods.resubmitted', '农户', item.id, `${item.name} 重新提交`)
    save()
    return { ok: true, data: item }
  }
  if (action === 'keeper.review') {
    const item = state.goods.find((g) => g.id === payload.id)
    if (!item) throw new Error('货物不存在')
    if (item.status !== 'submitted') throw new Error('当前状态不可审核')
    if (payload.decision === 'approve') {
      item.status = 'approved'
      item.reason = ''
      audit('goods.approved', '入库员', item.id, `${item.name} 审核通过`)
    } else {
      item.status = 'rejected'
      item.reason = String(payload.reason || '资料不齐').trim()
      audit('goods.rejected', '入库员', item.id, `${item.name} 驳回：${item.reason}`)
    }
    item.updatedAt = new Date().toISOString()
    save()
    return { ok: true, data: item }
  }
  if (action === 'keeper.batch') {
    const item = state.goods.find((g) => g.id === payload.id)
    if (!item) throw new Error('货物不存在')
    if (item.status !== 'approved') throw new Error('货物尚未审核通过')
    if (state.batches.some((b) => b.goodsId === item.id)) throw new Error('该货物已有批次')
    const price = number(payload.pricePerKg, 0)
    const stock = number(payload.stockKg, item.quantityKg)
    if (price <= 0) throw new Error('请填写售价')
    if (stock <= 0) throw new Error('库存必须大于 0')
    const batch = {
      id: nextId('B'),
      goodsId: item.id,
      productName: item.name,
      farmerName: item.farmerName,
      pricePerKg: price,
      stockKg: stock,
      status: 'available',
      createdAt: new Date().toISOString(),
    }
    item.status = 'listed'
    item.updatedAt = new Date().toISOString()
    state.batches.unshift(batch)
    audit('batch.created', '入库员', batch.id, `${batch.productName} 上架，库存 ${stock}kg，¥${price}/kg`)
    save()
    return { ok: true, data: batch }
  }
  if (action === 'consumer.order') {
    const batch = state.batches.find((b) => b.id === payload.batchId)
    if (!batch) throw new Error('批次不存在')
    if (batch.status !== 'available') throw new Error('批次不可售')
    const qty = number(payload.quantityKg, 1)
    if (qty <= 0) throw new Error('数量必须大于 0')
    if (qty > batch.stockKg) throw new Error('库存不足')
    batch.stockKg = Number((batch.stockKg - qty).toFixed(2))
    if (batch.stockKg <= 0) batch.status = 'sold_out'
    const order = {
      id: nextId('O'),
      batchId: batch.id,
      productName: batch.productName,
      farmerName: batch.farmerName,
      consumerUid: payload.consumerUid || 'dev-local',
      consumerName: payload.consumerName || '本地消费者',
      quantityKg: qty,
      amount: Number((qty * batch.pricePerKg).toFixed(2)),
      status: 'placed',
      createdAt: new Date().toISOString(),
    }
    state.orders.unshift(order)
    audit('order.created', '消费者', order.id, `${order.productName} ${qty}kg，¥${order.amount}`)
    save()
    return { ok: true, data: order }
  }
  throw new Error(`未知动作：${action}`)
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
            res.end(JSON.stringify({ ok: true, data: state }))
            return
          }
          if (req.method === 'POST' && req.url === '/action') {
            const body = await readBody(req)
            const result = act(body.action, body.payload)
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
          res.statusCode = 400
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ ok: false, error: { message: error.message } }))
        }
      })
    },
  }
}
