/**
 * 仓储契约测试：同一组断言分别跑内存仓储与 JSON 仓储。
 * 目的：核心换 PostgreSQL 仓储时，先满足这份契约再谈接云。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJsonRepository, createMemoryRepository } from './workbench-repository.mjs'

function open(kind) {
  if (kind === 'memory') {
    return { repo: createMemoryRepository(), close() {} }
  }
  const dir = mkdtempSync(join(tmpdir(), 'workbench-repo-'))
  return {
    repo: createJsonRepository({ dataFile: join(dir, 'data.json') }),
    close: () => rmSync(dir, { recursive: true, force: true }),
  }
}

for (const kind of ['memory', 'json']) {
  const label = kind === 'memory' ? '内存仓储' : 'JSON 仓储'

  test(`${label}：货物/批次/订单可插入、查找、更新`, () => {
    const { repo, close } = open(kind)
    try {
      const good = { id: repo.nextId('G'), name: '契约黄瓜', status: 'submitted' }
      repo.insertGoods(good)
      assert.equal(repo.findGoods(good.id).name, '契约黄瓜')

      good.status = 'approved'
      repo.updateGoods(good)
      assert.equal(repo.findGoods(good.id).status, 'approved')
      assert.equal(repo.listGoods()[0].id, good.id)

      const batch = { id: repo.nextId('B'), goodsId: good.id, stockKg: 2, status: 'available' }
      repo.insertBatch(batch)
      assert.equal(repo.findBatch(batch.id).stockKg, 2)
      assert.equal(repo.hasBatchForGoods(good.id), true)

      batch.stockKg = 0
      batch.status = 'sold_out'
      repo.updateBatch(batch)
      assert.equal(repo.findBatch(batch.id).status, 'sold_out')

      const order = { id: repo.nextId('O'), batchId: batch.id }
      repo.insertOrder(order)
      assert.equal(repo.listOrders()[0].id, order.id)

      const snapshot = repo.snapshot()
      assert.equal(snapshot.goods[0].id, good.id)
      assert.ok(Number.isInteger(snapshot.seq))
    } finally {
      close()
    }
  })

  test(`${label}：事务抛错后回滚，不留下半条数据`, () => {
    const { repo, close } = open(kind)
    try {
      assert.throws(() => repo.transaction(() => {
        repo.insertGoods({ id: 'G-ROLLBACK', name: '半条黄瓜' })
        throw new Error('boom')
      }), /boom/)
      assert.equal(repo.findGoods('G-ROLLBACK'), undefined)
      assert.equal(repo.listGoods().length, 2)
    } finally {
      close()
    }
  })

  test(`${label}：同键只执行一次，返回结果快照`, () => {
    const { repo, close } = open(kind)
    try {
      let calls = 0
      const first = repo.idempotent('action:uid:key', () => {
        calls += 1
        return { ok: true, data: { id: 'X' } }
      })
      const second = repo.idempotent('action:uid:key', () => {
        calls += 1
        return { ok: true, data: { id: 'Y' } }
      })
      second.data.id = '被外部修改'
      const third = repo.idempotent('action:uid:key', () => {
        calls += 1
        return { ok: true, data: { id: 'Z' } }
      })

      assert.equal(calls, 1)
      assert.equal(first.data.id, 'X')
      assert.equal(third.data.id, 'X')
    } finally {
      close()
    }
  })

  test(`${label}：审计按上限截断且最新在前`, () => {
    const { repo, close } = open(kind)
    try {
      for (let i = 0; i < 205; i += 1) repo.appendAudit({ id: `E-${i}`, type: 'test' })
      const audit = repo.listAudit()
      assert.equal(audit.length, 200)
      assert.equal(audit[0].id, 'E-204')
    } finally {
      close()
    }
  })

  test(`${label}：reset 恢复种子`, () => {
    const { repo, close } = open(kind)
    try {
      repo.insertGoods({ id: 'G-TEMP', name: '临时黄瓜' })
      repo.insertOrder({ id: 'O-TEMP' })
      repo.reset()

      const snapshot = repo.snapshot()
      assert.equal(snapshot.goods.length, 2)
      assert.equal(snapshot.orders.length, 0)
      assert.equal(snapshot.seq, 1002)
      assert.equal(snapshot.idempotency && Object.keys(snapshot.idempotency).length, 0)
    } finally {
      close()
    }
  })
}

test('JSON 仓储：写入后可被新实例读回', () => {
  const dir = mkdtempSync(join(tmpdir(), 'workbench-repo-reload-'))
  const dataFile = join(dir, 'data.json')
  try {
    const first = createJsonRepository({ dataFile })
    first.insertGoods({ id: 'G-PERSIST', name: '持久化黄瓜' })

    const second = createJsonRepository({ dataFile })
    assert.equal(second.findGoods('G-PERSIST').name, '持久化黄瓜')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
