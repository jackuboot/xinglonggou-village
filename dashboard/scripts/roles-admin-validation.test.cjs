const test = require('node:test')
const assert = require('node:assert/strict')
const { GRANTABLE_ROLES, toGrantableRoles, toVillageId } = require('../cloudfunctions/roles-admin/validation')

test('角色过滤：只保留可授权角色并按固定顺序', () => {
  assert.deepEqual(toGrantableRoles(['admin', 'consumer', 'farmer', 'unknown', 'keeper']), ['farmer', 'keeper', 'admin'])
  assert.deepEqual(toGrantableRoles('farmer'), [])
  assert.deepEqual(toGrantableRoles(null), [])
  assert.equal(GRANTABLE_ROLES.includes('consumer'), false)
})

test('村属解析：接受合法格式并去空格', () => {
  assert.deepEqual(toVillageId('village-xinglonggou'), { ok: true, value: 'village-xinglonggou' })
  assert.deepEqual(toVillageId('  village-other  '), { ok: true, value: 'village-other' })
  assert.deepEqual(toVillageId('village-123'), { ok: true, value: 'village-123' })
})

test('村属解析：空值表示未提供', () => {
  assert.deepEqual(toVillageId(''), { ok: true, value: '' })
  assert.deepEqual(toVillageId(undefined), { ok: true, value: '' })
  assert.deepEqual(toVillageId(null), { ok: true, value: '' })
})

test('村属解析：拒绝非法格式', () => {
  for (const bad of ['x', 'village_unknown', 'Bad ID!', '村庄一']) {
    const result = toVillageId(bad)
    assert.equal(result.ok, false, bad)
    assert.equal(result.value, '')
    assert.match(result.error, /格式/)
  }
})
