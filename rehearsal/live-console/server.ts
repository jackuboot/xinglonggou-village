import 'dotenv/config'
import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createStore } from '../five-role-loop/src/adapters/in-memory'
import { createRoleGateway } from '../five-role-loop/src/application/role-gateway'
import { runAlertSentinel, runDispatcher } from '../five-role-loop/src/application/active-agents'
import { ALERT_RULE_PACK } from '../five-role-loop/src/application/alert-rules'
import {
  validateStationSubmission,
  type StationContract,
} from '../five-role-loop/src/application/station-contract'
import {
  scoreEvidence,
  signEvidenceBundle,
  verifyEvidenceBundle,
  type EvidenceBundle,
  type SignedEvidenceBundle,
} from '../five-role-loop/src/application/evidence-bundle'
import type {
  Actor,
  Alert,
  AuditEvent,
  Batch,
  Booking,
  Produce,
} from '../five-role-loop/src/domain/types'
import { deepSeekConfigured, reviewProduceWithDeepSeek } from './deepseek'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT ?? 4310)
const DATA_FILE = path.join(__dirname, 'data', 'state.json')
const STATION_MANIFEST = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'shared', 'stations.json'), 'utf8')
) as {
  version: string
  stations: Array<Record<string, unknown> & { id: string }>
}
const EVIDENCE_SIGNING_KEY =
  process.env.EVIDENCE_SIGNING_KEY || 'demo-only-evidence-key'
const EVIDENCE_SIGNING_KEY_ID =
  process.env.EVIDENCE_SIGNING_KEY_ID ||
  (process.env.EVIDENCE_SIGNING_KEY ? 'local-env' : 'demo-only')
const EVIDENCE_SIGNING_DEMO = !process.env.EVIDENCE_SIGNING_KEY

interface PersistedState {
  produces: Produce[]
  batches: Batch[]
  bookings: Booking[]
  alerts: Alert[]
  audit: AuditEvent[]
  evidence?: EvidenceRecord[]
  stationAttempts?: StationAttemptRecord[]
}

interface EvidenceRecord {
  id: string
  produceId: string
  claim: string
  evidenceId: string
  issuer: string
  subjectId: string
  issuedAt: string
  expiresAt: string
  digest: string
  storageRef: string | undefined
  status: 'valid' | 'revoked' | 'expired'
  createdAt: string
}

interface StationAttemptRecord {
  id: string
  stationId: string
  produceId: string
  status: 'accepted' | 'rejected'
  code: string | undefined
  message: string | undefined
  missing: readonly unknown[]
  next: readonly string[]
  receiptId: string | undefined
  idempotencyKey: string
  createdAt: string
}

function loadPersisted(): PersistedState | null {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) as PersistedState
  } catch {
    return null
  }
}

function createWorld(persisted: PersistedState | null = null) {
  const store = createStore()
  store.keepers.set('keeper-001', {
    uid: 'keeper-001',
    villageId: 'village-xinglonggou',
  })
  if (persisted) {
    for (const item of persisted.produces) store.produces.set(item.id, item)
    for (const item of persisted.batches) store.batches.set(item.id, item)
    for (const item of persisted.bookings) store.bookings.set(item.id, item)
    for (const item of persisted.alerts) store.alerts.set(item.dedupeKey, item)
    store.audit.push(...persisted.audit)
  }
  const clock = { nowIso: () => new Date().toISOString() }
  const ids = {
    next: (prefix = 'id') => `${prefix}-${crypto.randomUUID().slice(0, 8)}`,
  }
  const gateway = createRoleGateway({ store, clock, ids })

  const actors = {
    farmer: {
      uid: 'farmer-001',
      name: '李桂芳',
      roles: ['farmer'],
      villageId: 'village-xinglonggou',
    } as Actor,
    keeper: {
      uid: 'keeper-001',
      name: '王入库',
      roles: ['keeper'],
      villageId: 'village-xinglonggou',
    } as Actor,
    consumer: {
      uid: 'consumer-001',
      name: '张顾客',
      roles: ['consumer'],
      villageId: 'village-city',
    } as Actor,
    auditor: {
      uid: 'auditor-001',
      name: '赵审计',
      roles: ['auditor'],
      villageId: 'village-county',
    } as Actor,
    admin: {
      uid: 'admin-001',
      name: '孙管理员',
      roles: ['admin'],
      villageId: 'village-xinglonggou',
    } as Actor,
  }

  return { store, gateway, clock, ids, actors }
}

const bootState = loadPersisted()
let world = createWorld(bootState)
let evidenceStore: EvidenceRecord[] = bootState?.evidence ?? []
let stationAttempts: StationAttemptRecord[] = bootState?.stationAttempts ?? []

function persist() {
  const data: PersistedState = {
    produces: [...world.store.produces.values()],
    batches: [...world.store.batches.values()],
    bookings: [...world.store.bookings.values()],
    alerts: [...world.store.alerts.values()],
    audit: world.store.audit,
    evidence: evidenceStore,
    stationAttempts,
  }
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2))
}
const app = express()
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (req.method === 'OPTIONS') {
    res.sendStatus(204)
    return
  }
  next()
})
app.use(express.json())

interface Client {
  res: express.Response
}
const clients = new Set<Client>()

function snapshot() {
  return {
    produces: [...world.store.produces.values()],
    batches: [...world.store.batches.values()],
    bookings: [...world.store.bookings.values()],
    alerts: [...world.store.alerts.values()],
    audit: world.store.audit.slice(-80),
    stats: {
      produces: world.store.produces.size,
      batches: world.store.batches.size,
      bookings: world.store.bookings.size,
      alerts: world.store.alerts.size,
      audit: world.store.audit.length,
    },
    ai: {
      deepseekConfigured: deepSeekConfigured(),
      model: process.env.DEEPSEEK_MODEL ?? 'deepseek-chat',
    },
    alertRules: ALERT_RULE_PACK,
    stations: STATION_MANIFEST.stations,
    stationManifestVersion: STATION_MANIFEST.version,
    evidence: evidenceStore.slice(-200),
    stationAttempts: stationAttempts.slice(-100),
  }
}

function broadcast(event: string, data: unknown) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const client of clients) {
    client.res.write(payload)
  }
}

function broadcastState() {
  broadcast('state', snapshot())
}

function recordAudit(
  type: string,
  payload: Readonly<Record<string, unknown>>,
  actorUid = 'station-gateway'
) {
  const event = {
    id: crypto.randomUUID(),
    type,
    occurredAt: new Date().toISOString(),
    actorUid,
    payload,
  }
  world.store.audit.push(event)
  persist()
  broadcast('audit', event)
  broadcastState()
}

function hasValue(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false
  if (Array.isArray(value)) return value.length > 0
  return true
}

function buildEvidenceBundle(produceId: string, stationId: string): SignedEvidenceBundle | null {
  const produce = [...world.store.produces.values()].find((item) => item.id === produceId)
  const station = STATION_MANIFEST.stations.find(
    (item) => item.id === stationId
  ) as StationContract | undefined
  if (!produce || !station) return null
  const batch = [...world.store.batches.values()].find((item) => item.produceId === produce.id)
  const booking = batch
    ? [...world.store.bookings.values()].find((item) => item.batchId === batch.id)
    : undefined
  const suggestion = [...world.store.audit]
    .reverse()
    .find(
      (event) =>
        event.type === 'review.suggested' &&
        event.payload &&
        event.payload.produceId === produce.id
    )
  const evidence = evidenceStore.filter((item) => item.produceId === produce.id)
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
    evidenceRefs: evidence.map((item) => item.evidenceId),
  }
  const nowIso = new Date().toISOString()
  const score = scoreEvidence({
    station,
    payload,
    evidence,
    nowIso,
  })
  const required = station.requires || []
  const optional = station.optional || []
  const bundle: EvidenceBundle = {
    version: STATION_MANIFEST.version,
    stationId: station.id,
    stationName: station.name,
    produceId: produce.id,
    exportedAt: nowIso,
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
      optional,
      satisfied: required.filter((item) => !score.missingCritical.includes(item)),
      missing: score.missingCritical,
    },
    evidence: evidence.map((item) => ({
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

function sendResult(
  res: express.Response,
  result: { ok: true; value: unknown } | { ok: false; error: unknown }
) {
  if (!result.ok) {
    res.status(400).json({ ok: false, error: result.error })
    return
  }
  res.json({ ok: true, data: result.value })
}

async function runAction<T>(
  fn: () => Promise<
    { ok: true; value: T } | { ok: false; error: unknown }
  >
) {
  const before = world.store.audit.length
  const result = await fn()
  const events = world.store.audit.slice(before)
  for (const event of events) broadcast('audit', event)
  persist()
  broadcastState()
  return result
}

app.get('/api/state', (_req, res) => {
  res.json(snapshot())
})

app.get('/api/stations', (_req, res) => {
  res.json(STATION_MANIFEST)
})

app.get('/api/evidence', (req, res) => {
  const produceId = typeof req.query.produceId === 'string' ? req.query.produceId : ''
  res.json({
    ok: true,
    data: produceId
      ? evidenceStore.filter((item) => item.produceId === produceId)
      : evidenceStore,
  })
})

app.post('/api/evidence', (req, res) => {
  const body = req.body || {}
  const produceId = String(body.produceId || '').trim()
  const claim = String(body.claim || '').trim()
  const issuer = String(body.issuer || '').trim()
  const expiresAt = String(body.expiresAt || '').trim()
  const digest = String(body.digest || '').trim()
  if (!produceId || !claim || !issuer || !expiresAt || !digest) {
    res.status(400).json({
      ok: false,
      error: {
        code: 'INPUT_INVALID',
        message: 'produceId / claim / issuer / expiresAt / digest 必填',
      },
    })
    return
  }
  if (!Number.isFinite(Date.parse(expiresAt))) {
    res.status(400).json({
      ok: false,
      error: { code: 'INPUT_INVALID', message: 'expiresAt 必须是合法 ISO 时间' },
    })
    return
  }
  const produce = [...world.store.produces.values()].find((item) => item.id === produceId)
  if (!produce) {
    res.status(404).json({ ok: false, error: { code: 'PRODUCE_NOT_FOUND', message: '货物不存在' } })
    return
  }
  const now = new Date().toISOString()
  const expired = Number.isFinite(Date.parse(expiresAt)) && Date.parse(expiresAt) < Date.now()
  const evidence: EvidenceRecord = {
    id: `ev-${crypto.randomUUID().slice(0, 8)}`,
    produceId,
    claim,
    evidenceId: String(body.evidenceId || `EV-${crypto.randomUUID().slice(0, 6).toUpperCase()}`),
    issuer,
    subjectId: String(body.subjectId || produceId),
    issuedAt: String(body.issuedAt || now),
    expiresAt,
    digest,
    storageRef: body.storageRef ? String(body.storageRef) : undefined,
    status: body.status === 'revoked' ? 'revoked' : expired ? 'expired' : 'valid',
    createdAt: now,
  }
  evidenceStore.push(evidence)
  recordAudit('evidence.added', {
    produceId,
    evidenceId: evidence.evidenceId,
    claim,
    issuer,
    expiresAt,
    status: evidence.status,
  })
  res.status(201).json({ ok: true, data: evidence })
})

app.post('/api/evidence/revoke', (req, res) => {
  const id = String((req.body && (req.body.id || req.body.evidenceId)) || '').trim()
  const evidence = evidenceStore.find((item) => item.id === id)
  if (!evidence) {
    res.status(404).json({ ok: false, error: { code: 'EVIDENCE_NOT_FOUND', message: '证据不存在' } })
    return
  }
  evidence.status = 'revoked'
  recordAudit('evidence.revoked', {
    produceId: evidence.produceId,
    evidenceId: evidence.evidenceId,
  })
  res.json({ ok: true, data: evidence })
})

app.get('/api/produces/:id/evidence-bundle', (req, res) => {
  const stationId = String(req.query.stationId || 'review')
  const bundle = buildEvidenceBundle(req.params.id, stationId)
  if (!bundle) {
    res.status(404).json({
      ok: false,
      error: { code: 'BUNDLE_NOT_FOUND', message: '货物或窗口不存在' },
    })
    return
  }
  res.json({ ok: true, data: bundle })
})

app.post('/api/evidence/verify', (req, res) => {
  const bundle = req.body && req.body.bundle ? req.body.bundle : req.body
  if (!bundle || !bundle.signature) {
    res.status(400).json({
      ok: false,
      error: { code: 'INPUT_INVALID', message: '需要带 signature 的证据包' },
    })
    return
  }
  res.json({
    ok: true,
    data: {
      valid: verifyEvidenceBundle(bundle as SignedEvidenceBundle, EVIDENCE_SIGNING_KEY),
      keyId: EVIDENCE_SIGNING_KEY_ID,
      demoKey: EVIDENCE_SIGNING_DEMO,
    },
  })
})

app.delete('/api/evidence/:id', (req, res) => {
  const before = evidenceStore.length
  const removed = evidenceStore.find((item) => item.id === req.params.id)
  evidenceStore = evidenceStore.filter((item) => item.id !== req.params.id)
  if (evidenceStore.length === before) {
    res.status(404).json({ ok: false, error: { code: 'EVIDENCE_NOT_FOUND', message: '证据不存在' } })
    return
  }
  recordAudit('evidence.removed', {
    produceId: removed?.produceId,
    evidenceId: removed?.evidenceId,
  })
  res.json({ ok: true, data: { removed: true } })
})

const stationReceipts = new Map<string, Record<string, unknown>>()

app.get('/api/stations/:id/requirements', (req, res) => {
  const station = STATION_MANIFEST.stations.find((item) => item.id === req.params.id)
  if (!station) {
    res.status(404).json({ ok: false, error: { code: 'STATION_NOT_FOUND', message: '窗口不存在' } })
    return
  }
  res.json({
    ok: true,
    data: {
      stationId: station.id,
      version: STATION_MANIFEST.version,
      accepts: station.accepts,
      requires: station.requires,
      optional: station.optional,
      rejects: station.rejects,
      next: station.next,
      slaHours: station.slaHours,
      auth: station.auth,
    },
  })
})

app.post('/api/stations/:id/submissions', (req, res) => {
  const station = STATION_MANIFEST.stations.find(
    (item) => item.id === req.params.id
  ) as StationContract | undefined
  if (!station) {
    res.status(404).json({ ok: false, error: { code: 'STATION_NOT_FOUND', message: '窗口不存在' } })
    return
  }
  const idempotencyKey = String(req.body && req.body.idempotencyKey ? req.body.idempotencyKey : '').trim()
  if (!idempotencyKey) {
    res.status(400).json({
      ok: false,
      error: { code: 'INPUT_INVALID', message: '需要 idempotencyKey' },
    })
    return
  }
  const cacheKey = `${station.id}:${idempotencyKey}`
  const existing = stationReceipts.get(cacheKey)
  if (existing) {
    res.json({ ok: true, data: existing })
    return
  }

  const payload =
    req.body && req.body.payload && typeof req.body.payload === 'object'
      ? req.body.payload
      : {}
  const produceId =
    typeof payload.produceId === 'string' ? payload.produceId : ''
  const attachedEvidence = evidenceStore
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
  const providedRefs = Array.isArray(payload.evidenceRefs)
    ? payload.evidenceRefs
    : []
  const submissionPayload = {
    ...payload,
    evidenceRefs: providedRefs.length ? providedRefs : attachedEvidence,
  }
  const receiptId = `receipt-${crypto.randomUUID().slice(0, 8)}`
  const nowIso = new Date().toISOString()
  const result = validateStationSubmission({
    station,
    payload: submissionPayload,
    receiptId,
    nowIso,
  })

  if (!result.accepted) {
    stationAttempts.push({
      id: `attempt-${crypto.randomUUID().slice(0, 8)}`,
      stationId: station.id,
      produceId,
      status: 'rejected',
      code: result.code,
      message: result.message,
      missing: result.missing,
      next: result.next,
      receiptId: undefined,
      idempotencyKey,
      createdAt: nowIso,
    })
    recordAudit('station.rejected', {
      stationId: station.id,
      stationName: station.name,
      idempotencyKey,
      code: result.code,
      missing: result.missing,
      next: result.next,
    })
    res.status(422).json({
      ok: false,
      error: {
        code: result.code,
        message: result.message,
        missing: result.missing,
        next: result.next,
        retryable: result.retryable,
      },
    })
    return
  }

  const acceptedAt = new Date().toISOString()
  const slaHours = typeof station.slaHours === 'number' ? station.slaHours : 24
  const receipt = {
    receiptId,
    stationId: station.id,
    stationName: station.name,
    status: 'accepted',
    acceptedAt,
    slaDueAt: new Date(Date.parse(acceptedAt) + slaHours * 3600 * 1000).toISOString(),
    next: result.next,
    missing: [],
  }
  stationReceipts.set(cacheKey, receipt)
  stationAttempts.push({
    id: `attempt-${crypto.randomUUID().slice(0, 8)}`,
    stationId: station.id,
    produceId,
    status: 'accepted',
    code: undefined,
    message: undefined,
    missing: [],
    next: result.next,
    receiptId,
    idempotencyKey,
    createdAt: acceptedAt,
  })
  recordAudit('station.accepted', {
    stationId: station.id,
    stationName: station.name,
    receiptId,
    idempotencyKey,
    next: result.next,
  })
  res.status(201).json({ ok: true, data: receipt })
})

app.get('/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()
  const client: Client = { res }
  clients.add(client)
  res.write(`event: state\ndata: ${JSON.stringify(snapshot())}\n\n`)
  req.on('close', () => {
    clients.delete(client)
  })
})

app.post('/api/farmer/submit', async (req, res, next) => {
  try {
    const result = await runAction(() =>
      world.gateway.invoke(world.actors.farmer, 'produce.submit', req.body)
    )
    sendResult(res, result)
  } catch (error) {
    next(error)
  }
})

app.post('/api/keeper/review', async (req, res, next) => {
  try {
    const result = await runAction(() =>
      world.gateway.invoke(world.actors.keeper, 'produce.review', req.body)
    )
    sendResult(res, result)
  } catch (error) {
    next(error)
  }
})

app.post('/api/keeper/review-ai', async (req, res, next) => {
  try {
    const produceId = String(req.body?.produceId ?? '')
    const produce = world.store.produces.get(produceId)
    if (!produce) {
      res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: '蔬菜批次不存在' } })
      return
    }
    if (produce.status !== 'submitted') {
      res.status(400).json({ ok: false, error: { code: 'INVALID_STATUS', message: '只对待审批次给建议' } })
      return
    }

    const suggestion = await reviewProduceWithDeepSeek(produce)
    const auditEvent = {
      id: world.ids.next('audit'),
      type: 'review.suggested',
      occurredAt: world.clock.nowIso(),
      actorUid: world.actors.keeper.uid,
      payload: {
        produceId: produce.id,
        recommendation: suggestion.recommendation,
        agentId:
          suggestion.source === 'deepseek' ? 'deepseek-review-agent' : 'rule-review-agent',
        source: suggestion.source,
        confidence: suggestion.confidence,
        summary: suggestion.summary,
        approveReasons: suggestion.approveReasons,
        rejectReasons: suggestion.rejectReasons,
      },
    }
    world.store.audit.push(auditEvent)
    broadcast('audit', auditEvent)
    persist()
    broadcastState()
    res.json({ ok: true, data: suggestion })
  } catch (error) {
    next(error)
  }
})

app.post('/api/keeper/batch', async (req, res, next) => {
  try {
    const produceId = String(req.body?.produceId ?? '')
    const produce = world.store.produces.get(produceId)
    const productName =
      String(req.body?.productName ?? '') || produce?.vegetableName || '时令蔬菜'
    const result = await runAction(() =>
      world.gateway.invoke(world.actors.keeper, 'batch.create', {
        produceId,
        productName,
      })
    )
    sendResult(res, result)
  } catch (error) {
    next(error)
  }
})

app.post('/api/consumer/trace', async (req, res, next) => {
  try {
    const result = await runAction(() =>
      world.gateway.invoke(world.actors.consumer, 'trace.query', req.body)
    )
    sendResult(res, result)
  } catch (error) {
    next(error)
  }
})

app.post('/api/consumer/buy', async (req, res, next) => {
  try {
    const result = await runAction(() =>
      world.gateway.invoke(world.actors.consumer, 'booking.create', req.body)
    )
    sendResult(res, result)
  } catch (error) {
    next(error)
  }
})

app.post('/api/keeper/dispatch-ai', async (req, res, next) => {
  try {
    const bookingId = String(req.body?.bookingId ?? '')
    const result = await runAction(() =>
      runDispatcher(world.actors.keeper, bookingId, world.gateway)
    )
    sendResult(res, result)
  } catch (error) {
    next(error)
  }
})

app.post('/api/keeper/assign', async (req, res, next) => {
  try {
    const result = await runAction(() =>
      world.gateway.invoke(world.actors.keeper, 'dispatch.assign', req.body)
    )
    sendResult(res, result)
  } catch (error) {
    next(error)
  }
})

app.post('/api/admin/scan', async (req, res, next) => {
  try {
    const asOf =
      typeof req.body?.asOf === 'string' ? req.body.asOf : undefined
    const result = await runAction(() =>
      runAlertSentinel(world.actors.admin, world.gateway, asOf)
    )
    sendResult(res, result)
  } catch (error) {
    next(error)
  }
})

app.post('/api/auditor/ack', async (req, res, next) => {
  try {
    const result = await runAction(() =>
      world.gateway.invoke(world.actors.auditor, 'alert.ack', req.body)
    )
    sendResult(res, result)
  } catch (error) {
    next(error)
  }
})

app.post('/api/worker/drain', (_req, res) => {
  res.json({
    ok: true,
    data: {
      drained: 0,
      note: '本地模式使用进程内 SSE；CloudBase 模式使用 PostgreSQL 事件队列',
    },
  })
})

app.post('/api/reset', (_req, res) => {
  world = createWorld()
  evidenceStore = []
  stationAttempts = []
  stationReceipts.clear()
  persist()
  broadcastState()
  res.json({ ok: true })
})

app.use(express.static(path.join(__dirname, 'public')))

app.use(
  (
    error: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    res.status(500).json({ ok: false, error: { code: 'SERVER_ERROR', message: error.message } })
  }
)

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Live console: http://127.0.0.1:${PORT}`)
  console.log(
    deepSeekConfigured()
      ? 'DeepSeek: configured'
      : 'DeepSeek: not configured (fallback to rules)'
  )
})
