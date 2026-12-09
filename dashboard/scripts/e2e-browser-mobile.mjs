/**
 * 工作台移动端适配 E2E：iPhone 6s 画布 375×667，遍历全部角色路由。
 * 断言：无横向溢出、底部导航项数正确；用于防止后续改动破坏移动适配。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'

const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '')
const API = `${APP}/api/local`
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = Number(process.env.CDP_PORT || 9337)
const VIEWPORT = { width: 375, height: 667 }

if (!existsSync(CHROME)) throw new Error(`Chrome not found: ${CHROME}`)

async function request(path, { uid = 'dev-local', method = 'GET', body } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(uid ? { 'x-local-uid': uid } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const payload = await response.json()
  if (!response.ok || payload.ok === false) {
    throw new Error((payload.error && payload.error.message) || `HTTP ${response.status}`)
  }
  return payload.data
}

const action = (uid, name, payload = {}) =>
  request('/action', { uid, method: 'POST', body: { action: name, payload } })

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url)
    this.id = 0
    this.pending = new Map()
    this.ready = new Promise((resolve, reject) => {
      this.ws.once('open', resolve)
      this.ws.once('error', reject)
    })
    this.ws.on('message', (raw) => {
      const message = JSON.parse(String(raw))
      if (!message.id || !this.pending.has(message.id)) return
      const { resolve, reject } = this.pending.get(message.id)
      this.pending.delete(message.id)
      if (message.error) reject(new Error(message.error.message))
      else resolve(message.result)
    })
  }

  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'evaluate failed')
    return result.result.value
  }

  async navigate(url) {
    const [base, hash] = url.split('#')
    const separator = base.includes('?') ? '&' : '?'
    await this.send('Page.navigate', { url: `${base}${separator}t=${Date.now()}${hash ? `#${hash}` : ''}` })
    await new Promise((resolve) => setTimeout(resolve, 1200))
  }

  close() {
    try {
      this.ws.close()
    } catch {
      /* noop */
    }
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

const ROUTES = [
  ['选择工作台', '/?local=1&uid=dev-local#/select', 0],
  ['农户首页', '/?local=1&uid=dev-local#/farmer', 4],
  ['我的农产', '/?local=1&uid=dev-local#/farmer/products', 4],
  ['我的服务', '/?local=1&uid=dev-local#/farmer/services', 4],
  ['农户账号', '/?local=1&uid=dev-local#/farmer/account', 4],
  ['入库台', '/?local=1&uid=dev-local#/keeper', 4],
  ['农产品入库', '/?local=1&uid=dev-local#/keeper/intake', 4],
  ['代理发布', '/?local=1&uid=dev-local#/keeper/listing', 4],
  ['入库员账号', '/?local=1&uid=dev-local#/keeper/account', 4],
  ['逛村货', '/?local=1&uid=dev-local#/consumer', 4],
  ['我的预约', '/?local=1&uid=dev-local#/consumer/orders', 4],
  ['服务跟踪', '/?local=1&uid=dev-local#/consumer/track', 4],
  ['消费者账号', '/?local=1&uid=dev-local#/consumer/account', 4],
  ['审计台', '/?local=1&uid=dev-local#/auditor', 4],
  ['入库审计', '/?local=1&uid=dev-local#/auditor/intake-audit', 4],
  ['审计日志', '/?local=1&uid=dev-local#/auditor/logs', 4],
  ['审计员账号', '/?local=1&uid=dev-local#/auditor/account', 4],
  ['管理总览', '/?local=1&uid=dev-local#/admin', 2],
  ['用户授权', '/?local=1&uid=dev-local#/admin/users', 2],
]

async function main() {
  for (let i = 0; i < 30; i += 1) {
    try {
      const response = await fetch(`${API}/health`)
      if (response.ok) break
    } catch {
      /* retry */
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }

  // 造一点数据，避免页面全空
  await action('dev-local', 'reset')
  await action('dev-local', 'farmer.submit', {
    type: 'produce',
    name: '移动适配黄瓜',
    quantityKg: 5,
    harvestDate: '2026-12-09',
  })
  const goods = (await request('/state')).goods.find((item) => item.name === '移动适配黄瓜')
  await action('dev-local', 'keeper.review', { id: goods.id, decision: 'approve' })
  await action('dev-local', 'keeper.batch', { id: goods.id, pricePerKg: 3.6, stockKg: 5 })

  const profile = mkdtempSync(join(tmpdir(), 'dashboard-mobile-'))
  const chrome = spawn(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--remote-allow-origins=*',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ], { stdio: 'ignore' })

  let cdp = null
  try {
    let target = null
    for (let i = 0; i < 40; i += 1) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
        target = list.find((item) => item.type === 'page')
        if (target) break
      } catch {
        /* retry */
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    if (!target) throw new Error('Chrome CDP target not available')

    cdp = new Cdp(target.webSocketDebuggerUrl)
    await cdp.ready
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT.width,
      height: VIEWPORT.height,
      deviceScaleFactor: 1,
      mobile: true,
    })

    const failures = []
    for (const [label, path, expectedTabs] of ROUTES) {
      await cdp.navigate(`${APP}${path}`)
      const metrics = await cdp.evaluate(`(() => ({
        scroll: document.documentElement.scrollWidth,
        inner: window.innerWidth,
        tabs: document.querySelectorAll('.tabbar .tab-item').length
      }))()`)
      if (metrics.inner !== VIEWPORT.width) failures.push(`${label}: viewport ${metrics.inner}`)
      if (metrics.scroll > VIEWPORT.width + 1) failures.push(`${label}: 横向溢出 ${metrics.scroll}px`)
      if (metrics.tabs !== expectedTabs) failures.push(`${label}: 底部导航 ${metrics.tabs} 项，应为 ${expectedTabs}`)
    }

    assert(failures.length === 0, failures.join('；'))

    // 固定应用壳：内容区滚动时，顶栏与底栏不跟着动，文档本身不滚动
    await cdp.navigate(`${APP}/?local=1&uid=dev-local#/admin/users`)
    await new Promise((resolve) => setTimeout(resolve, 500))
    const shell = await cdp.evaluate(`(() => {
      const content = document.querySelector('.content');
      const topbar = document.querySelector('.topbar');
      const tabbar = document.querySelector('.tabbar');
      if (content) content.scrollTop = 500;
      return {
        docScroll: window.scrollY,
        top: Math.round(topbar.getBoundingClientRect().top),
        bottom: Math.round(tabbar.getBoundingClientRect().bottom),
        inner: window.innerHeight,
      };
    })()`)
    assert(shell.docScroll === 0, `document should not scroll, got ${shell.docScroll}`)
    assert(shell.top === 0, `topbar should stay at top, got ${shell.top}`)
    assert(Math.abs(shell.bottom - shell.inner) <= 1, `tabbar should stay at bottom, got ${shell.bottom}/${shell.inner}`)

    console.log('browser mobile layout E2E passed:')
    ROUTES.forEach(([label], index) => console.log(`  ${index + 1}. ${label} 375×667 适配通过`))
    console.log(`  ${ROUTES.length + 1}. 内容区滚动时顶栏/底栏固定，文档不滚动`)
  } finally {
    if (cdp) cdp.close()
    chrome.kill()
    await new Promise((resolve) => setTimeout(resolve, 300))
    try {
      rmSync(profile, { recursive: true, force: true })
    } catch {
      /* noop */
    }
    await action('dev-local', 'reset').catch(() => {})
  }
}

main().catch((error) => {
  console.error('browser mobile layout E2E failed:', error.message)
  process.exit(1)
})
