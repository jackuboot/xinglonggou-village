/**
 * 工作台仓储层（可替换）。
 *
 * 核心只依赖这里定义的接口，不认识文件名、JSON、SQL：
 *   transaction(fn)              原子执行；失败回滚
 *   idempotent(key, fn)          同键只执行一次，返回首次结果快照
 *   nextId(prefix)               ID 生成
 *   findGoods / insertGoods / updateGoods / listGoods
 *   findBatch / hasBatchForGoods / insertBatch / updateBatch / listBatches
 *   insertOrder / listOrders
 *   appendAudit(event, limit) / listAudit
 *   snapshot()                   只读状态快照（供 /state）
 *   reset()                      恢复种子（仅本地演示）
 *
 * 当前实现：内存 + JSON 文件。接 PostgreSQL 时按同一接口实现即可，
 * 云函数侧把 transaction 映射为 BEGIN/COMMIT、idempotent 映射为唯一键 + 冲突读取。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

function now() {
  return new Date().toISOString()
}

export function seedState() {
  const createdAt = now()
  return {
    // 种子已有 G/A-1001、G/A-1002，序号从 1002 起避免新 ID 撞车
    seq: 1002,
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

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

/** 兼容旧数据文件：补村属、补幂等表、序号至少高于已有 ID 的最大后缀。 */
function migrate(loaded) {
  let changed = false
  if (!loaded.idempotency) {
    loaded.idempotency = {}
    changed = true
  }
  for (const item of loaded.goods || []) {
    if (!item.villageId) {
      item.villageId = 'village-xinglonggou'
      changed = true
    }
  }
  const existingIds = [
    ...(loaded.goods || []).map((item) => item.id),
    ...(loaded.batches || []).map((item) => item.id),
    ...(loaded.orders || []).map((item) => item.id),
    ...(loaded.audit || []).map((item) => item.id),
  ]
  let maxSeq = Number(loaded.seq) || 0
  for (const id of existingIds) {
    const suffix = Number(String(id).split('-').pop())
    if (Number.isFinite(suffix) && suffix > maxSeq) maxSeq = suffix
  }
  if (maxSeq > (Number(loaded.seq) || 0)) {
    loaded.seq = maxSeq
    changed = true
  }
  return { state: loaded, changed }
}

export function createRepository({ dataFile = '' } = {}) {
  function write() {
    if (dataFile) writeFileSync(dataFile, JSON.stringify(state, null, 2), 'utf8')
  }

  function initial() {
    if (!dataFile || !existsSync(dataFile)) {
      const seeded = seedState()
      if (dataFile) writeFileSync(dataFile, JSON.stringify(seeded, null, 2), 'utf8')
      return seeded
    }
    try {
      const loaded = JSON.parse(readFileSync(dataFile, 'utf8'))
      const { state: migrated, changed } = migrate(loaded)
      if (changed) writeFileSync(dataFile, JSON.stringify(migrated, null, 2), 'utf8')
      return migrated
    } catch {
      const seeded = seedState()
      writeFileSync(dataFile, JSON.stringify(seeded, null, 2), 'utf8')
      return seeded
    }
  }

  let state = initial()
  let transactionDepth = 0
  let dirty = false

  function flush() {
    if (transactionDepth === 0 && dirty) {
      write()
      dirty = false
    }
  }

  function mutate() {
    dirty = true
    flush()
  }

  function transaction(fn) {
    const before = clone(state)
    transactionDepth += 1
    try {
      const result = fn()
      transactionDepth -= 1
      if (transactionDepth === 0) {
        write()
        dirty = false
      }
      return result
    } catch (error) {
      state = before
      transactionDepth -= 1
      if (transactionDepth === 0) dirty = false
      throw error
    }
  }

  function idempotent(key, fn) {
    if (state.idempotency[key]) return clone(state.idempotency[key])
    return transaction(() => {
      const result = fn()
      state.idempotency[key] = clone(result)
      return result
    })
  }

  return {
    transaction,
    idempotent,

    nextId(prefix) {
      state.seq += 1
      mutate()
      return `${prefix}-${state.seq}`
    },

    findGoods(id) {
      return state.goods.find((item) => item.id === id)
    },
    insertGoods(good) {
      state.goods.unshift(good)
      mutate()
    },
    updateGoods(good) {
      const index = state.goods.findIndex((item) => item.id === good.id)
      if (index >= 0) state.goods[index] = good
      mutate()
    },
    listGoods() {
      return state.goods
    },

    findBatch(id) {
      return state.batches.find((item) => item.id === id)
    },
    hasBatchForGoods(goodsId) {
      return state.batches.some((item) => item.goodsId === goodsId)
    },
    insertBatch(batch) {
      state.batches.unshift(batch)
      mutate()
    },
    updateBatch(batch) {
      const index = state.batches.findIndex((item) => item.id === batch.id)
      if (index >= 0) state.batches[index] = batch
      mutate()
    },
    listBatches() {
      return state.batches
    },

    insertOrder(order) {
      state.orders.unshift(order)
      mutate()
    },
    listOrders() {
      return state.orders
    },

    appendAudit(event, limit = 200) {
      state.audit.unshift(event)
      if (state.audit.length > limit) state.audit.length = limit
      mutate()
    },
    listAudit() {
      return state.audit
    },

    snapshot() {
      return {
        seq: state.seq,
        goods: state.goods,
        batches: state.batches,
        orders: state.orders,
        idempotency: state.idempotency,
        audit: state.audit,
      }
    },

    reset() {
      state = seedState()
      mutate()
    },
  }
}

/** 单测用：纯内存，不接触文件。 */
export function createMemoryRepository() {
  return createRepository()
}

/** 本地 dev 用：JSON 文件持久化。 */
export function createJsonRepository({ dataFile }) {
  return createRepository({ dataFile })
}
