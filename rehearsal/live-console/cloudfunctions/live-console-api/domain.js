/**
 * 业务闭环（与 five-role-loop 的 RBAC/ABAC/审计规则保持一致）：
 * 农户提交 → 入库员审核/建批次 → 消费者溯源/购买 → 调度建议/人工确认
 * → 预警扫描/审计确认 → 管理员全局视图。
 *
 * 写入边界：
 * - AI 审核、AI 调度只给建议，不直接改业务状态；
 * - 所有关键写入都由对应角色的动作触发，并写入事件队列与审计。
 */
const crypto = require('crypto')
const store = require('./store')
const deepseek = require('./deepseek')
const { ALERT_RULE_PACK, evaluateAlerts } = require('./alert-rules')
const STATION_MANIFEST = require('./stations.json')
const { validateStationSubmission } = require('./station-contract')
const {
  scoreEvidence,
  signEvidenceBundle,
  verifyEvidenceBundle,
} = require('./evidence-bundle')

const EVIDENCE_SIGNING_KEY =
  process.env.EVIDENCE_SIGNING_KEY || 'demo-only-evidence-key'
const EVIDENCE_SIGNING_KEY_ID =
  process.env.EVIDENCE_SIGNING_KEY_ID ||
  (process.env.EVIDENCE_SIGNING_KEY ? 'cloud-env' : 'demo-only')
const EVIDENCE_SIGNING_DEMO = !process.env.EVIDENCE_SIGNING_KEY

const VILLAGE = 'village-xinglonggou'

const ACTORS = {
  farmer: {
    uid: 'farmer-001',
    name: '李桂芳',
    roles: ['farmer'],
    villageId: VILLAGE,
  },
  keeper: {
    uid: 'keeper-001',
    name: '王入库',
    roles: ['keeper'],
    villageId: VILLAGE,
  },
  consumer: {
    uid: 'consumer-001',
    name: '张顾客',
    roles: ['consumer'],
    villageId: 'village-city',
  },
  auditor: {
    uid: 'auditor-001',
    name: '赵审计',
    roles: ['auditor'],
    villageId: 'village-county',
  },
  admin: {
    uid: 'admin-001',
    name: '孙管理员',
    roles: ['admin'],
    villageId: VILLAGE,
  },
}

class DomainError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.code = code
    this.details = details
  }
}

function ok(data) {
  return { ok: true, data }
}

function fail(code, message, details = {}) {
  return { ok: false, error: { code, message, ...details } }
}

function nowIso() {
  return new Date().toISOString()
}

function newId(prefix) {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`
}

function text(value, name, max = 50) {
  const result = String(value === undefined || value === null ? '' : value).trim()
  if (!result) throw new DomainError('INPUT_INVALID', `${name}不能为空`)
  if (result.length > max) {
    throw new DomainError('INPUT_INVALID', `${name}不能超过 ${max} 个字符`)
  }
  return result
}

function quantity(value) {
  const result = Number(value)
  if (!Number.isFinite(result) || result <= 0 || result > 5000) {
    throw new DomainError('INPUT_INVALID', '数量必须是 0-5000 之间的正数')
  }
  return result
}

function dateText(value) {
  const result = String(value === undefined || value === null ? '' : value).trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) {
    throw new DomainError('INPUT_INVALID', '采收日期格式应为 YYYY-MM-DD')
  }
  return result
}

function canAccessVillage(actor, villageId) {
  return actor.roles.includes('admin') || actor.villageId === villageId
}

async function audit(actor, type, detail, agentId) {
  const payload = { ...(detail || {}), ...(agentId ? { agentId } : {}) }
  await store.enqueue(`audit.${type}`, {
    type,
    occurredAt: nowIso(),
    actorUid: actor.uid,
    payload,
  })
}

function traceView(batch, produce) {
  return {
    batchId: batch.id,
    productName: batch.productName,
    groupName: produce ? produce.groupName : '未知',
    vegetableName: produce ? produce.vegetableName : '未知',
    quantityKg: produce ? produce.quantityKg : 0,
    harvestDate: produce ? produce.harvestDate : '未知',
    batchStatus: batch.status,
  }
}

async function snapshot() {
  await store.drainQueue(20)
  const [produces, batches, bookings, alerts, auditEvents, queue, evidence, attempts] = await Promise.all([
    store.list('produce'),
    store.list('batch'),
    store.list('booking'),
    store.list('alert'),
    store.list('audit'),
    store.queueStats(),
    store.list('evidence'),
    store.list('attempt'),
  ])
  return {
    produces,
    batches,
    bookings,
    alerts,
    audit: auditEvents.slice(-80),
    stats: {
      produces: produces.length,
      batches: batches.length,
      bookings: bookings.length,
      alerts: alerts.length,
      audit: auditEvents.length,
    },
    ai: {
      deepseekConfigured: deepseek.configured(),
      model: deepseek.model(),
    },
    storage: {
      mode: 'postgres',
      envId: store.ENV_ID,
      entities: 'lc_entities',
      queue: 'lc_events',
    },
    alertRules: ALERT_RULE_PACK,
    stations: STATION_MANIFEST.stations,
    stationManifestVersion: STATION_MANIFEST.version,
    evidence,
    stationAttempts: attempts.slice(-100),
    queue,
  }
}

async function submitProduce(body) {
  const actor = ACTORS.farmer
  const produce = {
    id: newId('produce'),
    farmerUid: actor.uid,
    villageId: actor.villageId,
    groupName: text(body.groupName, '村组'),
    vegetableName: text(body.vegetableName, '蔬菜名称'),
    quantityKg: quantity(body.quantityKg),
    harvestDate: dateText(body.harvestDate),
    status: 'submitted',
    submittedAt: nowIso(),
  }
  await store.put('produce', produce.id, produce)
  await audit(actor, 'produce.submitted', { produceId: produce.id })
  return produce
}

async function reviewProduce(actor, body) {
  const produceId = text(body.produceId, '蔬菜批次 ID', 80)
  const decision = String(body.decision || '')
  if (decision !== 'approve' && decision !== 'reject') {
    throw new DomainError('INPUT_INVALID', '审核结论必须是 approve 或 reject')
  }
  const produce = await store.get('produce', produceId)
  if (!produce) throw new DomainError('PRODUCE_NOT_FOUND', '蔬菜批次不存在')
  if (!canAccessVillage(actor, produce.villageId)) {
    await audit(actor, 'access.denied', {
      tool: 'produce.review',
      reason: 'village',
    })
    throw new DomainError('VILLAGE_DENIED', '不能审核其他村的蔬菜批次')
  }
  if (produce.status !== 'submitted') {
    throw new DomainError('PRODUCE_INVALID_STATUS', '当前状态不可审核')
  }
  const next = {
    ...produce,
    status: decision === 'approve' ? 'active' : 'rejected',
  }
  await store.put('produce', next.id, next)
  await audit(
    actor,
    decision === 'approve' ? 'produce.approved' : 'produce.rejected',
    { produceId: next.id }
  )
  return next
}

async function suggestReview(body) {
  const actor = ACTORS.keeper
  const produceId = text(body.produceId, '蔬菜批次 ID', 80)
  const produce = await store.get('produce', produceId)
  if (!produce) throw new DomainError('PRODUCE_NOT_FOUND', '蔬菜批次不存在')
  if (!canAccessVillage(actor, produce.villageId)) {
    await audit(actor, 'access.denied', {
      tool: 'review.suggest',
      reason: 'village',
    })
    throw new DomainError('VILLAGE_DENIED', '不能查看其他村的蔬菜批次')
  }
  if (produce.status !== 'submitted') {
    throw new DomainError('INVALID_STATUS', '只对待审批次给建议')
  }
  const suggestion = await deepseek.reviewProduce(produce)
  await audit(
    actor,
    'review.suggested',
    {
      produceId: produce.id,
      recommendation: suggestion.recommendation,
      confidence: suggestion.confidence,
      source: suggestion.source,
      summary: suggestion.summary,
      approveReasons: suggestion.approveReasons,
      rejectReasons: suggestion.rejectReasons,
    },
    suggestion.source === 'deepseek' ? 'deepseek-review-agent' : 'rule-review-agent'
  )
  return suggestion
}

async function createBatch(actor, body) {
  const produceId = text(body.produceId, '蔬菜批次 ID', 80)
  const produce = await store.get('produce', produceId)
  if (!produce) throw new DomainError('PRODUCE_NOT_FOUND', '蔬菜批次不存在')
  if (!canAccessVillage(actor, produce.villageId)) {
    await audit(actor, 'access.denied', { tool: 'batch.create', reason: 'village' })
    throw new DomainError('VILLAGE_DENIED', '不能为其他村创建批次')
  }
  if (produce.status !== 'active') {
    throw new DomainError('PRODUCE_INVALID_STATUS', '蔬菜批次未生效')
  }
  const batches = await store.list('batch')
  const existing = batches.find((batch) => batch.produceId === produce.id)
  if (existing) return existing
  const batch = {
    id: newId('batch'),
    produceId: produce.id,
    villageId: produce.villageId,
    productName: text(
      body.productName || produce.vegetableName || '时令蔬菜',
      '产品名称'
    ),
    status: 'available',
    createdBy: actor.uid,
    createdAt: nowIso(),
  }
  await store.put('batch', batch.id, batch)
  await audit(actor, 'batch.created', { batchId: batch.id })
  return batch
}

async function trace(body) {
  const batchId = text(body.batchId, '批次 ID', 80)
  const batch = await store.get('batch', batchId)
  if (!batch) throw new DomainError('BATCH_NOT_FOUND', '批次不存在')
  const produce = await store.get('produce', batch.produceId)
  return traceView(batch, produce)
}

async function buy(body) {
  const actor = ACTORS.consumer
  const batchId = text(body.batchId, '批次 ID', 80)
  const batch = await store.get('batch', batchId)
  if (!batch) throw new DomainError('BATCH_NOT_FOUND', '批次不存在')
  const booking = {
    id: newId('booking'),
    batchId: batch.id,
    consumerUid: actor.uid,
    status: 'booked',
    createdAt: nowIso(),
  }
  await store.put('booking', booking.id, booking)
  await audit(actor, 'booking.created', { bookingId: booking.id, batchId: batch.id })
  return booking
}

async function suggestDispatch(actor, body) {
  const bookingId = text(body.bookingId, '预约 ID', 80)
  const booking = await store.get('booking', bookingId)
  if (!booking) throw new DomainError('INPUT_INVALID', '预约不存在')
  const batch = await store.get('batch', booking.batchId)
  if (!batch) throw new DomainError('BATCH_NOT_FOUND', '批次不存在')
  const keepers = await store.list('keeper')
  const keeper = keepers.find((item) => item.villageId === batch.villageId)
  const suggestion = {
    bookingId: booking.id,
    assigneeUid: keeper ? keeper.uid : null,
    confidence: keeper ? 0.86 : 0,
    reason: keeper
      ? '本村入库员可承接履约'
      : '本村暂无可用入库员，建议升级人工',
    requiresHumanDecision: true,
  }
  await audit(
    actor,
    'dispatch.suggested',
    { bookingId: booking.id, assigneeUid: suggestion.assigneeUid },
    'dispatch-agent'
  )
  return suggestion
}

async function assignDispatch(actor, body) {
  const bookingId = text(body.bookingId, '预约 ID', 80)
  const assigneeUid = text(body.assigneeUid, '履约人 UID', 80)
  const booking = await store.get('booking', bookingId)
  if (!booking) throw new DomainError('INPUT_INVALID', '预约不存在')
  const batch = await store.get('batch', booking.batchId)
  if (!batch) throw new DomainError('BATCH_NOT_FOUND', '批次不存在')
  const keepers = await store.list('keeper')
  const keeper = keepers.find((item) => item.uid === assigneeUid)
  if (!keeper || keeper.villageId !== batch.villageId) {
    await audit(actor, 'access.denied', {
      tool: 'dispatch.assign',
      reason: 'village',
    })
    throw new DomainError('VILLAGE_DENIED', '只能分配本村入库员')
  }
  const next = { ...booking, assignedTo: keeper.uid }
  await store.put('booking', next.id, next)
  await audit(actor, 'dispatch.assigned', {
    bookingId: next.id,
    assigneeUid: keeper.uid,
  })
  return next
}

async function scanAlerts(body = {}) {
  const actor = ACTORS.admin
  const [produces, batches, bookings, existing] = await Promise.all([
    store.list('produce'),
    store.list('batch'),
    store.list('booking'),
    store.list('alert'),
  ])
  const asOf =
    typeof body.asOf === 'string' && body.asOf ? body.asOf : nowIso()
  const result = evaluateAlerts({
    produces,
    batches,
    bookings,
    alerts: existing,
    asOf,
    nowIso: nowIso(),
    nextId: (prefix) => newId(prefix),
  })

  for (const alert of [
    ...result.created,
    ...result.updated,
    ...result.resolved,
  ]) {
    await store.put('alert', alert.id, alert)
  }

  await audit(
    actor,
    'alert.scanned',
    {
      asOf,
      created: result.created.length,
      updated: result.updated.length,
      escalated: result.escalated.length,
      resolved: result.resolved.length,
      evaluated: result.evaluated,
      ruleVersion: ALERT_RULE_PACK.version,
    },
    'alert-sentinel'
  )
  for (const alert of result.created) {
    await audit(
      actor,
      'alert.raised',
      {
        alertId: alert.id,
        ruleId: alert.ruleId,
        severity: alert.severity,
        targetId: alert.targetId,
        ageMinutes: alert.ageMinutes,
        asOf,
      },
      'alert-sentinel'
    )
  }
  for (const event of result.escalated) {
    await audit(
      actor,
      'alert.escalated',
      {
        alertId: event.alert.id,
        ruleId: event.alert.ruleId,
        from: event.from,
        to: event.to,
        asOf,
      },
      'alert-sentinel'
    )
  }
  for (const alert of result.resolved) {
    await audit(
      actor,
      'alert.resolved',
      {
        alertId: alert.id,
        ruleId: alert.ruleId,
        reason: alert.resolvedReason,
        asOf,
      },
      'alert-sentinel'
    )
  }

  return {
    created: result.created,
    updated: result.updated,
    escalated: result.escalated,
    resolved: result.resolved,
    open: result.open,
    asOf,
    ruleVersion: ALERT_RULE_PACK.version,
  }
}

async function ackAlert(body) {
  const actor = ACTORS.auditor
  const alertId = text(body.alertId, '告警 ID', 80)
  const alerts = await store.list('alert')
  const alert = alerts.find((item) => item.id === alertId)
  if (!alert) throw new DomainError('INPUT_INVALID', '告警不存在')
  if (alert.status === 'resolved') {
    throw new DomainError('INPUT_INVALID', '告警已自动解除，无需确认')
  }
  const next = { ...alert, status: 'acknowledged' }
  await store.put('alert', next.id, next)
  await audit(actor, 'alert.acknowledged', { alertId: next.id })
  return next
}

async function reset() {
  await store.resetAll()
  await store.seedKeepers()
  return { reset: true }
}

async function addEvidence(body) {
  const produceId = text(body.produceId, '货物 ID', 80)
  const produce = await store.get('produce', produceId)
  if (!produce) throw new DomainError('PRODUCE_NOT_FOUND', '货物不存在')
  const claim = text(body.claim, '证据主张', 80)
  const issuer = text(body.issuer, '签发方', 80)
  const expiresAt = text(body.expiresAt, '有效期', 80)
  const digest = text(body.digest, '摘要', 200)
  if (!Number.isFinite(Date.parse(expiresAt))) {
    throw new DomainError('INPUT_INVALID', 'expiresAt 必须是合法 ISO 时间')
  }
  const now = nowIso()
  const expired = Number.isFinite(Date.parse(expiresAt)) && Date.parse(expiresAt) < Date.now()
  const evidence = {
    id: newId('ev'),
    produceId,
    claim,
    evidenceId: body.evidenceId
      ? text(body.evidenceId, '证据编号', 80)
      : `EV-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
    issuer,
    subjectId: body.subjectId ? text(body.subjectId, '证据主体', 80) : produceId,
    issuedAt: body.issuedAt ? text(body.issuedAt, '出具时间', 80) : now,
    expiresAt,
    digest,
    storageRef: body.storageRef ? String(body.storageRef) : undefined,
    status: body.status === 'revoked' ? 'revoked' : expired ? 'expired' : 'valid',
    createdAt: now,
  }
  await store.put('evidence', evidence.id, evidence)
  await audit(ACTORS.keeper, 'evidence.added', {
    produceId,
    evidenceId: evidence.evidenceId,
    claim,
    issuer,
    expiresAt,
    status: evidence.status,
  })
  return evidence
}

async function revokeEvidence(body) {
  const id = text(body.evidenceId || body.id, '证据 ID', 80)
  const evidence = await store.get('evidence', id)
  if (!evidence) throw new DomainError('EVIDENCE_NOT_FOUND', '证据不存在')
  const next = { ...evidence, status: 'revoked' }
  await store.put('evidence', id, next)
  await audit(ACTORS.keeper, 'evidence.revoked', {
    produceId: evidence.produceId,
    evidenceId: evidence.evidenceId,
  })
  return next
}

async function submitStation(body) {
  const stationId = text(body.stationId, '窗口 ID', 80)
  const station = STATION_MANIFEST.stations.find((item) => item.id === stationId)
  if (!station) throw new DomainError('STATION_NOT_FOUND', '窗口不存在')

  const idempotencyKey = text(body.idempotencyKey, '幂等键', 120)
  const receiptKey = `receipt-${station.id}-${idempotencyKey}`
  const existing = await store.get('receipt', receiptKey)
  if (existing) return existing

  const payload =
    body.payload && typeof body.payload === 'object' ? body.payload : {}
  const produceId = typeof payload.produceId === 'string' ? payload.produceId : ''
  const evidenceList = await store.list('evidence')
  const attachedEvidence = evidenceList
    .filter((item) => item.produceId === produceId && item.status !== 'revoked')
    .map((item) => ({
      evidenceId: item.evidenceId,
      claim: item.claim,
      issuer: item.issuer,
      subjectId: item.subjectId,
      issuedAt: item.issuedAt,
      expiresAt: item.expiresAt,
      digest: item.digest,
      status: item.status,
    }))
  const providedRefs = Array.isArray(payload.evidenceRefs) ? payload.evidenceRefs : []
  const submissionPayload = {
    ...payload,
    evidenceRefs: providedRefs.length ? providedRefs : attachedEvidence,
  }
  const receiptId = newId('receipt')
  const now = nowIso()
  const result = validateStationSubmission({
    station,
    payload: submissionPayload,
    receiptId,
    nowIso: now,
  })

  if (!result.accepted) {
    await store.put('attempt', newId('attempt'), {
      stationId: station.id,
      produceId,
      status: 'rejected',
      code: result.code,
      message: result.message,
      missing: result.missing,
      next: result.next,
      idempotencyKey,
      createdAt: now,
    })
    await audit(ACTORS.keeper, 'station.rejected', {
      stationId: station.id,
      stationName: station.name,
      idempotencyKey,
      code: result.code,
      missing: result.missing,
      next: result.next,
    })
    throw new DomainError(result.code, result.message, {
      missing: result.missing,
      next: result.next,
      retryable: result.retryable,
    })
  }

  const slaHours = typeof station.slaHours === 'number' ? station.slaHours : 24
  const receipt = {
    receiptId,
    stationId: station.id,
    stationName: station.name,
    status: 'accepted',
    acceptedAt: now,
    slaDueAt: new Date(Date.parse(now) + slaHours * 3600 * 1000).toISOString(),
    next: result.next,
    missing: [],
  }
  await store.put('receipt', receiptKey, receipt)
  await store.put('attempt', newId('attempt'), {
    stationId: station.id,
    produceId,
    status: 'accepted',
    missing: [],
    next: result.next,
    receiptId,
    idempotencyKey,
    createdAt: now,
  })
  await audit(ACTORS.keeper, 'station.accepted', {
    stationId: station.id,
    stationName: station.name,
    receiptId,
    idempotencyKey,
    next: result.next,
  })
  return receipt
}

async function buildEvidenceBundle(body) {
  const produceId = text(body.produceId, '货物 ID', 80)
  const stationId = text(body.stationId || 'review', '窗口 ID', 80)
  const produce = await store.get('produce', produceId)
  if (!produce) throw new DomainError('PRODUCE_NOT_FOUND', '货物不存在')
  const station = STATION_MANIFEST.stations.find((item) => item.id === stationId)
  if (!station) throw new DomainError('STATION_NOT_FOUND', '窗口不存在')

  const [batches, bookings, auditEvents, evidence] = await Promise.all([
    store.list('batch'),
    store.list('booking'),
    store.list('audit'),
    store.list('evidence'),
  ])
  const batch = batches.find((item) => item.produceId === produce.id)
  const booking = batch ? bookings.find((item) => item.batchId === batch.id) : undefined
  const suggestion = [...auditEvents]
    .reverse()
    .find(
      (event) =>
        event.type === 'review.suggested' &&
        event.payload &&
        event.payload.produceId === produce.id
    )
  const subjectEvidence = evidence.filter((item) => item.produceId === produce.id)
  const payload = {
    produceId: produce.id,
    vegetableName: produce.vegetableName,
    quantityKg: produce.quantityKg,
    harvestDate: produce.harvestDate,
    aiSuggestion: suggestion ? suggestion.payload.recommendation : undefined,
    batchId: batch ? batch.id : undefined,
    bookingId: booking ? booking.id : undefined,
    consumerId: booking ? booking.consumerUid : 'consumer-001',
    assigneeUid: booking && booking.assignedTo ? booking.assignedTo : 'keeper-001',
    source: 'live-console',
    eventId: `evt-${produce.id}`,
    evidenceRefs: subjectEvidence.map((item) => item.evidenceId),
  }
  const now = nowIso()
  const score = scoreEvidence({
    station,
    payload,
    evidence: subjectEvidence,
    nowIso: now,
  })
  const required = station.requires || []
  const bundle = {
    version: STATION_MANIFEST.version,
    stationId: station.id,
    stationName: station.name,
    produceId: produce.id,
    exportedAt: now,
    subject: {
      produceId: produce.id,
      vegetableName: produce.vegetableName,
      quantityKg: produce.quantityKg,
      harvestDate: produce.harvestDate,
      status: produce.status,
      batchId: batch ? batch.id : null,
      bookingId: booking ? booking.id : null,
    },
    checklist: {
      required,
      optional: station.optional || [],
      satisfied: required.filter((item) => !score.missingCritical.includes(item)),
      missing: score.missingCritical,
    },
    evidence: subjectEvidence.map((item) => ({
      evidenceId: item.evidenceId,
      claim: item.claim,
      issuer: item.issuer,
      subjectId: item.subjectId,
      issuedAt: item.issuedAt,
      expiresAt: item.expiresAt,
      digest: item.digest,
      storageRef: item.storageRef,
      status: item.status,
    })),
    score,
  }
  return signEvidenceBundle(
    bundle,
    EVIDENCE_SIGNING_KEY,
    EVIDENCE_SIGNING_KEY_ID,
    EVIDENCE_SIGNING_DEMO
  )
}

async function dispatchAction(action, body = {}) {
  await store.ensureSchema()
  if (action === 'state') return snapshot()
  if (action === 'stations') return ok(STATION_MANIFEST)
  if (action === 'station.requirements') {
    const station = STATION_MANIFEST.stations.find(
      (item) => item.id === body.stationId
    )
    if (!station) {
      throw new DomainError('STATION_NOT_FOUND', '窗口不存在')
    }
    return ok({
      stationId: station.id,
      version: STATION_MANIFEST.version,
      accepts: station.accepts,
      requires: station.requires,
      optional: station.optional,
      rejects: station.rejects,
      next: station.next,
      slaHours: station.slaHours,
      auth: station.auth,
    })
  }
  if (action === 'station.submit') {
    const data = await submitStation(body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'evidence.add') {
    const data = await addEvidence(body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'evidence.revoke') {
    const data = await revokeEvidence(body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'evidence.bundle') {
    return ok(await buildEvidenceBundle(body))
  }
  if (action === 'evidence.verify') {
    const bundle = body.bundle || body
    if (!bundle || !bundle.signature) {
      throw new DomainError('INPUT_INVALID', '需要带 signature 的证据包')
    }
    return ok({
      valid: verifyEvidenceBundle(bundle, EVIDENCE_SIGNING_KEY),
      keyId: EVIDENCE_SIGNING_KEY_ID,
      demoKey: EVIDENCE_SIGNING_DEMO,
    })
  }
  if (action === 'worker.drain') {
    const drained = await store.drainQueue(50)
    return ok({ drained, queue: await store.queueStats() })
  }
  if (action === 'farmer.submit') {
    const data = await submitProduce(body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'keeper.review') {
    const data = await reviewProduce(ACTORS.keeper, body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'keeper.review-ai') {
    const data = await suggestReview(body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'keeper.batch') {
    const data = await createBatch(ACTORS.keeper, body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'consumer.trace') {
    return ok(await trace(body))
  }
  if (action === 'consumer.buy') {
    const data = await buy(body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'keeper.dispatch-ai') {
    const data = await suggestDispatch(ACTORS.keeper, body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'keeper.assign') {
    const data = await assignDispatch(ACTORS.keeper, body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'admin.scan') {
    const data = await scanAlerts(body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'auditor.ack') {
    const data = await ackAlert(body)
    await store.drainQueue(20)
    return ok(data)
  }
  if (action === 'reset') {
    return ok(await reset())
  }
  throw new DomainError('ACTION_NOT_FOUND', `未知动作：${action}`)
}

async function handle(action, body) {
  try {
    return await dispatchAction(String(action || 'state'), body || {})
  } catch (error) {
    if (error instanceof DomainError) {
      return fail(error.code, error.message, error.details)
    }
    return fail('SERVER_ERROR', (error && error.message) || String(error))
  }
}

module.exports = { handle, ACTORS }
