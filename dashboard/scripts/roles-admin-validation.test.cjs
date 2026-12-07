const test = require('node:test')
const assert = require('node:assert/strict')
const { GRANTABLE_ROLES, VILLAGE_IDS, toGrantableRoles, toVillageId } = require('../cloudfunctions/roles-admin/validation')

test('角色过滤：只保留可授权角色并按固定顺序', () => {
  assert.deepEqual(toGrantableRoles(['admin', 'consumer', 'farmer', 'unknown', 'keeper']), ['farmer', 'keeper', 'admin'])
  assert.deepEqual(toGrantableRoles('farmer'), [])
  assert.deepEqual(toGrantableRoles(null), [])
  assert.equal(GRANTABLE_ROLES.includes('consumer'), false)
})

test('村属解析：四个合法 ID 均接受', () => {
  for (const id of VILLAGE_IDS) {
    assert.deepEqual(toVillageId(id), { ok: true, value: id })
  }
})

test('村属解析：空值表示未提供', () => {
  assert.deepEqual(toVillageId(''), { ok: true, value: '' })
  assert.deepEqual(toVillageId(undefined), { ok: true, value: '' })
  assert.deepEqual(toVillageId(null), { ok: true, value: '' })
})

test('村属解析：去空格并拒绝未知 ID', () => {
  assert.deepEqual(toVillageId('  village-other  '), { ok: true, value: 'village-other' })
  const bad = toVillageId('village-unknown')
  assert.equal(bad.ok, false)
  assert.equal(bad.value, '')
  assert.match(bad.error, /村庄/)
})
