const API = (process.env.LC_API || 'http://127.0.0.1:4310/api').replace(/\/$/, '')

async function post(path, body) {
  const response = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const payload = await response.json()
  return { status: response.status, payload }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

const acceptKey = `smoke-accept-${Date.now()}`
const accepted = await post('/stations/origin/submissions', {
  idempotencyKey: acceptKey,
  payload: {
    vegetableName: '大白菜',
    quantityKg: 120,
    harvestDate: new Date().toISOString().slice(0, 10),
  },
})
assert(accepted.status === 201, `accept expected 201, got ${accepted.status}`)
assert(accepted.payload.data?.receiptId, 'accept should return receiptId')
console.log('accepted:', accepted.payload.data.receiptId, accepted.payload.data.next)

const repeated = await post('/stations/origin/submissions', {
  idempotencyKey: acceptKey,
  payload: {
    vegetableName: '大白菜',
    quantityKg: 120,
    harvestDate: new Date().toISOString().slice(0, 10),
  },
})
assert(repeated.status === 200, `repeat expected 200, got ${repeated.status}`)
assert(
  repeated.payload.data?.receiptId === accepted.payload.data?.receiptId,
  'same idempotencyKey should return the same receipt'
)
console.log('idempotent:', repeated.payload.data.receiptId)

const missing = await post('/stations/review/submissions', {
  idempotencyKey: `smoke-missing-${Date.now()}`,
  payload: {},
})
assert(missing.status === 422, `missing expected 422, got ${missing.status}`)
assert(missing.payload.error?.code === 'MISSING_EVIDENCE', 'missing should return MISSING_EVIDENCE')
assert(Array.isArray(missing.payload.error?.missing) && missing.payload.error.missing.length >= 2, 'missing should return all gaps')
assert(Array.isArray(missing.payload.error?.next), 'missing should return next stations')
console.log('rejected:', missing.payload.error.code, missing.payload.error.missing.map((item) => item.item))

const expired = await post('/stations/review/submissions', {
  idempotencyKey: `smoke-expired-${Date.now()}`,
  payload: {
    produceId: 'produce-smoke',
    aiSuggestion: 'approve',
    evidenceRefs: [
      {
        evidenceId: 'ev-smoke',
        issuer: 'lab',
        expiresAt: '2020-01-01T00:00:00Z',
        digest: 'sha256:smoke',
      },
    ],
  },
})
assert(expired.status === 422, `expired expected 422, got ${expired.status}`)
assert(expired.payload.error?.code === 'EVIDENCE_EXPIRED', 'expired should return EVIDENCE_EXPIRED')
console.log('expired:', expired.payload.error.code)
console.log('station smoke passed')
