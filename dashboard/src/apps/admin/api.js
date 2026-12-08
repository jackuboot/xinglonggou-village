/**
 * 用户授权管理 API（CloudBase PG + RLS）。
 * 读写直接走 app.rdb()，由数据库 RLS 强制“本人可读、管理员可写”，
 * 不再依赖云函数或前端直写权限。
 */
import { auth, rdb } from '@/core/cloudbase'

function unwrap(result) {
  if (result && result.error) throw result.error
  return result ? result.data : null
}

function mapUser(row) {
  return {
    uid: row.uid,
    roles: Array.isArray(row.roles) ? row.roles : [],
    name: row.name || '',
    villageId: row.village_id || '',
    updatedAt: row.updated_at || null,
  }
}

/** 系统状态：{ total, hasAdmin, isAdmin, firstRun, hasUid, villageId } */
export async function fetchAdminStatus() {
  const users = await fetchUserList()
  const { data } = await auth.getSession()
  const uid = String((data && data.session && data.session.user && data.session.user.id) || '')
  const self = users.find((user) => user.uid === uid) || null
  const hasAdmin = users.some((user) => user.roles.includes('admin'))
  return {
    total: users.length,
    hasAdmin,
    isAdmin: !!(self && self.roles.includes('admin')),
    firstRun: !hasAdmin,
    hasUid: !!uid,
    villageId: self ? self.villageId : '',
  }
}

/** [admin] 授权/更新用户角色与村属 */
export async function grantUserRoles(uid, roles, name, villageId) {
  const existing = unwrap(await rdb.from('user_roles').select('*').eq('uid', uid).limit(1))
  const row = Array.isArray(existing) ? existing[0] : null
  if (row) {
    const patch = { roles }
    if (name) patch.name = name
    if (villageId) patch.village_id = villageId
    unwrap(await rdb.from('user_roles').update(patch).eq('uid', uid))
  } else {
    unwrap(await rdb.from('user_roles').insert({
      uid,
      roles,
      name: name || '',
      village_id: villageId || null,
    }))
  }
}

/** [admin] 撤销用户全部授权 */
export async function revokeUser(uid) {
  unwrap(await rdb.from('user_roles').delete().eq('uid', uid))
}

/** [admin] 用户授权列表 */
export async function fetchUserList() {
  const rows = unwrap(
    await rdb.from('user_roles').select('*').order('updated_at', { ascending: false })
  )
  return (rows || []).map(mapUser)
}
