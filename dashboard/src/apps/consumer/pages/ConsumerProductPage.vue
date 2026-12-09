<script setup>
/** 消费者商品详情：村货信息 + 可信分 + 立即下单。 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '@/core/components/Icon.vue'
import { useToast } from '@/core/composables/useToast'
import { localAction } from '@/core/localApi'
import { getMarketBatch } from '../marketApi'

const route = useRoute()
const router = useRouter()
const { toast } = useToast()

const loading = ref(true)
const error = ref('')
const busy = ref(false)
const item = ref(null)
const quantity = ref(1)

const maxQty = computed(() => (item.value ? Math.max(1, Math.floor(item.value.stockKg)) : 1))
const amount = computed(() => (item.value ? item.value.pricePerKg * quantity.value : 0))

function money(value) {
  return `¥${Number(value || 0).toFixed(value % 1 === 0 ? 0 : 2)}`
}

function themeOf(value) {
  return (value && value.category) || 'vegetable'
}

function newKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `order-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    item.value = await getMarketBatch(route.params.batchId)
    if (!item.value) error.value = '这件村货不在可售清单里'
  } catch (e) {
    error.value = e.message || '村货加载失败'
  } finally {
    loading.value = false
  }
}

async function order() {
  if (!item.value || busy.value) return
  const qty = Number(quantity.value)
  if (!Number.isFinite(qty) || qty <= 0) { toast('请输入购买数量'); return }
  if (qty > item.value.stockKg) { toast('库存不足'); return }
  busy.value = true
  try {
    await localAction('consumer.order', {
      batchId: item.value.id,
      quantityKg: qty,
      idempotencyKey: newKey(),
    })
    toast('下单成功，去「预约」查看')
    router.push('/consumer/orders')
  } catch (e) {
    toast(e.message || '下单失败')
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="detail">
    <button type="button" class="back" @click="router.back()">
      <Icon name="arrowLeft" :size="18" />返回逛村货
    </button>

    <p v-if="loading" class="d-state">正在取这件村货…</p>
    <p v-else-if="error" class="d-state err">{{ error }}</p>

    <template v-else-if="item">
      <section class="hero" :class="`theme-${themeOf(item)}`">
        <span class="hero-char" aria-hidden="true">{{ item.name.slice(0, 1) }}</span>
        <div class="hero-score">
          <strong>{{ item.score == null ? '待评' : Number(item.score).toFixed(1) }}</strong>
          <small>可信分</small>
        </div>
      </section>

      <section class="head">
        <p class="d-kicker">{{ item.villageName }} · 村货直连</p>
        <h1>{{ item.name }}</h1>
        <p class="d-farmer">{{ item.farmerName }} · 采收 {{ item.harvestDate || '以实物为准' }}</p>
        <p class="d-price">{{ money(item.pricePerKg) }}<small>/kg</small><span>库存 {{ item.stockKg }}kg</span></p>
      </section>

      <section class="facts">
        <div><span>产地</span><strong>{{ item.villageName }}</strong></div>
        <div><span>类别</span><strong>{{ item.category === 'tea' ? '高山茶' : item.category === 'honey' ? '山蜂蜜' : item.category === 'rice' ? '生态米' : '时令蔬菜' }}</strong></div>
        <div><span>可信分</span><strong>{{ item.score == null ? '待评' : `${Number(item.score).toFixed(1)} 分` }}</strong></div>
        <div><span>批次</span><strong>{{ item.id }}</strong></div>
      </section>

      <section class="buy">
        <label class="qty">
          <span>购买数量</span>
          <input v-model.number="quantity" type="number" inputmode="decimal" min="1" :max="maxQty" />
          <em>kg</em>
        </label>
        <div class="total">
          <span>合计</span>
          <strong>{{ money(amount) }}</strong>
        </div>
        <button type="button" class="btn btn-primary btn-block" :disabled="busy" :aria-busy="busy" @click="order">
          {{ busy ? '提交中…' : '立即下单' }}
        </button>
        <p class="buy-note">下单后由村里安排自提或配送；当前为演示履约流程。</p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.detail { width: min(34rem, 100%); margin: 0 auto; min-width: 0; }
.back { display: inline-flex; align-items: center; gap: var(--space-1); min-height: var(--control-height); font-size: var(--text-sm); color: var(--color-text-muted); }
.d-state { margin-top: var(--space-6); font-size: var(--text-sm); color: var(--color-text-muted); }
.d-state.err { color: var(--color-danger); }

.hero { position: relative; display: flex; align-items: flex-end; justify-content: space-between; min-height: 210px; margin-top: var(--space-3); padding: var(--space-5); border-radius: 22px; }
.theme-tea { background: linear-gradient(145deg, var(--color-primary-soft), var(--color-primary-mid)); }
.theme-honey { background: linear-gradient(145deg, var(--color-accent-soft), var(--color-accent)); }
.theme-rice { background: linear-gradient(145deg, var(--color-paper), var(--color-paper-deep)); }
.theme-vegetable { background: linear-gradient(145deg, var(--color-success-soft), var(--color-primary-mid)); }
.hero-char { font-size: 92px; font-weight: 700; line-height: 1; color: var(--color-primary-deep); opacity: .82; }
.hero-score { text-align: right; color: var(--color-primary-deep); }
.hero-score strong { display: block; font-size: 40px; line-height: 1; }
.hero-score small { font-size: var(--text-xs); letter-spacing: .12em; }

.head { margin-top: var(--space-5); }
.d-kicker { font-size: var(--text-xs); color: var(--color-text-muted); }
.head h1 { margin-top: var(--space-1); font-size: var(--text-2xl); line-height: 1.25; }
.d-farmer { margin-top: var(--space-1); font-size: var(--text-sm); color: var(--color-text-muted); }
.d-price { margin-top: var(--space-3); font-size: 28px; font-weight: 700; color: var(--color-primary); }
.d-price small { margin-left: 2px; font-size: var(--text-xs); font-weight: 500; color: var(--color-text-muted); }
.d-price span { margin-left: var(--space-3); font-size: var(--text-xs); font-weight: 500; color: var(--color-text-muted); }

.facts { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); margin-top: var(--space-5); padding: var(--space-4); border: 1px solid var(--color-border); border-radius: 16px; background: var(--color-surface); }
.facts div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.facts span { font-size: var(--text-xs); color: var(--color-text-muted); }
.facts strong { font-size: var(--text-sm); font-weight: 600; overflow-wrap: anywhere; }

.buy { margin-top: var(--space-5); padding: var(--space-4); border-radius: 18px; background: var(--color-surface); border: 1px solid var(--color-border); }
.qty { display: flex; align-items: center; gap: var(--space-2); }
.qty span { font-size: var(--text-sm); color: var(--color-text-muted); }
.qty input { width: 88px; min-height: var(--control-height); padding: 0 var(--space-3); border: 1px solid var(--color-border-strong); border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text); font-size: var(--text-base); }
.qty em { font-style: normal; font-size: var(--text-sm); color: var(--color-text-muted); }
.total { display: flex; align-items: baseline; justify-content: space-between; margin: var(--space-4) 0 var(--space-3); }
.total span { font-size: var(--text-sm); color: var(--color-text-muted); }
.total strong { font-size: 24px; color: var(--color-primary); }
.buy-note { margin-top: var(--space-3); font-size: var(--text-xs); line-height: 1.7; color: var(--color-text-muted); }
</style>
