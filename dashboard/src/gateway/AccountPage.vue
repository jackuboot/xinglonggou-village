<script setup>
/**
 * 账号页：顶部身份卡 + UID + 账号信息 + 单项操作。
 * 移动优先，375×667 下不出现横向溢出；桌面保持 40rem 阅读宽度。
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '@/core/components/Icon.vue'
import { useAuth } from '@/core/composables/useAuth'
import { useToast } from '@/core/composables/useToast'
import { ROLES, availableWorkspaces } from '@/core/roles'
import { villageName, loadVillages } from '@/core/villages'
import { BRAND, SITE_URL } from '@/core/config'

const route = useRoute()
const router = useRouter()
const { state, maskPhone, phoneOf, uidOf, usernameOf, logout } = useAuth()
const { toast } = useToast()

const role = computed(() => ROLES[route.path.split('/')[1]] || null)
const displayName = computed(() => usernameOf(state.user) || maskPhone(phoneOf(state.user)) || '已登录')
const displayPhone = computed(() => maskPhone(phoneOf(state.user)))
const uid = computed(() => uidOf(state.user))
const myRoles = computed(() => state.roles.map(id => ROLES[id]).filter(Boolean))
const myVillage = computed(() => villageName(state.user && state.user.villageId) || '未指定')
const workspaces = computed(() => availableWorkspaces(state.roles))
const loggingOut = ref(false)

async function copyUid() {
  if (!uid.value) return
  try {
    await navigator.clipboard.writeText(uid.value)
    toast('已复制用户 UID')
  } catch (e) {
    toast('复制失败，请手动选择文本复制')
  }
}

function goSelect() {
  router.push('/select')
}

async function onLogout() {
  if (loggingOut.value) return
  loggingOut.value = true
  try {
    await logout()
    await router.replace('/login')
  } finally {
    loggingOut.value = false
  }
}

onMounted(loadVillages)
</script>

<template>
  <div class="page account">
    <section class="profile-card" aria-labelledby="profile-name">
      <span class="profile-avatar"><Icon name="user" :size="26" /></span>
      <div class="profile-main">
        <p class="profile-kicker">{{ role ? role.name : '工作台' }} · 我的</p>
        <h1 id="profile-name" class="profile-name">{{ displayName }}</h1>
        <p class="profile-meta">
          {{ myVillage }}
          <span aria-hidden="true">·</span>
          {{ myRoles.length }} 个身份
        </p>
      </div>
    </section>

    <section class="sheet" aria-labelledby="roles-heading">
      <div class="sheet-head">
        <h2 id="roles-heading">已开通身份</h2>
        <span v-if="workspaces.length > 1">{{ workspaces.length }} 个工作台</span>
      </div>
      <ul class="role-chips" aria-label="已开通身份">
        <li v-for="r in myRoles" :key="r.id" :data-role="r.id">
          <Icon :name="r.icon" :size="15" />{{ r.name }}
        </li>
      </ul>
      <button v-if="workspaces.length > 1" type="button" class="row-action primary-row" @click="goSelect">
        <Icon name="swap" :size="18" />
        <span>切换工作台</span>
        <Icon name="arrowRight" :size="16" class="row-arrow" />
      </button>
    </section>

    <section class="sheet" aria-labelledby="uid-heading">
      <div class="sheet-head">
        <h2 id="uid-heading">用户 UID</h2>
      </div>
      <div class="uid-row">
        <code>{{ uid || '—' }}</code>
        <button v-if="uid" type="button" class="copy-btn" @click="copyUid">
          <Icon name="doc" :size="15" />复制
        </button>
      </div>
      <p class="sheet-note">申请农户 / 入库员 / 审计员身份时，把这个 UID 提供给管理员。</p>
    </section>

    <section class="sheet" aria-labelledby="info-heading">
      <div class="sheet-head">
        <h2 id="info-heading">账号信息</h2>
      </div>
      <dl class="info-list">
        <div><dt>登录方式</dt><dd>账号密码</dd></div>
        <div v-if="displayPhone"><dt>手机号</dt><dd>{{ displayPhone }}</dd></div>
        <div><dt>所属村庄</dt><dd>{{ myVillage }}</dd></div>
        <div><dt>所属平台</dt><dd>{{ BRAND.name }}{{ BRAND.product }}</dd></div>
      </dl>
    </section>

    <section class="sheet" aria-labelledby="more-heading">
      <div class="sheet-head">
        <h2 id="more-heading">更多</h2>
      </div>
      <a class="row-action" :href="SITE_URL">
        <Icon name="leaf" :size="18" />
        <span>返回 {{ BRAND.name }}官网</span>
        <Icon name="arrowRight" :size="16" class="row-arrow" />
      </a>
      <button type="button" class="row-action danger-row" :disabled="loggingOut" :aria-busy="loggingOut" @click="onLogout">
        <Icon name="logout" :size="18" />
        <span>{{ loggingOut ? '退出中…' : '退出登录' }}</span>
      </button>
    </section>
  </div>
</template>

<style scoped>
.account { width: min(40rem, 100%); margin: 0 auto; min-width: 0; }

.profile-card {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-5);
  border-radius: 20px;
  color: var(--color-on-dark);
  background: var(--color-primary-deep);
}
.profile-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 58px;
  height: 58px;
  flex: none;
  border-radius: 50%;
  color: var(--color-primary-deep);
  background: var(--color-accent-soft);
}
.profile-main { min-width: 0; }
.profile-kicker { font-size: var(--text-xs); color: var(--color-on-dark-muted); }
.profile-name { margin-top: 2px; font-size: var(--text-xl); line-height: 1.25; overflow-wrap: anywhere; }
.profile-meta { margin-top: 4px; font-size: var(--text-xs); color: var(--color-on-dark-muted); }

.sheet {
  margin-top: var(--space-3);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: 16px;
  background: var(--color-surface);
}
.sheet-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); }
.sheet-head h2 { font-size: var(--text-sm); font-weight: 600; }
.sheet-head span { font-size: var(--text-xs); color: var(--color-text-muted); }
.sheet-note { margin-top: var(--space-2); font-size: var(--text-xs); line-height: 1.7; color: var(--color-text-muted); }

.role-chips { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-3); }
.role-chips li {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-pill);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--role-accent-ink, var(--color-primary));
  background: var(--role-accent-soft, var(--color-primary-soft));
}

.row-action {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: 46px;
  margin-top: var(--space-2);
  padding: var(--space-2) 0 0;
  border-top: 1px solid var(--color-border);
  font-size: var(--text-sm);
  color: var(--color-text);
  text-align: left;
  background: transparent;
}
.row-action span { flex: 1; min-width: 0; }
.row-arrow { flex: none; color: var(--color-text-muted); }
.primary-row { color: var(--color-primary); font-weight: 600; }
.danger-row { color: var(--color-danger); font-weight: 600; }
.danger-row:disabled { opacity: .6; }

.uid-row { display: flex; align-items: center; gap: var(--space-2); margin-top: var(--space-3); }
.uid-row code {
  flex: 1;
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  border-radius: 10px;
  font-size: var(--text-xs);
  color: var(--color-text-muted);
  background: var(--color-surface-muted);
  overflow-wrap: anywhere;
  user-select: all;
}
.copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  min-height: 36px;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-pill);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-primary);
  background: var(--color-surface);
}

.info-list { margin-top: var(--space-2); }
.info-list div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-4);
  padding-block: var(--space-2);
  border-top: 1px solid var(--color-border);
  font-size: var(--text-sm);
}
.info-list div:first-child { border-top: 0; }
.info-list dt { flex: none; color: var(--color-text-muted); }
.info-list dd { min-width: 0; text-align: right; overflow-wrap: anywhere; }

@media (hover: hover) {
  .row-action:hover { color: var(--color-primary); }
  .danger-row:hover { color: var(--color-danger); }
  .copy-btn:hover { border-color: var(--color-primary); background: var(--color-primary-soft); }
}
</style>
