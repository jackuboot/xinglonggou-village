/**
 * 村属选项（与数据库 villages 种子、roles-admin/validation.js 保持一致）。
 * 新增村庄时三处同步：本文件、001 迁移种子、云函数校验白名单。
 */
export const VILLAGES = [
  { id: 'village-xinglonggou', name: '兴隆沟村' },
  { id: 'village-other', name: '邻村' },
  { id: 'village-city', name: '城市' },
  { id: 'village-county', name: '县审计' },
]

export function villageName(id) {
  const found = VILLAGES.find((item) => item.id === id)
  return found ? found.name : ''
}
