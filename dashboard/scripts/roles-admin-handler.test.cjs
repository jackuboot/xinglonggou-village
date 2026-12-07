/**
 * roles-admin 处理器测试：不连 CloudBase，拦截 SDK 与 ExecutePGSql。
 * 验证 me/list/grant 的村属读写、非法村庄拒绝、更新时保留原村属。
 */
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

let users = []
let villages = []
let calls = []
const originalLoad = Module._load

Module._load = function load(request, parent, isMain) {
  if (request === '@cloudbase/node-sdk') {
    return { getCloudbaseContext: (ctx) => ctx || {} }
  }
  if (request === '@cloudbase/manager-node') {
    return {
      init: () => ({
        commonService: () => ({
          call: async ({ Param }) => {
            const sql = String((Param && Param.Sql) || '')
            calls.push(sql)
            if (/FROM public\.villages/i.test(sql)) {
              if (/WHERE id\s*=/i.test(sql)) {
                const match = sql.match(/WHERE id\s*=\s*'([^']+)'/)
                const id = match ? match[1] : ''
                return { Rows: villages.some((v) => v.id === id) ? [JSON.stringify([id])] : [] }
              }
              return { Rows: villages.map((v) => JSON.stringify([v.id, v.name])) }
            }
            if (/FROM public\.user_roles/i.test(sql)) {
              return {
                Rows: users.map((u) => JSON.stringify([
                  u.uid,
                  JSON.stringify(u.roles),
                  u.name,
                  u.villageId,
                  u.updatedAt || '2026-12-07T12:00:00',
                ])),
              }
            }
            return { Rows: [] }
          },
        }),
      }),
    }
  }
  return originalLoad.apply(this, arguments)
}

const { main } = require('../cloudfunctions/roles-admin/index')
// 保留 Module._load 拦截：getManager() 首次调用时才 require manager-node

const ADMIN = {
  uid: 'admin-1',
  roles: ['admin'],
  name: '管理员',
  villageId: 'village-xinglonggou',
  updatedAt: '2026-12-07T12:00:00',
}

function reset(extra = [], villageList = null) {
  users = [ADMIN, ...extra]
  villages = villageList || [
    { id: 'village-xinglonggou', name: '兴隆沟村' },
    { id: 'village-other', name: '邻村' },
    { id: 'village-city', name: '城市' },
    { id: 'village-county', name: '县审计' },
  ]
  calls = []
}

function ctx(uid) {
  return { TCB_UUID: uid }
}

test('me 返回调用者村属', async () => {
  reset()
  const res = await main({ action: 'me' }, ctx('admin-1'))
  assert.equal(res.ok, true)
  assert.equal(res.data.villageId, 'village-xinglonggou')
  assert.deepEqual(res.data.roles, ['admin'])
})

test('list 返回每条记录的村属', async () => {
  reset([{ uid: 'keeper-1', roles: ['keeper'], name: '入库员', villageId: 'village-other' }])
  const res = await main({ action: 'list' }, ctx('admin-1'))
  assert.equal(res.ok, true)
  const keeper = res.data.users.find((u) => u.uid === 'keeper-1')
  assert.equal(keeper.villageId, 'village-other')
})

test('villages 返回数据库村庄字典', async () => {
  reset()
  const res = await main({ action: 'villages' }, {})
  assert.equal(res.ok, true)
  assert.equal(res.data.villages.length, 4)
  assert.deepEqual(res.data.villages[0], { id: 'village-xinglonggou', name: '兴隆沟村' })
})

test('grant 拒绝未知村庄', async () => {
  reset()
  const res = await main({
    action: 'grant',
    uid: 'user-123456',
    roles: ['farmer'],
    villageId: 'village-unknown',
  }, ctx('admin-1'))
  assert.equal(res.ok, false)
  assert.equal(res.code, 400)
  assert.match(res.message, /村庄/)
  assert.equal(calls.some((sql) => /INSERT INTO public\.user_roles/i.test(sql)), false)
})

test('grant 拒绝非法村庄格式', async () => {
  reset()
  const res = await main({
    action: 'grant',
    uid: 'user-123456',
    roles: ['farmer'],
    villageId: 'Bad ID!',
  }, ctx('admin-1'))
  assert.equal(res.ok, false)
  assert.equal(res.code, 400)
  assert.match(res.message, /格式/)
  assert.equal(calls.some((sql) => /INSERT INTO public\.user_roles/i.test(sql)), false)
})

test('grant 给非管理员角色但未选村庄时拒绝', async () => {
  reset()
  const res = await main({
    action: 'grant',
    uid: 'user-123456',
    roles: ['keeper'],
    villageId: '',
  }, ctx('admin-1'))
  assert.equal(res.ok, false)
  assert.match(res.message, /村庄/)
})

test('grant 新建农户写入村属', async () => {
  reset()
  const res = await main({
    action: 'grant',
    uid: 'user-123456',
    roles: ['farmer'],
    name: '张三',
    villageId: 'village-other',
  }, ctx('admin-1'))
  assert.equal(res.ok, true)
  assert.equal(res.data.villageId, 'village-other')
  const insert = calls.find((sql) => /INSERT INTO public\.user_roles/i.test(sql))
  assert.ok(insert)
  assert.match(insert, /village-other/)
  assert.match(insert, /'张三'/)
})

test('grant 更新时未选村庄会保留原村属', async () => {
  reset([{ uid: 'keeper-1', roles: ['keeper'], name: '入库员', villageId: 'village-other' }])
  const res = await main({
    action: 'grant',
    uid: 'keeper-1',
    roles: ['admin'],
    villageId: '',
  }, ctx('admin-1'))
  assert.equal(res.ok, true)
  assert.equal(res.data.villageId, 'village-other')
  const update = calls.find((sql) => /UPDATE public\.user_roles/i.test(sql))
  assert.ok(update)
  assert.equal(/village_id\s*=/.test(update), false)
})

test('grant 更新时显式选村庄会覆盖', async () => {
  reset([{ uid: 'keeper-1', roles: ['keeper'], name: '入库员', villageId: 'village-other' }])
  const res = await main({
    action: 'grant',
    uid: 'keeper-1',
    roles: ['keeper'],
    villageId: 'village-xinglonggou',
  }, ctx('admin-1'))
  assert.equal(res.ok, true)
  assert.equal(res.data.villageId, 'village-xinglonggou')
  const update = calls.find((sql) => /UPDATE public\.user_roles/i.test(sql))
  assert.match(update, /village_id = 'village-xinglonggou'/)
})
