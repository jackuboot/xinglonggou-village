/**
 * roles-admin 的纯校验函数（无云 SDK 依赖，可直接单测）。
 * 村属 ID 与数据库种子、前端 src/core/villages.js 保持一致。
 */
const GRANTABLE_ROLES = Object.freeze(['farmer', 'keeper', 'auditor', 'admin'])

const VILLAGE_IDS = Object.freeze([
  'village-xinglonggou',
  'village-other',
  'village-city',
  'village-county',
])

/** 过滤出可授权角色，顺序固定，忽略 consumer 与未知值 */
function toGrantableRoles(input) {
  if (!Array.isArray(input)) return []
  return GRANTABLE_ROLES.filter((role) => input.includes(role))
}

/**
 * 解析村属 ID：
 * - 空 / 未提供：ok=true, value=''（由调用方决定保留还是置空）
 * - 合法 ID：ok=true
 * - 未知 ID：ok=false
 */
function toVillageId(input) {
  const value = String(input == null ? '' : input).trim()
  if (!value) return { ok: true, value: '' }
  if (!VILLAGE_IDS.includes(value)) {
    return { ok: false, value: '', error: '村庄标识不正确' }
  }
  return { ok: true, value }
}

module.exports = {
  GRANTABLE_ROLES,
  VILLAGE_IDS,
  toGrantableRoles,
  toVillageId,
}
