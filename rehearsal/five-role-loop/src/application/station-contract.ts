/**
 * 窗口受理契约：只做“资格/材料/一次性告知”，不做业务裁决。
 * 纯函数，便于本地服务、云端函数和测试共用同一套语义。
 */

export interface StationContract {
  readonly id: string
  readonly name: string
  readonly requires: readonly string[]
  readonly optional?: readonly string[]
  readonly rejects?: readonly string[]
  readonly next?: readonly string[]
  readonly slaHours?: number
  readonly humanGate?: boolean
}

export interface EvidenceRef {
  readonly evidenceId?: string
  readonly claim?: string
  readonly issuer?: string
  readonly subjectId?: string
  readonly issuedAt?: string
  readonly expiresAt?: string
  readonly digest?: string
  readonly status?: 'valid' | 'revoked' | 'expired' | string
}

export interface StationMissing {
  readonly item: string
  readonly reason: 'required' | 'invalid_ref' | 'expired'
  readonly howTo: string
}

export interface StationSubmissionInput {
  readonly station: StationContract
  readonly payload: Readonly<Record<string, unknown>>
  readonly receiptId: string
  readonly nowIso: string
}

export interface StationSubmissionResult {
  readonly accepted: boolean
  readonly receiptId?: string
  readonly code?: 'MISSING_EVIDENCE' | 'EVIDENCE_EXPIRED' | 'CAPABILITY_MISMATCH'
  readonly message?: string
  readonly missing: readonly StationMissing[]
  readonly next: readonly string[]
  readonly retryable: boolean
}

const HOW_TO: Record<string, string> = {
  produceId: '先选择或提交一件货物',
  vegetableName: '填写蔬菜名称',
  quantityKg: '填写申报数量',
  harvestDate: '填写采收日期',
  aiSuggestion: '先在审核站生成 AI 建议',
  quantityPhoto: '拍摄秤面或数量照片',
  qualityReport: '由检测机构出具质检报告',
  inboundOrder: '先在入库站生成入库单',
  weightKg: '在入库站完成称重',
  batchId: '先创建上架批次',
  price: '先完成定价',
  consumerId: '消费者登录并下单',
  bookingId: '先创建订单 / 预约',
  assigneeUid: '选择本村入库员',
  eventId: '先产生一条审计事件',
  source: '填写事件来源',
  evidenceRefs: '补充证据引用（签发方 / 有效期 / 摘要）'
}

function hasValue(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false
  if (Array.isArray(value)) return value.length > 0
  return true
}

function howTo(item: string): string {
  const key = item.replace(/^evidenceRefs\[\d+\]\.?/, 'evidenceRefs')
  return HOW_TO[key] ?? `补充 ${item}`
}

function readEvidenceRefs(payload: Readonly<Record<string, unknown>>): EvidenceRef[] {
  const refs = payload.evidenceRefs
  return Array.isArray(refs) ? (refs as EvidenceRef[]) : []
}

/**
 * 一次性校验全部必需字段和证据引用；返回全部缺口，而不是只返回第一个。
 */
export function validateStationSubmission(
  input: StationSubmissionInput
): StationSubmissionResult {
  const { station, payload, receiptId, nowIso } = input
  const missing: StationMissing[] = []

  for (const item of station.requires) {
    if (!hasValue(payload[item])) {
      missing.push({ item, reason: 'required', howTo: howTo(item) })
    }
  }

  let expired = false
  const refs = readEvidenceRefs(payload)
  refs.forEach((ref, index) => {
    for (const field of ['evidenceId', 'issuer', 'expiresAt', 'digest'] as const) {
      if (!hasValue(ref[field])) {
        missing.push({
          item: `evidenceRefs[${index}].${field}`,
          reason: 'invalid_ref',
          howTo: howTo(`evidenceRefs[${index}].${field}`)
        })
      }
    }
    const expiresAt = typeof ref.expiresAt === 'string' ? Date.parse(ref.expiresAt) : NaN
    const now = Date.parse(nowIso)
    if (
      ref.status === 'revoked' ||
      ref.status === 'expired' ||
      (Number.isFinite(expiresAt) && Number.isFinite(now) && expiresAt < now)
    ) {
      expired = true
      missing.push({
        item: `evidenceRefs[${index}]`,
        reason: 'expired',
        howTo: '重新向签发方核验或补办证据'
      })
    }
  })

  if (missing.length) {
    return {
      accepted: false,
      code: expired ? 'EVIDENCE_EXPIRED' : 'MISSING_EVIDENCE',
      message: expired ? '证据已过期或撤销' : '材料不齐',
      missing,
      next: station.next ?? [],
      retryable: true
    }
  }

  return {
    accepted: true,
    receiptId,
    missing: [],
    next: station.next ?? [],
    retryable: false
  }
}
