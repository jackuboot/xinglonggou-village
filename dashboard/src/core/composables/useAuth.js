/**
 * 认证层：CloudBase Auth v3（Supabase 风格，账号密码登录）。
 * 登录态用 auth.getSession() 判断；角色从 PG user_roles 读取（RLS 只能读自己）。
 * 本地演示模式（dev + ?local=1）不经过 CloudBase。
 */
import { reactive } from 'vue'
import { auth, initError } from '../cloudbase'
import { getMyAuth } from '../db'
import { effectiveRoles } from '../roles'

const LOCAL_MODE =
  import.meta.env.DEV &&
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('local') === '1'
const LOCAL_USERS = {
  'dev-local': { uid: 'dev-local', name: '本地农户', villageId: 'village-xinglonggou', roles: ['farmer', 'keeper', 'consumer', 'auditor', 'admin'] },
  'dev-other': { uid: 'dev-other', name: '邻村农户', villageId: 'village-other', roles: ['farmer', 'keeper'] },
  'dev-farmer': { uid: 'dev-farmer', name: '本地农户（仅农户）', villageId: 'village-xinglonggou', roles: ['farmer'] },
  'dev-keeper': { uid: 'dev-keeper', name: '邻村入库员', villageId: 'village-other', roles: ['keeper'] },
  'dev-consumer': { uid: 'dev-consumer', name: '本地消费者', villageId: 'village-city', roles: ['consumer'] },
  'dev-auditor': { uid: 'dev-auditor', name: '县审计员', villageId: 'village-county', roles: ['auditor'] },
}

const state = reactive({
  ready: false,
  loggedIn: false,
  user: null,
  roles: [],
  rolesLoaded: false,
})

function phoneOf(u) {
  if (!u) return ''
  const meta = u.user_metadata || {}
  return u.phoneNumber || u.phone_number || u.phone || meta.phone || ''
}

function uidOf(u) {
  if (!u) return ''
  return u.id || u.uid || u.user_id || u.sub || u.userId || ''
}

function usernameOf(u) {
  if (!u) return ''
  const meta = u.user_metadata || {}
  return meta.username || u.name || meta.name || u.username || u.email || phoneOf(u) || uidOf(u)
}

async function loadRoles() {
  try {
    const current = await getMyAuth()
    state.roles = effectiveRoles(current.roles)
    if (state.user) {
      state.user = {
        ...state.user,
        villageId: current.villageId || '',
        ...(current.name ? { name: current.name } : {}),
      }
    }
  } catch (e) {
    state.roles = effectiveRoles([])
  } finally {
    state.rolesLoaded = true
  }
}

async function applySession(session) {
  const user = session && session.user
  if (user) {
    state.user = user
    state.loggedIn = true
    await loadRoles()
  } else {
    state.user = null
    state.loggedIn = false
    state.roles = []
    state.rolesLoaded = true
  }
}

async function restore() {
  if (!auth) {
    state.ready = true
    state.rolesLoaded = true
    return
  }
  try {
    const { data } = await auth.getSession()
    await applySession(data && data.session)
  } catch (e) {
    await applySession(null)
  } finally {
    state.ready = true
  }
}

if (LOCAL_MODE) {
  state.ready = true
  state.loggedIn = true
  const localUid = new URLSearchParams(window.location.search).get('uid') || 'dev-local'
  const localUser = LOCAL_USERS[localUid] || LOCAL_USERS['dev-local']
  state.user = { ...localUser, phoneNumber: '13800000000' }
  state.roles = localUser.roles
  state.rolesLoaded = true
} else {
  restore()
}

function friendlyError(e) {
  const raw = String((e && (e.message || e.msg || e.error_description)) || e || '未知错误')
  if (/invalid login credentials|invalid credentials|账号或密码|密码错误/i.test(raw)) {
    return '账号或密码不正确，请重新输入。'
  }
  if (/user not found|用户不存在/i.test(raw)) {
    return '账号不存在，请先在控制台创建账号。'
  }
  if (/email|phone/i.test(raw) && /not confirmed|未验证/i.test(raw)) {
    return '账号尚未验证：请先在 CloudBase 控制台完成账号验证。'
  }
  if (/phone|短信|sms/i.test(raw) && /(not enabled|未开启|未配置|provider|服务商|template|签名)/i.test(raw)) {
    return '短信登录尚未配置完成：请先在 CloudBase 控制台「身份认证 → 登录方式 → 短信验证码登录」中填入腾讯云短信的 SdkAppId、签名与模板。'
  }
  if (/network|fetch|Failed to fetch/i.test(raw)) {
    return '网络不可用，请检查网络后重试。'
  }
  return raw
}

/** 账号密码登录（当前新环境使用 username/password） */
async function login(username, password) {
  if (!auth) throw new Error(initError || 'CloudBase 未初始化')
  const { data, error } = await auth.signInWithPassword({
    username: String(username || '').trim(),
    password: String(password || ''),
  })
  if (error) throw error
  await applySession(data && data.session)
  state.ready = true
  if (!state.loggedIn) throw new Error('登录未建立会话，请重试')
}

/** 发送手机验证码；返回 signInWithOtp 的 data（含 verifyOtp 回调） */
async function sendPhoneCode(phoneE164) {
  if (!auth) throw new Error(initError || 'CloudBase 未初始化')
  const { data, error } = await auth.signInWithOtp({ phone: phoneE164 })
  if (error) throw error
  return data
}

/** 校验手机验证码并建立会话 */
async function verifyPhoneCode(otpData, code) {
  if (!otpData || typeof otpData.verifyOtp !== 'function') {
    throw new Error('验证码会话已失效，请重新获取')
  }
  const { data, error } = await otpData.verifyOtp({ token: String(code || '').trim() })
  if (error) throw error
  await applySession(data && data.session)
  state.ready = true
  if (!state.loggedIn) await restore()
  if (!state.loggedIn) throw new Error('验证码登录未建立会话，请重试')
}

async function logout() {
  if (LOCAL_MODE) {
    state.loggedIn = false
    state.user = null
    state.roles = []
    return
  }
  if (!auth) return
  try {
    await auth.signOut()
  } finally {
    state.user = null
    state.loggedIn = false
    state.roles = []
  }
}

function maskPhone(p) {
  const s = String(p || '')
  const m = s.match(/^(\+?\d{2,3})?(\d{3})\d{4}(\d{4})$/)
  return m ? `${m[1] || ''}${m[2]}****${m[3]}` : (s || '已登录')
}

export function useAuth() {
  return { state, login, sendPhoneCode, verifyPhoneCode, logout, friendlyError, maskPhone, phoneOf, uidOf, usernameOf, loadRoles, restore }
}
