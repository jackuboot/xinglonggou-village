<script setup>
/** 消费者「逛村货」：移动优先的市场首页，读 market_batches 视图。 */
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import Icon from '@/core/components/Icon.vue'
import { listMarketBatches } from '../marketApi'

const loading = ref(true)
const error = ref('')
const batches = ref([])
const keyword = ref('')
const category = ref('all')

const CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'pick', label: '今日严选' },
  { id: 'vegetable', label: '蔬菜' },
  { id: 'tea', label: '茶饮' },
  { id: 'honey', label: '蜂蜜' },
  { id: 'rice', label: '米面' },
]

const CATEGORY_LABEL = { vegetable: '时令蔬菜', tea: '高山茶', honey: '山蜂蜜', rice: '生态米' }

const filtered = computed(() => {
  const text = keyword.value.trim().toLowerCase()
  let items = batches.value
  if (category.value === 'pick') items = items.filter((item) => item.score != null)
  else if (category.value !== 'all') items = items.filter((item) => item.category === category.value)
  if (!text) return items
  return items.filter((item) =>
    `${item.name} ${item.farmerName} ${item.villageName}`.toLowerCase().includes(text)
  )
})

const featured = computed(() => batches.value.find((item) => item.score != null) || batches.value[0] || null)
const rest = computed(() => filtered.value.filter((item) => !featured.value || item.id !== featured.value.id))

function themeOf(item) {
  return item.category || 'vegetable'
}

function money(value) {
  return `¥${Number(value || 0).toFixed(value % 1 === 0 ? 0 : 2)}`
}

function scoreText(item) {
  return item.score == null ? '待评' : Number(item.score).toFixed(1)
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    batches.value = await listMarketBatches()
  } catch (e) {
    error.value = e.message || '村货加载失败'
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="market">
    <header class="market-head">
      <div>
        <p class="m-kicker">兴隆沟村 · 村货直连</p>
        <h1 class="m-title">逛村货</h1>
      </div>
      <span class="m-count">{{ batches.length }} 件在售</span>
    </header>

    <label class="search">
      <span class="search-mark" aria-hidden="true"></span>
      <input v-model="keyword" type="search" placeholder="搜村货，或搜农户名字" />
    </label>

    <div class="chips" role="tablist" aria-label="村货分类">
      <button
        v-for="item in CATEGORIES"
        :key="item.id"
        type="button"
        role="tab"
        :aria-selected="category === item.id"
        :class="{ on: category === item.id }"
        @click="category = item.id"
      >{{ item.label }}</button>
    </div>

    <p v-if="loading" class="m-state">正在把村里的货摆上来…</p>
    <p v-else-if="error" class="m-state err">{{ error }}</p>
    <p v-else-if="!batches.length" class="m-state">今天还没有可售村货，晚点再来看看。</p>

    <template v-else>
      <RouterLink v-if="featured" :to="`/consumer/product/${featured.id}`" class="feature">
        <div class="feature-top">
          <span class="feature-tag">本周严选</span>
          <span class="feature-score">{{ scoreText(featured) }}<small>可信分</small></span>
        </div>
        <div class="feature-main">
          <span class="feature-char" aria-hidden="true">{{ featured.name.slice(0, 1) }}</span>
          <div class="feature-copy">
            <strong>{{ featured.name }}</strong>
            <p>{{ featured.farmerName }} · {{ featured.villageName }} · 库存 {{ featured.stockKg }}kg</p>
            <span class="feature-price">{{ money(featured.pricePerKg) }}<small>/kg</small></span>
          </div>
        </div>
        <span class="feature-cta">看完整批次 <Icon name="arrowRight" :size="16" /></span>
      </RouterLink>

      <div class="section-head">
        <h2>今日值得看</h2>
        <span>{{ rest.length }} 件</span>
      </div>

      <p v-if="!rest.length" class="m-state">没有匹配的村货，换个关键词或分类试试。</p>

      <ul class="goods">
        <li v-for="item in rest" :key="item.id">
          <RouterLink :to="`/consumer/product/${item.id}`" class="good">
            <span class="good-visual" :class="`theme-${themeOf(item)}`" aria-hidden="true">
              <span>{{ item.name.slice(0, 1) }}</span>
            </span>
            <span class="good-body">
              <span class="good-top">
                <strong>{{ item.name }}</strong>
                <span class="good-price">{{ money(item.pricePerKg) }}</span>
              </span>
              <span class="good-meta">{{ CATEGORY_LABEL[item.category] || '村货' }} · {{ item.farmerName }}</span>
              <span class="good-foot">
                <span class="good-score" :class="{ muted: item.score == null }">{{ item.score == null ? '待评' : `${scoreText(item)} 分` }}</span>
                <span class="good-stock">库存 {{ item.stockKg }}kg</span>
              </span>
            </span>
          </RouterLink>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.market { width: min(34rem, 100%); margin: 0 auto; min-width: 0; }
.market-head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--space-3); }
.m-kicker { font-size: var(--text-xs); color: var(--color-text-muted); }
.m-title { margin-top: var(--space-1); font-size: var(--text-2xl); line-height: 1.2; }
.m-count { flex: none; padding: var(--space-1) var(--space-3); border-radius: var(--radius-pill); font-size: var(--text-xs); color: var(--color-primary); background: var(--color-primary-soft); }

.search { display: flex; align-items: center; gap: var(--space-2); min-height: 46px; margin-top: var(--space-4); padding: 0 var(--space-4); border: 1px solid var(--color-border-strong); border-radius: var(--radius-pill); background: var(--color-surface); }
.search-mark { width: 16px; height: 16px; flex: none; border: 2px solid var(--color-text-muted); border-radius: 50%; position: relative; }
.search-mark::after { content: ''; position: absolute; right: -4px; bottom: -3px; width: 6px; height: 2px; background: var(--color-text-muted); transform: rotate(45deg); }
.search input { flex: 1; min-width: 0; border: 0; background: transparent; font-size: var(--text-sm); color: var(--color-text); }
.search input:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; border-radius: var(--radius-xs); }

.chips { display: flex; gap: var(--space-2); margin-top: var(--space-3); overflow-x: auto; padding-bottom: 2px; scrollbar-width: none; }
.chips::-webkit-scrollbar { display: none; }
.chips button { flex: none; min-height: 34px; padding: 0 var(--space-4); border: 1px solid transparent; border-radius: var(--radius-pill); font-size: var(--text-sm); color: var(--color-text-muted); background: var(--color-surface-muted); }
.chips button.on { color: var(--color-on-dark); background: var(--color-primary-deep); }

.m-state { margin-top: var(--space-6); font-size: var(--text-sm); color: var(--color-text-muted); }
.m-state.err { color: var(--color-danger); }

.feature { display: block; margin-top: var(--space-5); padding: var(--space-5); border-radius: 22px; color: var(--color-on-dark); background: var(--color-primary-deep); box-shadow: var(--shadow-md); }
.feature-top { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
.feature-tag { font-size: var(--text-xs); letter-spacing: .08em; color: var(--color-on-dark-muted); }
.feature-score { font-size: 34px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; }
.feature-score small { display: block; margin-top: 4px; font-size: var(--text-xs); font-weight: 500; letter-spacing: .12em; text-align: right; color: var(--color-on-dark-muted); }
.feature-main { display: flex; align-items: center; gap: var(--space-4); margin-top: var(--space-4); }
.feature-char { display: inline-flex; align-items: center; justify-content: center; width: 74px; height: 74px; flex: none; border-radius: 18px; font-size: 34px; font-weight: 700; color: var(--color-primary-deep); background: var(--color-accent-soft); }
.feature-copy { min-width: 0; }
.feature-copy strong { font-size: var(--text-lg); }
.feature-copy p { margin-top: 4px; font-size: var(--text-xs); color: var(--color-on-dark-muted); }
.feature-price { display: inline-block; margin-top: var(--space-2); font-size: var(--text-lg); font-weight: 700; }
.feature-price small { margin-left: 2px; font-size: var(--text-xs); font-weight: 500; color: var(--color-on-dark-muted); }
.feature-cta { display: inline-flex; align-items: center; gap: 4px; margin-top: var(--space-4); font-size: var(--text-sm); color: var(--color-accent-soft); }

.section-head { display: flex; align-items: baseline; justify-content: space-between; margin-top: var(--space-6); }
.section-head h2 { font-size: var(--text-lg); }
.section-head span { font-size: var(--text-xs); color: var(--color-text-muted); }

.goods { display: grid; gap: var(--space-3); margin-top: var(--space-3); }
.good { display: flex; gap: var(--space-3); padding: var(--space-3); border: 1px solid var(--color-border); border-radius: 18px; background: var(--color-surface); }
.good-visual { display: inline-flex; align-items: center; justify-content: center; width: 86px; height: 86px; flex: none; border-radius: 14px; font-size: 34px; font-weight: 700; color: var(--color-primary-deep); }
.theme-tea { background: linear-gradient(145deg, var(--color-primary-soft), var(--color-primary-mid)); }
.theme-honey { background: linear-gradient(145deg, var(--color-accent-soft), var(--color-accent)); }
.theme-rice { background: linear-gradient(145deg, var(--color-paper), var(--color-paper-deep)); }
.theme-vegetable { background: linear-gradient(145deg, var(--color-success-soft), var(--color-primary-mid)); }
.good-body { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 4px; }
.good-top { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); }
.good-top strong { min-width: 0; font-size: var(--text-base); line-height: 1.3; }
.good-price { flex: none; font-size: var(--text-base); font-weight: 700; color: var(--color-primary); }
.good-meta { font-size: var(--text-xs); color: var(--color-text-muted); }
.good-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); margin-top: 2px; }
.good-score { font-size: var(--text-xs); font-weight: 700; color: var(--color-success); }
.good-score.muted { color: var(--color-text-muted); font-weight: 500; }
.good-stock { font-size: var(--text-xs); color: var(--color-text-muted); }

@media (max-width: 480px) {
  .feature { padding: var(--space-4); border-radius: 18px; }
  .feature-score { font-size: 30px; }
  .feature-char { width: 62px; height: 62px; font-size: 28px; }
  .good-visual { width: 74px; height: 74px; font-size: 28px; }
}
</style>
