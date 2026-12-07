const API = (process.env.LOCAL_API || 'http://127.0.0.1:5173/api/local').replace(/\/$/, '')

async function call(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  const payload = await response.json()
  if (!response.ok || payload.ok === false) {
    throw new Error((payload.error && payload.error.message) || `HTTP ${response.status}`)
  }
  return payload.data
}

const action = (name, payload = {}) =>
  call('/action', { method: 'POST', body: JSON.stringify({ action: name, payload }) })

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

await call('/state')
await action('reset')
let state = await call('/state')
assert(state.goods.length === 2, 'seed should contain two submitted goods')

const good = state.goods.find((item) => item.id === 'G-1001') || state.goods[0]
await action('keeper.review', { id: good.id, decision: 'approve' })
state = await call('/state')
assert(state.goods[0].status === 'approved', 'review should approve')

await action('keeper.batch', { id: good.id, pricePerKg: 3.6, stockKg: 120 })
state = await call('/state')
assert(state.batches.length === 1, 'batch should be created')
const batch = state.batches[0]

await action('consumer.order', { batchId: batch.id, quantityKg: 2 })
state = await call('/state')
assert(state.orders.length === 1, 'order should be created')
assert(state.batches[0].stockKg === 118, 'stock should decrease')
assert(state.audit.some((item) => item.type === 'order.created'), 'audit should record order')

console.log('local workbench smoke passed:', {
  good: good.id,
  batch: batch.id,
  order: state.orders[0].id,
  audit: state.audit.length,
})
await action('reset')
