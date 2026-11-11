import { describe, expect, it } from 'vitest'
import {
  scoreEvidence,
  signEvidenceBundle,
  verifyEvidenceBundle,
  type EvidenceBundle,
} from '../src/application/evidence-bundle'
import type { StationContract } from '../src/application/station-contract'

const station: StationContract = {
  id: 'review',
  name: '审核站',
  requires: ['produceId', 'aiSuggestion'],
  optional: ['evidenceRefs'],
  next: ['warehouse', 'inspection'],
  slaHours: 8,
  humanGate: true,
}

const nowIso = '2026-11-03T09:00:00Z'
const payload = {
  produceId: 'produce-1',
  aiSuggestion: 'approve',
  vegetableName: '大白菜',
}

const validRef = {
  evidenceId: 'ev-1',
  claim: 'quality_passed',
  issuer: '县农检站',
  expiresAt: '2027-01-01T00:00:00Z',
  issuedAt: '2026-10-01T00:00:00Z',
  digest: 'sha256:abc',
  status: 'valid' as const,
}

describe('证据覆盖度评分', () => {
  it('材料齐全、证据有效时分数高', () => {
    const result = scoreEvidence({ station, payload, evidence: [validRef], nowIso })
    expect(result.counts.required).toBe(2)
    expect(result.breakdown.coverage).toBe(1)
    expect(result.breakdown.consistency).toBe(1)
    expect(result.breakdown.score).toBeGreaterThan(0.85)
  })

  it('缺必填材料时转人工', () => {
    const result = scoreEvidence({ station, payload: {}, evidence: [], nowIso })
    expect(result.counts.satisfied).toBe(0)
    expect(result.breakdown.coverage).toBe(0)
    expect(result.verdict).toBe('review')
    expect(result.missingCritical).toEqual(['produceId', 'aiSuggestion'])
  })

  it('过期证据降低时效并转人工', () => {
    const result = scoreEvidence({
      station,
      payload,
      evidence: [{ ...validRef, expiresAt: '2026-01-01T00:00:00Z' }],
      nowIso,
    })
    expect(result.counts.expired).toBe(1)
    expect(result.breakdown.freshness).toBe(0)
    expect(result.verdict).toBe('review')
  })

  it('同一主张的有效与失效证据降低一致性', () => {
    const result = scoreEvidence({
      station,
      payload,
      evidence: [validRef, { ...validRef, evidenceId: 'ev-2', expiresAt: '2025-01-01T00:00:00Z' }],
      nowIso,
    })
    expect(result.breakdown.consistency).toBeLessThan(1)
    expect(result.verdict).toBe('review')
  })

  it('人工闸门会被标记', () => {
    const result = scoreEvidence({ station, payload, evidence: [validRef], nowIso })
    expect(result.humanGateRequired).toBe(true)
  })
})

describe('证据包签名', () => {
  const bundle: EvidenceBundle = {
    version: '2026-11-03.1',
    stationId: 'review',
    stationName: '审核站',
    produceId: 'produce-1',
    exportedAt: nowIso,
    subject: { produceId: 'produce-1', vegetableName: '大白菜' },
    checklist: {
      required: ['produceId', 'aiSuggestion'],
      optional: ['evidenceRefs'],
      satisfied: ['produceId', 'aiSuggestion'],
      missing: [],
    },
    evidence: [validRef],
    score: scoreEvidence({ station, payload, evidence: [validRef], nowIso }),
  }

  it('导出后可以验签', () => {
    const signed = signEvidenceBundle(bundle, 'demo-key', 'demo-key-id', true)
    expect(signed.signature.alg).toBe('HMAC-SHA256')
    expect(verifyEvidenceBundle(signed, 'demo-key')).toBe(true)
  })

  it('篡改后验签失败', () => {
    const signed = signEvidenceBundle(bundle, 'demo-key', 'demo-key-id', true)
    const tampered = {
      ...signed,
      subject: { ...signed.subject, vegetableName: '高山云雾茶' },
    }
    expect(verifyEvidenceBundle(tampered, 'demo-key')).toBe(false)
  })

  it('经过 JSON 序列化（丢弃 undefined）后仍可验签', () => {
    const withUndefined = {
      ...bundle,
      evidence: [{ ...validRef, storageRef: undefined }],
    }
    const signed = signEvidenceBundle(withUndefined, 'demo-key', 'demo-key-id', true)
    const serialized = JSON.parse(JSON.stringify(signed))
    expect(verifyEvidenceBundle(serialized, 'demo-key')).toBe(true)
  })
})
