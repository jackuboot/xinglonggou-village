/**
 * 当前用户授权读取（前端唯一角色数据入口）。
 * 走云函数 roles-admin 的 me action：云函数只返回调用者本人的授权数据；
 * users 集合由云函数自动创建与维护，前端不直接访问数据库，
 * 因此无需在控制台建集合、也无需配置集合权限规则。
 */
import { callFunction } from './cloudbase'

const EMPTY_AUTH = { uid: '', roles: [], name: '', villageId: '' }

/**
 * 读取当前用户的授权（角色 + 村属 + 备注名）。
 * - 无记录 / 数据库未开通 / 调用异常：返回空授权（兜底最低权限，绝不放大权限）
 * @returns {Promise<{uid: string, roles: string[], name: string, villageId: string}>}
 */
export async function getMyAuth() {
  try {
    const res = await callFunction('roles-admin', { action: 'me' })
    const data = res && res.ok ? res.data : null
    if (!data) return { ...EMPTY_AUTH }
    return {
      uid: String(data.uid || ''),
      roles: Array.isArray(data.roles) ? data.roles : [],
      name: String(data.name || ''),
      villageId: String(data.villageId || ''),
    }
  } catch (e) {
    return { ...EMPTY_AUTH }
  }
}

/**
 * 读取当前用户的授权角色列表（兼容旧调用）。
 * @returns {Promise<string[]>}
 */
export async function getGrantedRoles() {
  const auth = await getMyAuth()
  return auth.roles
}
