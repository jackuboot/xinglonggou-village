/**
 * CloudBase SDK 初始化（v3 / PG 模式）。
 * 全站唯一初始化点：auth 负责登录会话，rdb 负责 CloudBase PostgreSQL。
 * accessKey 是前端公开的 publishable key，不是服务端密钥。
 */
import cloudbase from '@cloudbase/js-sdk/app'
import { registerAuth } from '@cloudbase/js-sdk/auth'
import { registerDatabase } from '@cloudbase/js-sdk/database'
import { registerFunctions } from '@cloudbase/js-sdk/functions'
import { registerMySQL } from '@cloudbase/js-sdk/mysql'
import { ENV_ID, REGION, PUBLISHABLE_KEY } from './config'

let app = null
let auth = null
let db = null
let rdb = null
let initError = ''

try {
  app = cloudbase.init({
    env: ENV_ID,
    region: REGION,
    accessKey: PUBLISHABLE_KEY,
    auth: { detectSessionInUrl: false },
  })
  if (typeof app.auth !== 'function') registerAuth(app)
  if (typeof app.database !== 'function') registerDatabase(app)
  if (typeof app.callFunction !== 'function') registerFunctions(app)
  if (typeof app.rdb !== 'function') registerMySQL(app)

  auth = typeof app.auth === 'function' ? app.auth() : app.auth
  db = typeof app.database === 'function' ? app.database() : app.database
  rdb = typeof app.rdb === 'function' ? app.rdb() : app.rdb
} catch (e) {
  initError = (e && e.message) ? e.message : String(e)
  console.error('[cloudbase] SDK 初始化失败：', e)
}

/** 兼容旧调用：仍可调用云函数（当前生产数据走 rdb，不依赖此函数） */
async function callFunction(name, data) {
  if (!app || typeof app.callFunction !== 'function') {
    throw new Error(initError || 'SDK 未初始化，无法调用云函数')
  }
  const resp = await app.callFunction({ name, data })
  if (resp && resp.code) {
    throw Object.assign(new Error(resp.message || '云函数调用失败'), { code: resp.code, requestId: resp.requestId })
  }
  return resp ? resp.result : null
}

export { app, auth, db, rdb, callFunction, initError }
