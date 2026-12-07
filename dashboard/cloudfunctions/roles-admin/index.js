/**
 * 用户角色授权管理云函数（roles-admin）— CloudBase function_v2 / PostgreSQL 版
 *
 * - 身份只信云函数上下文的 TCB_UUID（客户端传参一律不可信）
 * - 数据通过 @cloudbase/node-sdk 的 app.rdb() 访问 CloudBase PostgreSQL
 * - 表结构由 cloudbase/migrations 初始化，函数不再执行 DDL
 *
 * actions:
 *  - villages: 返回村庄字典（数据库唯一来源，登录前可读）
 *  - me       : 返回调用者本人的授权（前端唯一读取通道）
 *  - status   : 系统状态（total / hasAdmin / isAdmin / firstRun / hasUid）
 *  - bootstrap: 仅部署端；传 uid 授予 admin，且仅当系统尚无管理员时生效
 *  - list     : [admin] 列出全部授权记录
 *  - grant    : [admin] upsert 授权记录 { uid, roles, name, villageId }
 *  - revoke   : [admin] 删除授权记录 { uid }
 */
const cloudbase = require('@cloudbase/node-sdk')
const { toGrantableRoles, toVillageId } = require('./validation')

const TABLE = 'user_roles'
const VILLAGE_TABLE = 'villages'

const ok = (data) => ({ ok: true, data })
const fail = (code, message) => ({ ok: false, code, message })

const app = cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV })
const db = app.rdb()

function errorOf(result) {
  return result && result.error ? result.error : null
}

function isMissingTable(error) {
  const msg = String((error && (error.message || error.code)) || '')
  return /does not exist|42P01/i.test(msg)
}

function toRoles(value) {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed) ? parsed : []
    } catch (e) {
      return []
    }
  }
  return []
}

function mapUser(row) {
  return {
    _id: row.uid,
    roles: toRoles(row.roles),
    name: row.name || '',
    villageId: row.village_id || '',
    updatedAt: row.updated_at || null,
  }
}

/** 读取全量授权记录（表缺失时按空处理） */
async function readAll(limit = 200) {
  const result = await db
    .from(TABLE)
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(limit)
  const error = errorOf(result)
  if (error) {
    if (isMissingTable(error)) return []
    throw error
  }
  return (result.data || []).map(mapUser)
}

/** 村庄字典（数据库唯一来源） */
async function readVillages() {
  const result = await db
    .from(VILLAGE_TABLE)
    .select('id, name')
    .order('sort_order', { ascending: true })
  const error = errorOf(result)
  if (error) {
    if (isMissingTable(error)) return []
    throw error
  }
  return (result.data || []).map((row) => ({ id: row.id, name: row.name || row.id }))
}

async function villageExists(id) {
  const result = await db.from(VILLAGE_TABLE).select('id').eq('id', id).limit(1)
  const error = errorOf(result)
  if (error) {
    if (isMissingTable(error)) return false
    throw error
  }
  return Array.isArray(result.data) && result.data.length > 0
}

function isAdminDoc(doc) {
  return !!(doc && Array.isArray(doc.roles) && doc.roles.includes('admin'))
}

function callerUid(context) {
  try {
    const ctx = cloudbase.getCloudbaseContext(context)
    return (ctx && (ctx.TCB_UUID || ctx.TCB_CUSTOM_USER_ID)) || ''
  } catch (e) {
    return ''
  }
}

async function handle(event = {}, context = {}) {
  const action = String(event.action || 'status')
  const uid = callerUid(context)

  // ---------- villages：村庄字典（无敏感数据） ----------
  if (action === 'villages') {
    return ok({ villages: await readVillages() })
  }

  // ---------- me：返回调用者本人的授权 ----------
  if (action === 'me') {
    const docs = uid ? await readAll() : []
    const doc = uid ? docs.find((d) => d._id === uid) || null : null
    return ok({
      uid,
      roles: doc ? doc.roles : [],
      name: doc ? doc.name : '',
      villageId: doc ? doc.villageId : '',
    })
  }

  // ---------- status：系统状态 ----------
  if (action === 'status') {
    const docs = await readAll()
    const hasAdmin = docs.some(isAdminDoc)
    const callerDoc = uid ? docs.find((d) => d._id === uid) || null : null
    return ok({
      total: docs.length,
      hasAdmin,
      isAdmin: isAdminDoc(callerDoc),
      firstRun: !hasAdmin,
      hasUid: !!uid,
      villageId: callerDoc ? callerDoc.villageId : '',
    })
  }

  // ---------- bootstrap：首位管理员（仅部署端，传 uid） ----------
  if (action === 'bootstrap') {
    if (uid) return fail(403, 'bootstrap 仅允许在部署端通过 CLI/MCP 执行')
    const targetUid = String(event.uid || '').trim()
    if (targetUid.length < 6 || targetUid.length > 64) {
      return fail(400, '请提供目标用户 UID（新环境不再按手机号查询）')
    }
    const docs = await readAll(500)
    if (docs.some(isAdminDoc)) {
      return fail(409, '系统已存在管理员：bootstrap 仅用于首次初始化')
    }
    const village = toVillageId(event.villageId)
    if (!village.ok) return fail(400, village.error)

    const result = await db.from(TABLE).insert({
      uid: targetUid,
      roles: ['admin'],
      name: '超级管理员',
      village_id: village.value || null,
    })
    const error = errorOf(result)
    if (error) throw error
    return ok({ uid: targetUid, granted: true, villageId: village.value })
  }

  // ---------- 以下操作必须管理员 ----------
  if (!uid) return fail(401, '无法识别当前用户，请先在工作台登录')
  const docs = await readAll()
  const callerDoc = docs.find((d) => d._id === uid) || null
  if (!isAdminDoc(callerDoc)) return fail(403, '需要管理员权限')

  if (action === 'list') {
    const users = docs.map((d) => ({
      uid: d._id,
      roles: d.roles,
      name: d.name,
      villageId: d.villageId,
      updatedAt: d.updatedAt,
    }))
    return ok({ total: users.length, users })
  }

  if (action === 'grant') {
    const targetUid = String(event.uid || '').trim()
    if (targetUid.length < 6 || targetUid.length > 64) return fail(400, '用户 UID 格式不正确')

    const roles = toGrantableRoles(event.roles)
    if (!roles.length) return fail(400, '请至少选择一个角色')

    if (targetUid === uid && !roles.includes('admin')) {
      return fail(400, '不能移除自己的管理员身份（可以追加其他角色）')
    }

    const village = toVillageId(event.villageId)
    if (!village.ok) return fail(400, village.error)

    const name = String(event.name || '').trim().slice(0, 40)
    const existing = docs.find((d) => d._id === targetUid) || null
    const villageId = village.value || (existing ? existing.villageId : '')
    if (!villageId && roles.some((role) => role !== 'admin')) {
      return fail(400, '请选择所属村庄')
    }
    if (village.value && !(await villageExists(village.value))) {
      return fail(400, '村庄不存在，请先执行数据库迁移或检查村庄字典')
    }

    if (existing) {
      const patch = { roles }
      if (name) patch.name = name
      if (village.value) patch.village_id = village.value
      const result = await db.from(TABLE).update(patch).eq('uid', targetUid)
      const error = errorOf(result)
      if (error) throw error
    } else {
      const result = await db.from(TABLE).insert({
        uid: targetUid,
        roles,
        name,
        village_id: villageId || null,
      })
      const error = errorOf(result)
      if (error) throw error
    }
    return ok({ uid: targetUid, roles, name, villageId, created: !existing })
  }

  if (action === 'revoke') {
    const targetUid = String(event.uid || '').trim()
    if (!targetUid) return fail(400, '缺少用户 UID')
    if (targetUid === uid) return fail(400, '不能撤销自己的授权')
    const result = await db.from(TABLE).delete().eq('uid', targetUid)
    const error = errorOf(result)
    if (error) throw error
    return ok({ uid: targetUid, removed: true })
  }

  return fail(400, `未知操作: ${action}`)
}

exports.main = async (event = {}, context = {}) => {
  try {
    return await handle(event, context)
  } catch (e) {
    return fail(500, `服务异常：${(e && e.message) || e}`)
  }
}
