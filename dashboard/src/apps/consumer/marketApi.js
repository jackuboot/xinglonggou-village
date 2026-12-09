/**
 * 消费者市场数据：云端读 market_batches 视图（只暴露可售字段），本地演示从 state 组装。
 */
import { rdb } from '@/core/cloudbase'
import { getLocalState } from '@/core/localApi'

const LOCAL_MODE =
  import.meta.env.DEV &&
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('local') === '1'

function num(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function mapBatch(row) {
  return {
    id: row.id,
    goodsId: row.goods_id,
    name: row.product_name,
    pricePerKg: num(row.price_per_kg),
    stockKg: num(row.stock_kg),
    villageId: row.village_id,
    villageName: row.village_name || '',
    farmerName: row.farmer_name || '本村农户',
    category: row.category || 'vegetable',
    type: row.type || 'produce',
    harvestDate: row.harvest_date,
    score: row.score == null ? null : num(row.score),
    verdict: row.verdict || '',
  }
}

function sortBatches(items) {
  return [...items].sort((a, b) => (b.score == null ? -1 : b.score) - (a.score == null ? -1 : a.score))
}

export async function listMarketBatches() {
  if (LOCAL_MODE) {
    const state = await getLocalState()
    const goods = new Map((state.goods || []).map((item) => [item.id, item]))
    const items = (state.batches || [])
      .filter((batch) => batch.status === 'available')
      .map((batch) => {
        const good = goods.get(batch.goodsId) || {}
        return mapBatch({
          id: batch.id,
          goods_id: batch.goodsId,
          product_name: batch.productName,
          price_per_kg: batch.pricePerKg,
          stock_kg: batch.stockKg,
          village_id: batch.villageId,
          village_name: (state.villages || {})[batch.villageId] || '',
          farmer_name: batch.farmerName,
          category: good.category || 'vegetable',
          type: good.type || 'produce',
          harvest_date: good.harvestDate,
          score: null,
          verdict: '',
        })
      })
    return sortBatches(items)
  }

  const result = await rdb.from('market_batches').select('*')
  if (result.error) throw result.error
  return sortBatches((result.data || []).map(mapBatch))
}

export async function getMarketBatch(id) {
  const items = await listMarketBatches()
  return items.find((item) => item.id === id) || null
}
