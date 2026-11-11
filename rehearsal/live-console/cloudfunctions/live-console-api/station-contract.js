/**
 * 窗口受理契约（JS 版，与 five-role-loop/src/application/station-contract.ts 保持同一语义）。
 * 只做资格/材料/一次性告知，不做业务裁决。
 */

const HOW_TO = {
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
  evidenceRefs: '补充证据引用（签发方 / 有效期 / 摘要）',
}

function hasValue(value) {
  if (value === undefined || value === null || value === '') return false
  if (Array.isArray(value)) return value.length > 0
  return true
}

function howTo(item) {
  const key = item.replace(/^evidenceRefs\[\d+\]\.?/, 'evidenceRefs')
  return HOW_TO[key] || `补充 ${item}`
}

function readEvidenceRefs(payload) {
  return Array.isArray(payload.evidenceRefs) ? payload.evidenceRefs : []
}

function validateStationSubmission(input) {
  const { station, payload, receiptId, nowIso } = input
  const missing = []

  for (const item of station.requires || []) {
    if (!hasValue(payload[item])) {
      missing.push({ item, reason: 'required', howTo: howTo(item) })
    }
  }

  let expired = false
  readEvidenceRefs(payload).forEach((ref, index) => {
    for (const field of ['evidenceId', 'issuer', 'expiresAt', 'digest']) {
      if (!hasValue(ref[field])) {
        missing.push({
          item: `evidenceRefs[${index}].${field}`,
          reason: 'invalid_ref',
          howTo: howTo(`evidenceRefs[${index}].${field}`),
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
        howTo: '重新向签发方核验或补办证据',
      })
    }
  })

  if (missing.length) {
    return {
      accepted: false,
      code: expired ? 'EVIDENCE_EXPIRED' : 'MISSING_EVIDENCE',
      message: expired ? '证据已过期或撤销' : '材料不齐',
      missing,
      next: station.next || [],
      retryable: true,
    }
  }

  return {
    accepted: true,
    receiptId,
    missing: [],
    next: station.next || [],
    retryable: false,
  }
}

module.exports = { validateStationSubmission }
