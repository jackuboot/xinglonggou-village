<script setup>
/**
 * 生产闭环的本地工作台页（dev + ?local=1）。
 * 同一组件按 mode 复用：农户提交、入库审核/上架、消费者下单/跟踪、审计查看。
 * 云端恢复后，把 localApi 换成云函数契约即可，页面结构不变。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { getLocalState, localAction, resetLocalState } from '@/core/localApi'
import { useAuth } from '@/core/composables/useAuth'
import { useToast } from '@/core/composables/useToast'

const props = defineProps({ mode: { type: String, required: true } })
const { state: authState } = useAuth()
const { toast } = useToast()

const metaMap = {
  'farmer-produce': { kicker: '农户 · 生产', title: '我的农产', lead: '提交后由入库员核收；被驳回时按原因补件重提。', type: 'produce' },
  'farmer-service': { kicker: '农户 · 服务', title: '我的服务', lead: '发布农事体验、代耕代种等服务，由入库员代理上架。', type: 'service' },
  'keeper-intake': { kicker: '入库员 · 核收', title: '农产品入库', lead: '核对农户提交的品类、数量与日期；通过后进入上架。', type: '' },
  'keeper-listing': { kicker: '入库员 · 上架', title: '代理发布', lead: '为已审核通过的货物创建批次、填写售价与库存。', type: '' },
  'consumer-orders': { kicker: '消费者 · 下单', title: '我的预约', lead: '从可售批次中下单；库存与金额实时计算。', type: '' },
  'consumer-track': { kicker: '消费者 · 跟踪', title: '服务跟踪', lead: '查看订单状态、数量与金额。', type: '' },
  'auditor-audit': { kicker: '审计员 · 核查', title: '入库审计', lead: '按货物查看提交、审核、上架、订单的完整链路。', type: '' },
  'auditor-logs': { kicker: '审计员 · 留痕', title: '审计日志', lead: '所有业务动作按时间倒序留痕。', type: '' },
}
const meta = computed(() => metaMap[props.mode] || metaMap['farmer-produce'])
const isLocalMode =
  import.meta.env.DEV &&
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('local') === '1'
const isFarmer = computed(() => props.mode.startsWith('farmer-'))
const goodsType = computed(() => meta.value.type || 'produce')
const typeLabel = computed(() => (goodsType.value === 'service' ? '服务' : '农产'))

const state = ref(null)
const loading = ref(true)
const busy = ref(false)
const error = ref('')
const form = reactive({ name: '', quantityKg: 1, harvestDate: new Date().toISOString().slice(0, 10) })
const rejectReason = ref('资料不齐，请补充')
const prices = reactive({})
const stocks = reactive({})
const orderQty = reactive({})
const actionKeys = new Map()

const uid = computed(() => (authState.user && authState.user.uid) || 'dev-local')
const villageId = computed(() => (authState.user && authState.user.villageId) || '')
const goods = computed(() => (state.value && state.value.goods) || [])
const myGoods = computed(() => goods.value.filter((item) => item.type === goodsType.value && (!villageId.value || item.villageId === villageId.value)))
const submittedGoods = computed(() => goods.value.filter((item) => item.status === 'submitted' && (!villageId.value || item.villageId === villageId.value)))
const approvedGoods = computed(() => goods.value.filter((item) => item.status === 'approved' && (!villageId.value || item.villageId === villageId.value)))
const batches = computed(() => (state.value && state.value.batches) || [])
const villageBatches = computed(() => batches.value.filter((item) => !villageId.value || item.villageId === villageId.value))
const availableBatches = computed(() => batches.value.filter((item) => item.status === 'available'))
const orders = computed(() => (state.value && state.value.orders) || [])
const audit = computed(() => (state.value && state.value.audit) || [])

const statusText = {
  submitted: '待审核',
  approved: '已通过',
  rejected: '已驳回',
  listed: '已上架',
  available: '可售',
  sold_out: '已售罄',
  placed: '已下单',
}
const statusClass = {
  submitted: 'warn',
  approved: 'ok',
  rejected: 'bad',
  listed: 'ok',
  available: 'ok',
  sold_out: 'muted',
  placed: 'ok',
}

function formatTime(value) {
  if (!value) return '-'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    state.value = await getLocalState()
    approvedGoods.value.forEach((item) => {
      if (prices[item.id] === undefined) prices[item.id] = 3.6
      if (stocks[item.id] === undefined) stocks[item.id] = item.quantityKg
    })
    availableBatches.value.forEach((item) => {
      if (orderQty[item.id] === undefined) orderQty[item.id] = 1
    })
  } catch (e) {
    error.value = e.message || '本地数据加载失败'
  } finally {
    loading.value = false
  }
}

function keyFor(name, id = '') {
  const cacheKey = `${name}:${id}`
  const current = Date.now()
  const previous = actionKeys.get(cacheKey)
  if (previous && current - previous.at < 3000) return previous.key
  const key = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `key-${current}-${Math.random().toString(16).slice(2)}`
  actionKeys.set(cacheKey, { key, at: current })
  return key
}

async function run(action, payload, message, idempotencyKey) {
  busy.value = true
  error.value = ''
  try {
    await localAction(action, idempotencyKey ? { ...payload, idempotencyKey } : payload)
    await load()
    toast(message)
  } catch (e) {
    error.value = e.message || '操作失败'
    toast(e.message || '操作失败')
  } finally {
    busy.value = false
  }
}

function submitGoods() {
  if (!form.name.trim()) {
    error.value = '请填写名称'
    return
  }
  return run(
    'farmer.submit',
    {
      type: goodsType.value,
      name: form.name.trim(),
      quantityKg: Number(form.quantityKg),
      harvestDate: form.harvestDate,
      farmerUid: uid.value,
      farmerName: (authState.user && authState.user.name) || '本地农户',
    },
    `${typeLabel.value}已提交，等待入库员审核`,
    keyFor('farmer.submit', `${goodsType.value}:${form.name}:${form.quantityKg}:${form.harvestDate}`)
  ).then(() => {
    form.name = ''
    form.quantityKg = 1
  })
}

function review(item, decision) {
  return run(
    'keeper.review',
    { id: item.id, decision, reason: rejectReason.value },
    decision === 'approve' ? '已通过审核' : '已驳回并记录原因',
    keyFor('keeper.review', `${item.id}:${decision}`)
  )
}

function createBatch(item) {
  return run(
    'keeper.batch',
    {
      id: item.id,
      pricePerKg: Number(prices[item.id]),
      stockKg: Number(stocks[item.id]),
    },
    '批次已创建并上架',
    keyFor('keeper.batch', item.id)
  )
}

function order(item) {
  return run(
    'consumer.order',
    {
      batchId: item.id,
      quantityKg: Number(orderQty[item.id]),
      consumerUid: uid.value,
      consumerName: (authState.user && authState.user.name) || '本地消费者',
    },
    '下单成功',
    keyFor('consumer.order', item.id)
  )
}

async function reset() {
  busy.value = true
  try {
    state.value = await resetLocalState()
    toast('本地数据已重置')
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="page">
    <p class="page-kicker">{{ meta.kicker }}</p>
    <h1 class="page-title">{{ meta.title }}</h1>
    <p class="page-lead">{{ meta.lead }}</p>

    <p v-if="error" class="notice bad" role="alert">{{ error }}</p>
    <p v-if="loading" class="section-note">本地数据加载中…</p>

    <template v-if="!loading && state">
      <!-- 农户提交 -->
      <section v-if="isFarmer" class="page-section">
        <h2 class="section-label">提交{{ typeLabel }}</h2>
        <form class="wb-form" @submit.prevent="submitGoods">
          <label>名称<input v-model="form.name" maxlength="20" placeholder="例如：大白菜 / 采摘体验" /></label>
          <label>{{ goodsType === 'service' ? '数量 / 场次' : '数量（kg）' }}<input v-model="form.quantityKg" type="number" min="1" step="1" /></label>
          <label>日期<input v-model="form.harvestDate" type="date" /></label>
          <button class="btn btn-primary" :disabled="busy">提交审核</button>
        </form>

        <h2 class="section-label wb-gap">我的{{ typeLabel }}</h2>
        <div v-if="myGoods.length === 0" class="wb-empty">还没有记录；先用上方表单提交一条。</div>
        <div v-else class="wb-list">
          <article v-for="item in myGoods" :key="item.id" class="wb-card">
            <div class="wb-card-main">
              <strong>{{ item.name }}</strong>
              <span class="wb-tag" :class="statusClass[item.status]">{{ statusText[item.status] }}</span>
            </div>
            <p>{{ item.quantityKg }}{{ item.type === 'service' ? ' 场' : ' kg' }} · {{ item.harvestDate }} · {{ item.id }}</p>
            <p v-if="item.reason" class="wb-reason">驳回原因：{{ item.reason }}</p>
            <div class="wb-actions">
              <button v-if="item.status === 'rejected'" class="btn btn-ghost" :disabled="busy" @click="run('farmer.resubmit', { id: item.id }, '已重新提交')">补件重提</button>
            </div>
          </article>
        </div>
      </section>

      <!-- 入库审核 -->
      <section v-if="mode === 'keeper-intake'" class="page-section">
        <h2 class="section-label">待审核（{{ submittedGoods.length }}）</h2>
        <div v-if="submittedGoods.length === 0" class="wb-empty">没有待审核记录。</div>
        <div v-else class="wb-list">
          <article v-for="item in submittedGoods" :key="item.id" class="wb-card">
            <div class="wb-card-main">
              <strong>{{ item.name }}</strong>
              <span class="wb-tag warn">{{ item.farmerName }}</span>
            </div>
            <p>{{ item.quantityKg }}kg · 采收 {{ item.harvestDate }} · {{ item.id }}</p>
            <label class="wb-inline">驳回原因 <input v-model="rejectReason" maxlength="40" /></label>
            <div class="wb-actions">
              <button class="btn btn-primary" :disabled="busy" @click="review(item, 'approve')">通过</button>
              <button class="btn btn-danger" :disabled="busy" @click="review(item, 'reject')">驳回</button>
            </div>
          </article>
        </div>
      </section>

      <!-- 上架 -->
      <section v-if="mode === 'keeper-listing'" class="page-section">
        <h2 class="section-label">待上架（{{ approvedGoods.length }}）</h2>
        <div v-if="approvedGoods.length === 0" class="wb-empty">没有已审核通过、待上架的货物。</div>
        <div v-else class="wb-list">
          <article v-for="item in approvedGoods" :key="item.id" class="wb-card">
            <div class="wb-card-main">
              <strong>{{ item.name }}</strong>
              <span class="wb-tag ok">已通过</span>
            </div>
            <p>{{ item.quantityKg }}kg · {{ item.farmerName }} · {{ item.id }}</p>
            <div class="wb-form">
              <label>售价（元/kg）<input v-model="prices[item.id]" type="number" min="0.01" step="0.01" /></label>
              <label>库存（kg）<input v-model="stocks[item.id]" type="number" min="1" step="1" /></label>
              <button class="btn btn-primary" :disabled="busy" @click="createBatch(item)">创建批次</button>
            </div>
          </article>
        </div>

        <h2 class="section-label wb-gap">已上架批次</h2>
        <div v-if="villageBatches.length === 0" class="wb-empty">还没有批次。</div>
        <div v-else class="wb-list">
          <article v-for="item in villageBatches" :key="item.id" class="wb-card">
            <div class="wb-card-main">
              <strong>{{ item.productName }}</strong>
              <span class="wb-tag" :class="statusClass[item.status]">{{ statusText[item.status] }}</span>
            </div>
            <p>¥{{ item.pricePerKg }}/kg · 库存 {{ item.stockKg }}kg · {{ item.id }}</p>
          </article>
        </div>
      </section>

      <!-- 消费者下单 -->
      <section v-if="mode === 'consumer-orders'" class="page-section">
        <h2 class="section-label">可售批次（{{ availableBatches.length }}）</h2>
        <div v-if="availableBatches.length === 0" class="wb-empty">暂无在售批次；需要入库员先上架。</div>
        <div v-else class="wb-list">
          <article v-for="item in availableBatches" :key="item.id" class="wb-card">
            <div class="wb-card-main">
              <strong>{{ item.productName }}</strong>
              <span class="wb-tag ok">¥{{ item.pricePerKg }}/kg</span>
            </div>
            <p>农户 {{ item.farmerName }} · 库存 {{ item.stockKg }}kg · {{ item.id }}</p>
            <div class="wb-form">
              <label>购买数量（kg）<input v-model="orderQty[item.id]" type="number" min="1" step="1" /></label>
              <button class="btn btn-primary" :disabled="busy" @click="order(item)">下单</button>
            </div>
          </article>
        </div>
        <h2 class="section-label wb-gap">我的订单</h2>
        <div v-if="orders.length === 0" class="wb-empty">还没有订单。</div>
        <div v-else class="wb-list">
          <article v-for="item in orders" :key="item.id" class="wb-card">
            <div class="wb-card-main"><strong>{{ item.productName }}</strong><span class="wb-tag ok">{{ statusText[item.status] }}</span></div>
            <p>{{ item.quantityKg }}kg · ¥{{ item.amount }} · {{ item.id }}</p>
          </article>
        </div>
      </section>

      <!-- 消费者跟踪 -->
      <section v-if="mode === 'consumer-track'" class="page-section">
        <h2 class="section-label">我的订单（{{ orders.length }}）</h2>
        <div v-if="orders.length === 0" class="wb-empty">还没有订单。</div>
        <div v-else class="wb-list">
          <article v-for="item in orders" :key="item.id" class="wb-card">
            <div class="wb-card-main"><strong>{{ item.productName }}</strong><span class="wb-tag ok">{{ statusText[item.status] }}</span></div>
            <p>{{ item.quantityKg }}kg · ¥{{ item.amount }} · {{ formatTime(item.createdAt) }}</p>
          </article>
        </div>
      </section>

      <!-- 审计 -->
      <section v-if="mode === 'auditor-audit'" class="page-section">
        <h2 class="section-label">货物链路</h2>
        <div v-if="goods.length === 0" class="wb-empty">暂无货物。</div>
        <div v-else class="wb-list">
          <article v-for="item in goods" :key="item.id" class="wb-card">
            <div class="wb-card-main">
              <strong>{{ item.name }}</strong>
              <span class="wb-tag" :class="statusClass[item.status]">{{ statusText[item.status] }}</span>
            </div>
            <p>{{ item.farmerName }} · {{ item.quantityKg }}kg · {{ item.id }}</p>
            <p v-if="item.reason" class="wb-reason">驳回原因：{{ item.reason }}</p>
          </article>
        </div>
        <h2 class="section-label wb-gap">最近留痕</h2>
        <div class="wb-list">
          <article v-for="item in audit.slice(0, 8)" :key="item.id" class="wb-card">
            <div class="wb-card-main"><strong>{{ item.detail }}</strong><span class="wb-tag">{{ item.actor }}</span></div>
            <p>{{ formatTime(item.createdAt) }} · {{ item.id }}</p>
          </article>
        </div>
      </section>

      <!-- 审计日志 -->
      <section v-if="mode === 'auditor-logs'" class="page-section">
        <h2 class="section-label">全部留痕（{{ audit.length }}）</h2>
        <div v-if="audit.length === 0" class="wb-empty">暂无审计记录。</div>
        <div v-else class="wb-list">
          <article v-for="item in audit" :key="item.id" class="wb-card">
            <div class="wb-card-main"><strong>{{ item.detail }}</strong><span class="wb-tag">{{ item.actor }}</span></div>
            <p>{{ formatTime(item.createdAt) }} · {{ item.type }} · {{ item.targetId }}</p>
          </article>
        </div>
      </section>

      <p v-if="isLocalMode" class="section-note wb-footer">
        本地闭环数据仅存于 `dashboard/server/data.json`（已忽略提交）。
        <button class="btn btn-ghost" :disabled="busy" @click="reset">重置本地数据</button>
      </p>
    </template>
  </div>
</template>

<style scoped>
.notice { margin-top: var(--space-4); padding: var(--space-3) var(--space-4); border-radius: var(--radius-sm); border: 1px solid var(--color-border-strong); font-size: var(--text-sm); }
.notice.bad { color: var(--danger); background: var(--danger-soft); border-color: var(--danger); }
.wb-form { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-3); margin-top: var(--space-4); }
.wb-form label, .wb-inline { display: flex; flex-direction: column; gap: var(--space-1); font-size: var(--text-xs); color: var(--muted); }
.wb-form input, .wb-inline input { min-height: 40px; min-width: 120px; padding: var(--space-2) var(--space-3); border: 1px solid var(--color-border-strong); border-radius: var(--radius-sm); background: var(--card); color: var(--ink); font: inherit; }
.wb-gap { margin-top: var(--space-6); }
.wb-list { display: grid; gap: var(--space-3); margin-top: var(--space-3); }
.wb-card { padding: var(--space-4); border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--card); }
.wb-card-main { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); }
.wb-card p { margin-top: var(--space-2); font-size: var(--text-xs); color: var(--muted); }
.wb-reason { color: var(--danger) !important; }
.wb-tag { display: inline-flex; align-items: center; min-height: 22px; padding: 0 var(--space-2); border-radius: var(--radius-pill); border: 1px solid var(--color-border); color: var(--muted); font-size: var(--text-xs); }
.wb-tag.ok { color: var(--brand); border-color: var(--color-primary-mid); background: var(--brand-soft); }
.wb-tag.warn { color: var(--color-accent-ink); border-color: var(--accent); background: var(--accent-soft); }
.wb-tag.bad { color: var(--danger); border-color: var(--danger); background: var(--danger-soft); }
.wb-tag.muted { color: var(--muted); background: var(--color-surface-muted); }
.wb-actions { display: flex; gap: var(--space-2); margin-top: var(--space-3); }
.wb-empty { margin-top: var(--space-3); padding: var(--space-4); border: 1px dashed var(--color-border-strong); border-radius: var(--radius-sm); color: var(--muted); font-size: var(--text-sm); }
.wb-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); }
</style>
