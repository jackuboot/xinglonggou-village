import { spawn } from 'node:child_process'
import { existsSync, rmSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'

const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '')
const API = `${APP}/api/local`
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = Number(process.env.CDP_PORT || 9333)

if (!existsSync(CHROME)) throw new Error(`Chrome not found: ${CHROME}`)

async function localRequest(path, { method = 'GET', body, uid = 'dev-local' } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(uid ? { 'x-local-uid': uid } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const payload = await response.json()
  if (!response.ok || payload.ok === false) {
    throw new Error((payload.error && payload.error.message) || `HTTP ${response.status}`)
  }
  return payload.data
}

const action = (uid, name, payload = {}) =>
  localRequest('/action', { method: 'POST', uid, body: { action: name, payload } })

async function waitForServer() {
  for (let i = 0; i < 30; i += 1) {
    try {
      const response = await fetch(`${API}/health`)
      if (response.ok) return
    } catch {
      /* retry */
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`dashboard dev server not reachable: ${APP}`)
}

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
      let message
      try {
        message = JSON.parse(String(raw))
      } catch {
        return
      }
      if (!message.id || !this.pending.has(message.id)) return
      const { resolve, reject } = this.pending.get(message.id)
      this.pending.delete(message.id)
      if (message.error) reject(new Error(message.error.message || 'CDP error'))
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
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || 'page evaluate failed')
    }
    return result.result.value
  }

  async navigate(url) {
    const [base, hash] = url.split('#')
    const separator = base.includes('?') ? '&' : '?'
    const next = `${base}${separator}t=${Date.now()}${hash ? `#${hash}` : ''}`
    await this.send('Page.navigate', { url: next })
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }

  async text() {
    return (await this.evaluate('document.body.innerText')) || ''
  }

  async waitForText(text, timeout = 8000) {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      if ((await this.text()).includes(text)) return true
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new Error(`timeout waiting for text: ${text}`)
  }

  async clickText(text) {
    const clicked = await this.evaluate(`(() => {
      const el = Array.from(document.querySelectorAll('button')).find((node) => node.textContent.trim() === ${JSON.stringify(text)});
      if (!el) return false;
      el.click();
      return true;
    })()`)
    if (!clicked) throw new Error(`button not found: ${text}`)
    return true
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

async function reset() {
  await action('dev-local', 'reset')
}

async function main() {
  await waitForServer()
  const profile = mkdtempSync(join(tmpdir(), 'dashboard-e2e-'))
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
        const response = await fetch(`http://127.0.0.1:${PORT}/json/list`)
        const pages = await response.json()
        target = pages.find((page) => page.type === 'page')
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

    const results = []

    // 1. 本村入库员只看到本村货物
    await reset()
    await cdp.navigate(`${APP}/?local=1&uid=dev-local#/keeper/intake`)
    await cdp.waitForText('大白菜')
    let body = await cdp.text()
    assert(!body.includes('土豆'), 'dev-local keeper should not see other-village potato')
    await cdp.clickText('通过')
    await cdp.waitForText('待审核（0）')
    results.push('本村入库员只看到本村货物，审核通过')

    // 2. 邻村入库员只看到邻村货物
    await reset()
    await cdp.navigate(`${APP}/?local=1&uid=dev-other#/keeper/intake`)
    await cdp.waitForText('土豆')
    body = await cdp.text()
    assert(!body.includes('大白菜'), 'dev-other keeper should not see xinglonggou cabbage')
    await cdp.clickText('通过')
    await cdp.waitForText('待审核（0）')
    results.push('邻村入库员只看到邻村货物，审核通过')

    // 3. 已上架的本村批次不会出现在邻村上架页
    await reset()
    await action('dev-local', 'keeper.review', { id: 'G-1001', decision: 'approve' })
    await action('dev-local', 'keeper.batch', { id: 'G-1001', pricePerKg: 3.6, stockKg: 120 })
    await cdp.navigate(`${APP}/?local=1&uid=dev-other#/keeper/listing`)
    await cdp.waitForText('待上架（0）')
    body = await cdp.text()
    assert(!body.includes('大白菜'), 'dev-other listing should not see xinglonggou batch')
    results.push('邻村上架页看不到本村批次')

    // 4. 仅农户身份访问入库台被路由守卫拦截
    await reset()
    await cdp.navigate(`${APP}/?local=1&uid=dev-farmer#/keeper/intake`)
    await cdp.waitForText('暂无访问权限')
    body = await cdp.text()
    assert(!body.includes('农产品入库'), 'dev-farmer should not see keeper intake')
    results.push('仅农户身份访问入库台被拦截')

    // 5. 消费者身份访问入库台被路由守卫拦截
    await reset()
    await cdp.navigate(`${APP}/?local=1&uid=dev-consumer#/keeper/intake`)
    await cdp.waitForText('暂无访问权限')
    results.push('消费者身份访问入库台被拦截')

    // 6. 邻村农户的农产页只显示本村数据
    await cdp.navigate(`${APP}/?local=1&uid=dev-other#/farmer/products`)
    await cdp.waitForText('土豆')
    body = await cdp.text()
    assert(!body.includes('大白菜'), 'dev-other farmer should not see xinglonggou cabbage')
    results.push('邻村农户只看到本村农产')

    console.log('browser UI cross-village E2E passed:')
    results.forEach((item, index) => console.log(`  ${index + 1}. ${item}`))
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
  console.error('browser UI cross-village E2E failed:', error.message)
  process.exit(1)
})
