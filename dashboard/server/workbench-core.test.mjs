/**
 * 业务函数层单测：幂等键作用域与并发/重复调用下的库存与审计一致性。
 *
 * 说明：函数层是同步执行（Node 单线程），不存在真正的时间片交错；
 * 这里的“并发”指同一事件循环内批量/重复调用，验证检查与扣减不重复生效。
 * 真正的跨请求并发仍由浏览器 E2E（e2e:browser-concurrency）覆盖。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorkbench, USERS } from './workbench-core.mjs'
import { createJsonRepository, createMemoryRepository } from './workbench-repository.mjs'

const FARMER = USERS['dev-local']
const CONSUMER = USERS['dev-consumer']

function makeWorkbench() {
  return createWorkbench({ repository: createMemoryRepository() })
}

function approveAndBatch(wb, stockKg, actor = FARMER) {
  wb.act('keeper.review', { id: 'G-1001', decision: 'approve' }, actor)
  return wb.act('keeper.batch', { id: 'G-1001', pricePerKg: 3.6, stockKg }, actor).data
}

function orderPayload(batchId, key, quantityKg = 1) {
  return { batchId, quantityKg, idempotencyKey: key }
}

test('同一幂等键重复提交只生成一条货物与一条审计', () => {
  const wb = makeWorkbench()
  const payload = {
    type: 'produce',
    name: 'E2E黄瓜',
    quantityKg: 20,
    harvestDate: '2026-12-07',
    idempotencyKey: 'k-submit',
  }
  const first = wb.act('farmer.submit', payload, FARMER)
  const second = wb.act('farmer.submit', payload, FARMER)

  assert.equal(second.data.id, first.data.id)
  const state = wb.getState()
  assert.equal(state.goods.filter((item) => item.name === 'E2E黄瓜').length, 1)
  assert.equal(state.goods.length, 3)
  assert.equal(state.audit.filter((item) => item.type === 'goods.submitted' && item.targetId === first.data.id).length, 1)
})

test('同一幂等键复用于不同动作时互不影响', () => {
  const wb = makeWorkbench()
  wb.act('keeper.review', { id: 'G-1001', decision: 'approve', idempotencyKey: 'shared' }, FARMER)
  wb.act('keeper.batch', { id: 'G-1001', pricePerKg: 3.6, stockKg: 3, idempotencyKey: 'shared' }, FARMER)

  assert.equal(wb.getState().batches.length, 1)
})

test('同一幂等键在不同身份下各自生效', () => {
  const wb = makeWorkbench()
  const batch = approveAndBatch(wb, 5)

  wb.act('consumer.order', orderPayload(batch.id, 'same-key'), CONSUMER)
  wb.act('consumer.order', orderPayload(batch.id, 'same-key'), FARMER)

  const state = wb.getState()
  assert.equal(state.orders.length, 2)
  assert.equal(state.batches[0].stockKg, 3)
})

test('不带幂等键时重复提交会重复写入', () => {
  const wb = makeWorkbench()
  const payload = { type: 'produce', name: '无键黄瓜', quantityKg: 2, harvestDate: '2026-12-07' }

  wb.act('farmer.submit', payload, FARMER)
  wb.act('farmer.submit', payload, FARMER)

  assert.equal(wb.getState().goods.filter((item) => item.name === '无键黄瓜').length, 2)
})

test('不同幂等键批量抢库存：成功数不超过库存且不为负', async () => {
  const wb = makeWorkbench()
  const batch = approveAndBatch(wb, 5)

  const outcomes = await Promise.all(
    Array.from({ length: 10 }, (_, index) => Promise.resolve()
      .then(() => wb.act('consumer.order', orderPayload(batch.id, `race-${index}`), CONSUMER))
      .then((data) => ({ ok: true, data }), (error) => ({ ok: false, code: error.code })))
  )

  const succeeded = outcomes.filter((item) => item.ok)
  const failed = outcomes.filter((item) => !item.ok)
  const state = wb.getState()
  const sold = state.batches.find((item) => item.id === batch.id)

  assert.equal(succeeded.length, 5)
  assert.equal(failed.length, 5)
  assert.ok(failed.every((item) => ['STOCK_INSUFFICIENT', 'BATCH_UNAVAILABLE'].includes(item.code)))
  assert.equal(state.orders.length, 5)
  assert.equal(sold.stockKg, 0)
  assert.equal(sold.status, 'sold_out')
})

test('同一幂等键批量重复下单只扣一次库存', async () => {
  const wb = makeWorkbench()
  const batch = approveAndBatch(wb, 1)

  const outcomes = await Promise.all(
    Array.from({ length: 10 }, () => Promise.resolve()
      .then(() => wb.act('consumer.order', orderPayload(batch.id, 'double-click'), CONSUMER)))
  )

  assert.ok(outcomes.every((item) => item.ok))
  const ids = new Set(outcomes.map((item) => item.data.id))
  const state = wb.getState()
  assert.equal(ids.size, 1)
  assert.equal(state.orders.length, 1)
  assert.equal(state.batches[0].stockKg, 0)
  assert.equal(state.batches[0].status, 'sold_out')
})

test('重复审核同一键只写一次通过审计', () => {
  const wb = makeWorkbench()
  const payload = { id: 'G-1001', decision: 'approve', idempotencyKey: 'review-once' }

  const first = wb.act('keeper.review', payload, FARMER)
  const second = wb.act('keeper.review', payload, FARMER)

  assert.equal(second.data.status, 'approved')
  assert.equal(wb.getState().audit.filter((item) => item.type === 'goods.approved' && item.targetId === first.data.id).length, 1)
  assert.equal(wb.getState().goods.find((item) => item.id === 'G-1001').status, 'approved')
})

test('重复上架同一键只创建一个批次', () => {
  const wb = makeWorkbench()
  wb.act('keeper.review', { id: 'G-1001', decision: 'approve' }, FARMER)
  const payload = { id: 'G-1001', pricePerKg: 3.6, stockKg: 5, idempotencyKey: 'batch-once' }

  const first = wb.act('keeper.batch', payload, FARMER)
  const second = wb.act('keeper.batch', payload, FARMER)

  assert.equal(second.data.id, first.data.id)
  assert.equal(wb.getState().batches.length, 1)
  assert.equal(wb.getState().audit.filter((item) => item.type === 'batch.created').length, 1)
})

test('同一键不同负载返回首次结果，不覆盖已写入数据', () => {
  const wb = makeWorkbench()
  const first = wb.act('farmer.submit', { name: '首次黄瓜', quantityKg: 1, idempotencyKey: 'payload-scope' }, FARMER)
  const second = wb.act('farmer.submit', { name: '第二次黄瓜', quantityKg: 9, idempotencyKey: 'payload-scope' }, FARMER)

  assert.equal(second.data.id, first.data.id)
  assert.equal(second.data.name, '首次黄瓜')
  assert.equal(wb.getState().goods.filter((item) => item.name === '第二次黄瓜').length, 0)
})

test('幂等缓存保存结果快照，不被后续状态变更污染', () => {
  const wb = makeWorkbench()
  const submitted = wb.act('farmer.submit', { name: '快照黄瓜', quantityKg: 3, idempotencyKey: 'snapshot' }, FARMER)
  wb.act('keeper.review', { id: submitted.data.id, decision: 'approve' }, FARMER)

  const replay = wb.act('farmer.submit', { name: '快照黄瓜', quantityKg: 3, idempotencyKey: 'snapshot' }, FARMER)
  assert.equal(replay.data.status, 'submitted')
  assert.equal(wb.getState().goods.find((item) => item.id === submitted.data.id).status, 'approved')
})

test('旧数据文件序号过低时自动抬升，避免新 ID 撞车', () => {
  const dir = mkdtempSync(join(tmpdir(), 'workbench-legacy-'))
  const dataFile = join(dir, 'data.json')
  try {
    writeFileSync(dataFile, JSON.stringify({
      seq: 1000,
      goods: [
        { id: 'G-1001', villageId: 'village-xinglonggou' },
        { id: 'G-1002', villageId: 'village-other' },
      ],
      batches: [],
      orders: [],
      audit: [{ id: 'A-1001', type: 'goods.submitted', targetId: 'G-1001' }],
    }), 'utf8')

    const wb = createWorkbench({ repository: createJsonRepository({ dataFile }) })
    const created = wb.act('farmer.submit', { name: '迁移黄瓜', quantityKg: 1 }, FARMER)

    assert.equal(created.data.id, 'G-1003')
    const state = wb.getState()
    assert.equal(new Set(state.goods.map((item) => item.id)).size, state.goods.length)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('幂等缓存跨实例恢复（持久化文件）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'workbench-core-'))
  const dataFile = join(dir, 'data.json')
  try {
    const payload = { name: '持久化黄瓜', quantityKg: 4, idempotencyKey: 'persist-key' }
    const firstWorkbench = createWorkbench({ repository: createJsonRepository({ dataFile }) })
    const first = firstWorkbench.act('farmer.submit', payload, FARMER)

    const secondWorkbench = createWorkbench({ repository: createJsonRepository({ dataFile }) })
    const replay = secondWorkbench.act('farmer.submit', payload, FARMER)

    assert.equal(replay.data.id, first.data.id)
    assert.equal(secondWorkbench.getState().goods.filter((item) => item.name === '持久化黄瓜').length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
