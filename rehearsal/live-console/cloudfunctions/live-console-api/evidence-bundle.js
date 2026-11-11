/**
 * 证据覆盖度评分与签名（JS 版，与 five-role-loop/src/application/evidence-bundle.ts 同语义）。
 * 评分是确定性规则；签名只证明证据包未被改动。
 */
const crypto = require('crypto')

const AUTHORITY = {
  '县农检站': 1,
  '农检站': 1,
  '检测机构': 1,
  'county-lab': 1,
  '村委': 0.9,
  '乡镇农技站': 0.9,
  '物流': 0.8,
  '履约站': 0.8,
  '平台': 0.8,
  '农户': 0.6,
}

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value))
}

function hasValue(value) {
  if (value === undefined || value === null || value === '') return false
  if (Array.isArray(value)) return value.length > 0
  return true
}

function evidenceStatus(ref, now) {
  if (ref.status === 'revoked') return 'revoked'
  if (ref.status === 'expired') return 'expired'
  const expiresAt = typeof ref.expiresAt === 'string' ? Date.parse(ref.expiresAt) : NaN
  if (!Number.isFinite(expiresAt)) return 'expired'
  return expiresAt < now ? 'expired' : 'valid'
}

function authorityFor(issuer) {
  const value = String(issuer || '').trim()
  if (!value) return 0
  if (AUTHORITY[value] !== undefined) return AUTHORITY[value]
  if (/检测|lab|农检/i.test(value)) return 1
  if (/村委|农技/i.test(value)) return 0.9
  if (/物流|平台|履约/i.test(value)) return 0.8
  return 0.55
}

function freshnessFor(ref, now) {
  const expiresAt = typeof ref.expiresAt === 'string' ? Date.parse(ref.expiresAt) : NaN
  if (!Number.isFinite(expiresAt)) return 0.5
  const remainingDays = (expiresAt - now) / (24 * 3600 * 1000)
  if (remainingDays <= 0) return 0
  const issuedAt = typeof ref.issuedAt === 'string' ? Date.parse(ref.issuedAt) : NaN
  const totalDays = Number.isFinite(issuedAt)
    ? Math.max(1, (expiresAt - issuedAt) / (24 * 3600 * 1000))
    : 365
  return clamp(remainingDays / totalDays)
}

function average(values, fallback) {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : fallback
}

function scoreEvidence(input) {
  const { station, payload, evidence, nowIso } = input
  const now = Date.parse(nowIso)
  const required = station.requires || []
  const optional = station.optional || []
  const statuses = evidence.map((ref) => ({ ref, status: evidenceStatus(ref, now) }))
  const valid = statuses.filter((item) => item.status === 'valid')
  const expired = statuses.filter((item) => item.status === 'expired')
  const revoked = statuses.filter((item) => item.status === 'revoked')
  const active = evidence.filter((_, index) => statuses[index] && statuses[index].status !== 'revoked')

  const satisfied = required.filter((item) => {
    if (item === 'evidenceRefs') return valid.length > 0
    return hasValue(payload[item])
  })
  const missingCritical = required.filter((item) => !satisfied.includes(item))
  const coverage = required.length ? satisfied.length / required.length : 1

  const groups = new Map()
  statuses.filter((item) => item.status !== 'revoked').forEach(({ ref, status }) => {
    const claim = String(ref.claim || 'unclaimed')
    const list = groups.get(claim) || []
    list.push(status)
    groups.set(claim, list)
  })
  let conflicts = 0
  groups.forEach((states) => {
    if (states.includes('valid') && (states.includes('expired') || states.includes('revoked'))) {
      conflicts += 1
    }
  })
  const consistency = groups.size ? 1 - conflicts / groups.size : 1

  const completeRefs = evidence.filter((ref) =>
    ['evidenceId', 'issuer', 'expiresAt', 'digest'].every((field) => hasValue(ref[field]))
  ).length
  const confidence = evidence.length
    ? completeRefs / evidence.length
    : required.includes('evidenceRefs')
      ? 0
      : 1

  const authority = active.length
    ? average(active.map((ref) => authorityFor(ref.issuer)), 0.55)
    : required.includes('evidenceRefs')
      ? 0
      : 0.8

  const freshness = active.length
    ? average(active.map((ref) => freshnessFor(ref, now)), 0)
    : 0.8

  const breakdown = {
    coverage: clamp(coverage),
    consistency: clamp(consistency),
    confidence: clamp(confidence),
    authority: clamp(authority),
    freshness: clamp(freshness),
    score: clamp(
      0.35 * coverage + 0.25 * consistency + 0.2 * confidence + 0.15 * authority + 0.05 * freshness
    ),
  }

  const reasons = []
  if (missingCritical.length) reasons.push(`缺 ${missingCritical.length} 项必填材料：${missingCritical.join('、')}`)
  if (expired.length) reasons.push(`${expired.length} 条证据已过期`)
  if (revoked.length) reasons.push(`${revoked.length} 条证据已撤销`)
  if (conflicts) reasons.push(`${conflicts} 组同一主张存在有效与失效证据`)
  if (authority < 0.8) reasons.push('签发方权威度偏低')
  if (freshness < 0.5) reasons.push('证据剩余有效期偏短')

  const humanGateRequired =
    Boolean(station.humanGate) || /茶|药|肉|奶|菌/.test(String(payload.vegetableName || ''))
  let verdict = 'pass'
  if (missingCritical.length || expired.length || conflicts) verdict = 'review'
  else if (breakdown.score < 0.65) verdict = 'reject'
  else if (breakdown.score < 0.85) verdict = 'review'
  if (humanGateRequired) reasons.push('该窗口或品类需要人工拍板')

  return {
    score: breakdown.score,
    verdict,
    breakdown,
    counts: {
      required: required.length,
      satisfied: satisfied.length,
      valid: valid.length,
      expired: expired.length,
      revoked: revoked.length,
    },
    missingCritical,
    humanGateRequired,
    reasons,
  }
}

function canonicalJson(value) {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
}

function signEvidenceBundle(bundle, key, keyId, demoKey) {
  const value = crypto.createHmac('sha256', key).update(canonicalJson(bundle)).digest('hex')
  return {
    ...bundle,
    signature: {
      alg: 'HMAC-SHA256',
      keyId,
      signedAt: bundle.exportedAt,
      value,
      demoKey: Boolean(demoKey),
    },
  }
}

function verifyEvidenceBundle(bundle, key) {
  if (!bundle || !bundle.signature || bundle.signature.alg !== 'HMAC-SHA256') return false
  const { signature, ...rest } = bundle
  const expected = crypto.createHmac('sha256', key).update(canonicalJson(rest)).digest()
  const actual = Buffer.from(String(signature.value || ''), 'hex')
  if (actual.length !== expected.length) return false
  return crypto.timingSafeEqual(actual, expected)
}

module.exports = { scoreEvidence, signEvidenceBundle, verifyEvidenceBundle }
