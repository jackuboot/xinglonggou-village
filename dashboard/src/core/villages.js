/**
 * 村庄字典：数据库是唯一来源。
 * - 生产：roles-admin 的 villages action 读取 public.villages；
 * - 本地演示：从 /api/local/state 的 villages 读取；
 * - 前端不再维护村庄白名单，新增村庄只需数据库迁移。
 */
import { reactive } from 'vue'
import { callFunction } from './cloudbase'
import { getLocalState } from './localApi'

const LOCAL_MODE =
  import.meta.env.DEV &&
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('local') === '1'

export const villageStore = reactive({
  loaded: false,
  items: [],
})

let pending = null

export async function loadVillages(force = false) {
  if (!force && villageStore.loaded && villageStore.items.length) return villageStore.items
  if (pending) return pending

  pending = (async () => {
    try {
      let items = []
      if (LOCAL_MODE) {
        const data = await getLocalState()
        items = Object.entries(data.villages || {}).map(([id, name]) => ({ id, name }))
      } else {
        const res = await callFunction('roles-admin', { action: 'villages' })
        const list = res && res.ok && res.data && Array.isArray(res.data.villages)
          ? res.data.villages
          : []
        items = list.map((item) => ({ id: String(item.id), name: String(item.name || item.id) }))
      }
      villageStore.items = items
    } catch (e) {
      villageStore.items = []
    } finally {
      villageStore.loaded = true
      pending = null
    }
    return villageStore.items
  })()

  return pending
}

export function villageName(id) {
  const found = villageStore.items.find((item) => item.id === id)
  return found ? found.name : ''
}
