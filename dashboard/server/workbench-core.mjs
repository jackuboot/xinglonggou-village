/**
 * 本地工作台业务核心（域逻辑，不含存储实现）。
 *
 * 只依赖 workbench-repository.mjs 定义的最小仓储接口：
 * 查找/写入、ID、事务、幂等、审计、快照、重置。
 * 本地 dev 注入 JSON 仓储；云函数可注入 PostgreSQL 仓储，规则与错误码不变。
 */
export const VILLAGES = {
  'village-xinglonggou': '兴隆沟村',
  'village-other': '邻村',
  'village-city': '城市',
  'village-county': '县审计',
}

/** 本地演示身份：生产环境身份只从 TCB_UUID 读取，这里仅用于 dev E2E。 */
export const USERS = {
  'dev-local': { uid: 'dev-local', name: '本地农户', villageId: 'village-xinglonggou', roles: ['farmer', 'keeper', 'consumer', 'auditor', 'admin'] },
  'dev-other': { uid: 'dev-other', name: '邻村农户', villageId: 'village-other', roles: ['farmer', 'keeper'] },
  'dev-farmer': { uid: 'dev-farmer', name: '本地农户（仅农户）', villageId: 'village-xinglonggou', roles: ['farmer'] },
  'dev-keeper': { uid: 'dev-keeper', name: '邻村入库员', villageId: 'village-other', roles: ['keeper'] },
  'dev-consumer': { uid: 'dev-consumer', name: '本地消费者', villageId: 'village-city', roles: ['consumer'] },
  'dev-auditor': { uid: 'dev-auditor', name: '县审计员', villageId: 'village-county', roles: ['auditor'] },
}

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

export const WRITE_ACTIONS = new Set(['farmer.submit', 'farmer.resubmit', 'keeper.review', 'keeper.batch', 'consumer.order'])

function now() {
  return new Date().toISOString()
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

export function createWorkbench({ repository } = {}) {
  if (!repository) {
    throw new Error('createWorkbench 需要注入 repository（见 workbench-repository.mjs）')
  }
  const repo = repository

  function audit(type, actor, targetId, detail) {
    repo.appendAudit({ id: repo.nextId('A'), type, actor, targetId, detail, createdAt: now() })
  }

  function dispatchAction(action, payload = {}, actor) {
    actor = actor || USERS['dev-local']
    if (action === 'reset') {
      repo.reset()
      return { ok: true }
    }
    if (action === 'farmer.submit') {
      requireRole(actor, 'farmer')
      const type = payload.type === 'service' ? 'service' : 'produce'
      const name = String(payload.name || '').trim()
      if (!name) throw new HttpError(400, 'INPUT_INVALID', '请填写名称')
      const item = {
        id: repo.nextId('G'),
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
      repo.insertGoods(item)
      audit('goods.submitted', '农户', item.id, `${item.name} ${item.quantityKg}kg 提交审核`)
      return { ok: true, data: item }
    }
    if (action === 'farmer.resubmit') {
      requireRole(actor, 'farmer')
      const item = repo.findGoods(payload.id)
      if (!item) throw new HttpError(404, 'GOODS_NOT_FOUND', '货物不存在')
      if (item.farmerUid !== actor.uid) {
        throw new HttpError(403, 'OWNERSHIP_DENIED', '只能重提自己的货物')
      }
      item.status = 'submitted'
      item.reason = ''
      item.updatedAt = now()
      repo.updateGoods(item)
      audit('goods.resubmitted', '农户', item.id, `${item.name} 重新提交`)
      return { ok: true, data: item }
    }
    if (action === 'keeper.review') {
      requireRole(actor, 'keeper')
      const item = repo.findGoods(payload.id)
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
      repo.updateGoods(item)
      return { ok: true, data: item }
    }
    if (action === 'keeper.batch') {
      requireRole(actor, 'keeper')
      const item = repo.findGoods(payload.id)
      if (!item) throw new HttpError(404, 'GOODS_NOT_FOUND', '货物不存在')
      requireVillage(actor, item)
      if (item.status !== 'approved') throw new HttpError(400, 'INVALID_STATUS', '货物尚未审核通过')
      if (repo.hasBatchForGoods(item.id)) {
        throw new HttpError(409, 'BATCH_EXISTS', '该货物已有批次')
      }
      const price = number(payload.pricePerKg, 0)
      const stock = number(payload.stockKg, item.quantityKg)
      if (price <= 0) throw new HttpError(400, 'INPUT_INVALID', '请填写售价')
      if (stock <= 0) throw new HttpError(400, 'INPUT_INVALID', '库存必须大于 0')
      const batch = {
        id: repo.nextId('B'),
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
      repo.updateGoods(item)
      repo.insertBatch(batch)
      audit('batch.created', '入库员', batch.id, `${batch.productName} 上架，库存 ${stock}kg，¥${price}/kg`)
      return { ok: true, data: batch }
    }
    if (action === 'consumer.order') {
      requireRole(actor, 'consumer')
      const batch = repo.findBatch(payload.batchId)
      if (!batch) throw new HttpError(404, 'BATCH_NOT_FOUND', '批次不存在')
      if (batch.status !== 'available') throw new HttpError(400, 'BATCH_UNAVAILABLE', '批次不可售')
      const qty = number(payload.quantityKg, 1)
      if (qty <= 0) throw new HttpError(400, 'INPUT_INVALID', '数量必须大于 0')
      if (qty > batch.stockKg) throw new HttpError(400, 'STOCK_INSUFFICIENT', '库存不足')
      batch.stockKg = Number((batch.stockKg - qty).toFixed(2))
      if (batch.stockKg <= 0) batch.status = 'sold_out'
      repo.updateBatch(batch)
      const order = {
        id: repo.nextId('O'),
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
      repo.insertOrder(order)
      audit('order.created', '消费者', order.id, `${order.productName} ${qty}kg，¥${order.amount}`)
      return { ok: true, data: order }
    }
    throw new HttpError(404, 'ACTION_NOT_FOUND', `未知动作：${action}`)
  }

  function act(action, payload = {}, actor) {
    actor = actor || USERS['dev-local']
    const key = String(payload.idempotencyKey || '')
    const cacheKey = key ? `${action}:${actor.uid}:${key}` : ''
    if (WRITE_ACTIONS.has(action) && cacheKey) {
      return repo.idempotent(cacheKey, () => dispatchAction(action, payload, actor))
    }
    return repo.transaction(() => dispatchAction(action, payload, actor))
  }

  return {
    act,
    /** 对外状态快照：业务集合 + 村/身份字典（给本地 API 用） */
    snapshot: () => ({ ...repo.snapshot(), villages: VILLAGES, users: USERS }),
    /** 纯业务状态（单测用） */
    getState: () => repo.snapshot(),
  }
}
