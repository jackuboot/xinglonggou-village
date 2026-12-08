/**
 * 当前用户授权读取（前端唯一角色数据入口）。
 * PG 模式：从 CloudBase PostgreSQL 的 user_roles 读取本人记录，RLS 保证只能读自己。
 */
import { auth, rdb } from './cloudbase'

const EMPTY_AUTH = { uid: '', roles: [], name: '', villageId: '' }

function sessionUser(session) {
  return (session && session.user) || null
}

export async function getMyAuth() {
  try {
    if (!auth || !rdb) return { ...EMPTY_AUTH }
    const { data: sessionData, error: sessionError } = await auth.getSession()
    if (sessionError) return { ...EMPTY_AUTH }
    const user = sessionUser(sessionData && sessionData.session)
    const uid = String((user && user.id) || '')
    if (!uid) return { ...EMPTY_AUTH }

    const result = await rdb
      .from('user_roles')
      .select('*')
      .eq('uid', uid)
      .limit(1)
    if (result.error) return { ...EMPTY_AUTH, uid }
    const row = Array.isArray(result.data) ? result.data[0] : null
    return {
      uid,
      roles: row && Array.isArray(row.roles) ? row.roles : [],
      name: row ? String(row.name || '') : '',
      villageId: row ? String(row.village_id || '') : '',
    }
  } catch (e) {
    return { ...EMPTY_AUTH }
  }
}

export async function getGrantedRoles() {
  const current = await getMyAuth()
  return current.roles
}
