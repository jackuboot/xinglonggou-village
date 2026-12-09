/**
 * 消费者移动端 E2E：375×667 画布验证逛村货、搜索、详情与下单。
 * 使用本地演示数据（?local=1），不依赖云端登录。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'

const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '')
const API = `${APP}/api/local`
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = Number(process.env.CDP_PORT || 9336)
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
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }

  async text() {
    return (await this.evaluate('document.body.innerText')) || ''
  }

  async waitForText(text, timeout = 8000) {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      if ((await this.text()).includes(text)) return
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new Error(`timeout waiting for text: ${text}`)
  }

  async waitFor(expression, label, timeout = 6000) {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      if (await this.evaluate(expression)) return
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    throw new Error(`timeout waiting for: ${label}`)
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

  await action('dev-local', 'reset')
  await action('dev-local', 'farmer.submit', {
    type: 'produce',
    name: '移动端黄瓜',
    quantityKg: 5,
    harvestDate: '2026-12-09',
  })
  const goods = (await request('/state')).goods.find((item) => item.name === '移动端黄瓜')
  await action('dev-local', 'keeper.review', { id: goods.id, decision: 'approve' })
  const batch = await action('dev-local', 'keeper.batch', { id: goods.id, pricePerKg: 3.6, stockKg: 5 })

  const profile = mkdtempSync(join(tmpdir(), 'dashboard-consumer-'))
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

    const results = []

    await cdp.navigate(`${APP}/?local=1&uid=dev-consumer#/consumer`)
    await cdp.waitForText('逛村货')
    await cdp.waitForText('移动端黄瓜')
    const width = await cdp.evaluate('({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth })')
    assert(width.inner === VIEWPORT.width, `viewport should be 375, got ${width.inner}`)
    assert(width.scroll <= VIEWPORT.width + 1, `page should not overflow horizontally: ${width.scroll}`)
    results.push('375×667 首屏无横向溢出，可售村货可见')

    await cdp.evaluate(`(() => {
      const input = document.querySelector('input[type="search"]');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(input, '黄瓜');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    await cdp.waitForText('移动端黄瓜')
    await cdp.evaluate(`(() => {
      const input = document.querySelector('input[type="search"]');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(input, '不存在的货');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    await cdp.waitForText('没有匹配的村货')
    results.push('搜索可筛选，空结果有提示')

    await cdp.evaluate(`location.hash = '#/consumer/product/${batch.id}'`)
    await cdp.waitForText('立即下单')
    await cdp.waitForText('可信分')
    const detailWidth = await cdp.evaluate('document.documentElement.scrollWidth')
    assert(detailWidth <= VIEWPORT.width + 1, `detail should not overflow horizontally: ${detailWidth}`)
    results.push('商品详情在 375 宽度下可用')

    await cdp.evaluate(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '立即下单');
      if (b) b.click();
    })()`)
    await cdp.waitForText('下单成功')
    results.push('详情页可直接下单')

    console.log('browser consumer mobile E2E passed:')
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
  console.error('browser consumer mobile E2E failed:', error.message)
  process.exit(1)
})
