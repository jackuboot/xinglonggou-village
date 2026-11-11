import { describe, expect, it } from 'vitest'
import {
  validateStationSubmission,
  type StationContract,
} from '../src/application/station-contract'

const station: StationContract = {
  id: 'review',
  name: '审核站',
  requires: ['produceId', 'aiSuggestion'],
  optional: ['evidenceRefs'],
  next: ['warehouse', 'inspection'],
  slaHours: 8,
}

const nowIso = '2026-11-03T09:00:00Z'

describe('窗口受理契约', () => {
  it('材料齐全时受理并返回回执', () => {
    const result = validateStationSubmission({
      station,
      payload: {
        produceId: 'produce-1',
        aiSuggestion: 'approve',
        evidenceRefs: [],
      },
      receiptId: 'receipt-1',
      nowIso,
    })
    expect(result.accepted).toBe(true)
    expect(result.receiptId).toBe('receipt-1')
    expect(result.next).toEqual(['warehouse', 'inspection'])
    expect(result.missing).toEqual([])
  })

  it('一次性返回全部缺口，而不是只报第一个', () => {
    const result = validateStationSubmission({
      station,
      payload: {},
      receiptId: 'receipt-2',
      nowIso,
    })
    expect(result.accepted).toBe(false)
    expect(result.code).toBe('MISSING_EVIDENCE')
    expect(result.missing.map((item) => item.item)).toEqual([
      'produceId',
      'aiSuggestion',
    ])
    expect(result.missing.every((item) => item.howTo.length > 0)).toBe(true)
    expect(result.next).toEqual(['warehouse', 'inspection'])
    expect(result.retryable).toBe(true)
  })

  it('证据过期时拒绝，并保留可恢复路径', () => {
    const result = validateStationSubmission({
      station,
      payload: {
        produceId: 'produce-1',
        aiSuggestion: 'approve',
        evidenceRefs: [
          {
            evidenceId: 'ev-1',
            issuer: 'lab',
            expiresAt: '2026-10-01T00:00:00Z',
            digest: 'sha256:abc',
          },
        ],
      },
      receiptId: 'receipt-3',
      nowIso,
    })
    expect(result.accepted).toBe(false)
    expect(result.code).toBe('EVIDENCE_EXPIRED')
    expect(result.missing[0]?.reason).toBe('expired')
    expect(result.retryable).toBe(true)
  })

  it('缺 optional 不影响受理', () => {
    const result = validateStationSubmission({
      station,
      payload: { produceId: 'produce-1', aiSuggestion: 'reject' },
      receiptId: 'receipt-4',
      nowIso,
    })
    expect(result.accepted).toBe(true)
  })

  it('证据引用字段不全时给出具体缺口', () => {
    const result = validateStationSubmission({
      station,
      payload: {
        produceId: 'produce-1',
        aiSuggestion: 'approve',
        evidenceRefs: [{ evidenceId: 'ev-1' }],
      },
      receiptId: 'receipt-5',
      nowIso,
    })
    expect(result.accepted).toBe(false)
    expect(result.code).toBe('MISSING_EVIDENCE')
    expect(result.missing.some((item) => item.item === 'evidenceRefs[0].issuer')).toBe(true)
    expect(result.missing.some((item) => item.item === 'evidenceRefs[0].digest')).toBe(true)
  })
})
