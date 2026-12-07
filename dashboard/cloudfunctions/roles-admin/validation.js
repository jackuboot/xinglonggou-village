/**
 * roles-admin 的纯校验函数（无云 SDK 依赖，可直接单测）。
 * 村庄是否存在由数据库 villages 表判定，本文件只校验格式，避免代码白名单与数据库双轨。
 */
const GRANTABLE_ROLES = Object.freeze(['farmer', 'keeper', 'auditor', 'admin'])

const VILLAGE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/

/** 过滤出可授权角色，顺序固定，忽略 consumer 与未知值 */
function toGrantableRoles(input) {
  if (!Array.isArray(input)) return []
  return GRANTABLE_ROLES.filter((role) => input.includes(role))
}

/**
 * 解析村属 ID：
 * - 空 / 未提供：ok=true, value=''
 * - 合法格式：ok=true（是否存在由调用方查库）
 * - 非法格式：ok=false
 */
function toVillageId(input) {
  const value = String(input == null ? '' : input).trim()
  if (!value) return { ok: true, value: '' }
  if (!VILLAGE_ID_PATTERN.test(value)) {
    return { ok: false, value: '', error: '村庄标识格式不正确' }
  }
  return { ok: true, value }
}

module.exports = {
  GRANTABLE_ROLES,
  toGrantableRoles,
  toVillageId,
}
