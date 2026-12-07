const API = (process.env.LOCAL_API || 'http://127.0.0.1:5173/api/local').replace(/\/$/, '')

async function request(path, { uid = 'dev-local', method = 'GET', body } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(uid ? { 'x-local-uid': uid } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const payload = await response.json()
  return {
    status: response.status,
    ok: response.ok && payload.ok !== false,
    data: payload.data,
    error: payload.error,
  }
}

const action = (uid, name, payload = {}) =>
  request('/action', { uid, method: 'POST', body: { action: name, payload } })

const state = () => request('/state')

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function assertDenied(result, code, label) {
  assert(result.status === 403, `${label}: expected 403, got ${result.status}`)
  assert(result.error && result.error.code === code, `${label}: expected ${code}, got ${result.error && result.error.code}`)
}

await action('dev-local', 'reset')
let current = await state()
assert(current.ok, 'state should be available')
let goods = current.data.goods
const own = goods.find((item) => item.id === 'G-1001')
const other = goods.find((item) => item.id === 'G-1002')
assert(own && own.villageId === 'village-xinglonggou', 'G-1001 should be xinglonggou')
assert(other && other.villageId === 'village-other', 'G-1002 should be other village')

const crossReview = await action('dev-other', 'keeper.review', { id: own.id, decision: 'approve' })
assertDenied(crossReview, 'VILLAGE_DENIED', '邻村入库员审核本村货物')

const crossReview2 = await action('dev-local', 'keeper.review', { id: other.id, decision: 'approve' })
assertDenied(crossReview2, 'VILLAGE_DENIED', '本村入库员审核邻村货物')

const noRole = await action('dev-farmer', 'keeper.review', { id: own.id, decision: 'approve' })
assertDenied(noRole, 'AUTH_DENIED', '仅农户身份调用审核')

const crossOwnership = await action('dev-farmer', 'farmer.resubmit', { id: other.id })
assertDenied(crossOwnership, 'OWNERSHIP_DENIED', '农户重提他人货物')

const ownReview = await action('dev-local', 'keeper.review', { id: own.id, decision: 'approve' })
assert(ownReview.ok && ownReview.data.status === 'approved', '本村入库员应能通过本村货物')

const crossBatch = await action('dev-keeper', 'keeper.batch', { id: own.id, pricePerKg: 3.6, stockKg: 10 })
assertDenied(crossBatch, 'VILLAGE_DENIED', '邻村入库员为本村货物建批次')

const ownBatch = await action('dev-local', 'keeper.batch', { id: own.id, pricePerKg: 3.6, stockKg: 120 })
assert(ownBatch.ok && ownBatch.data.id, '本村入库员应能创建批次')
const batch = ownBatch.data

const order = await action('dev-consumer', 'consumer.order', { batchId: batch.id, quantityKg: 2 })
assert(order.ok && order.data.quantityKg === 2, '消费者应能下单')
assert(order.data.villageId === 'village-xinglonggou', '订单应继承批次村庄')

const newGoods = await action('dev-other', 'farmer.submit', { name: '邻村黄瓜', quantityKg: 30 })
assert(newGoods.ok && newGoods.data.villageId === 'village-other', '邻村农户应提交到本村')
const crossNew = await action('dev-local', 'keeper.review', { id: newGoods.data.id, decision: 'approve' })
assertDenied(crossNew, 'VILLAGE_DENIED', '本村入库员审核邻村新货物')

current = await state()
assert(current.ok, 'state should still be available')
console.log('cross-village E2E passed:', {
  goods: current.data.goods.length,
  batches: current.data.batches.length,
  orders: current.data.orders.length,
  audit: current.data.audit.length,
})
await action('dev-local', 'reset')
