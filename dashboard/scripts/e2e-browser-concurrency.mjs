import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'

const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '')
const API = `${APP}/api/local`
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = Number(process.env.CDP_PORT || 9334)

if (!existsSync(CHROME)) throw new Error(`Chrome not found: ${CHROME}`)

async function request(path, { uid = 'dev-local', method = 'GET', body } = {}) {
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
    const error = new Error((payload.error && payload.error.message) || `HTTP ${response.status}`)
    error.status = response.status
    throw error
  }
  return payload.data
}

const state = () => request('/state')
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
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'evaluate failed')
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
      if ((await this.text()).includes(text)) return
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new Error(`timeout waiting for text: ${text}`)
  }

  async clickTwice(text) {
    const result = await this.evaluate(`(() => {
      const el = Array.from(document.querySelectorAll('button')).find((node) => node.textContent.trim() === ${JSON.stringify(text)});
      if (!el) return 0;
      el.click();
      el.click();
      return 2;
    })()`)
    if (result !== 2) throw new Error(`button not found: ${text}`)
  }

  async click(text) {
    const result = await this.evaluate(`(() => {
      const el = Array.from(document.querySelectorAll('button')).find((node) => node.textContent.trim() === ${JSON.stringify(text)});
      if (!el) return false;
      el.click();
      return true;
    })()`)
    if (!result) throw new Error(`button not found: ${text}`)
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

  const profile = mkdtempSync(join(tmpdir(), 'dashboard-concurrency-'))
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

  const pages = []
  try {
    let target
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

    const page = new Cdp(target.webSocketDebuggerUrl)
    await page.ready
    await page.send('Page.enable')
    await page.send('Runtime.enable')
    pages.push(page)

    const results = []

    // 1. 农户连续双击提交：同一意图只生成一条
    await action('dev-local', 'reset')
    await page.navigate(`${APP}/?local=1&uid=dev-local#/farmer/products`)
    await page.waitForText('我的农产')
    await page.evaluate(`(() => {
      const inputs = Array.from(document.querySelectorAll('.wb-form input'));
      const set = (el, value) => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };
      set(inputs[0], 'E2E黄瓜');
      set(inputs[1], '20');
      set(inputs[2], '2026-12-07');
      return inputs.length;
    })()`)
    await page.clickTwice('提交审核')
    await new Promise((resolve) => setTimeout(resolve, 1200))
    let current = await state()
    const submitted = current.goods.filter((item) => item.name === 'E2E黄瓜')
    assert(submitted.length === 1, `double submit should create 1 good, got ${submitted.length}`)
    assert(current.goods.length === 3, `seed 2 + submitted 1 expected, got ${current.goods.length}`)
    results.push('农户双击提交只生成 1 条货物')

    // 2. 入库员连续双击通过：只写一次审核审计
    await action('dev-local', 'reset')
    await page.navigate(`${APP}/?local=1&uid=dev-local#/keeper/intake`)
    try {
      await page.waitForText('待审核（1）')
    } catch (error) {
      console.error('KEEPER PAGE BODY:', (await page.text()).slice(0, 800))
      throw error
    }
    await page.clickTwice('通过')
    await new Promise((resolve) => setTimeout(resolve, 1200))
    current = await state()
    const approved = current.goods.find((item) => item.id === 'G-1001')
    assert(approved.status === 'approved', 'G-1001 should be approved')
    const approveAudit = current.audit.filter((item) => item.type === 'goods.approved' && item.targetId === 'G-1001')
    assert(approveAudit.length === 1, `approve audit should be 1, got ${approveAudit.length}`)
    results.push('入库员双击通过只写 1 次审核审计')

    // 3. 消费者连续双击下单：只生成 1 个订单、只扣 1 次库存
    await action('dev-local', 'reset')
    await action('dev-local', 'keeper.review', { id: 'G-1001', decision: 'approve' })
    const batch = await action('dev-local', 'keeper.batch', { id: 'G-1001', pricePerKg: 3.6, stockKg: 5 })
    await page.navigate(`${APP}/?local=1&uid=dev-local#/consumer/orders`)
    await page.waitForText('可售批次（1）')
    await page.clickTwice('下单')
    await new Promise((resolve) => setTimeout(resolve, 1200))
    current = await state()
    assert(current.orders.length === 1, `double order should create 1 order, got ${current.orders.length}`)
    const afterBatch = current.batches.find((item) => item.id === batch.id)
    assert(afterBatch.stockKg === 4, `stock should be 4, got ${afterBatch.stockKg}`)
    results.push('消费者双击下单只生成 1 单、只扣 1 次库存')

    // 4. 两个浏览器页签并发抢最后 1 件：不能超卖
    await action('dev-local', 'reset')
    await action('dev-local', 'keeper.review', { id: 'G-1001', decision: 'approve' })
    const lastBatch = await action('dev-local', 'keeper.batch', { id: 'G-1001', pricePerKg: 3.6, stockKg: 1 })
    await page.navigate(`${APP}/?local=1&uid=dev-local#/consumer/orders`)
    await page.waitForText('可售批次（1）')
    const frameUrl = `${APP}/?local=1&uid=dev-local#/consumer/orders`
    const [frameBase, frameHash] = frameUrl.split('#')
    await page.evaluate(`(() => {
      const frame = document.createElement('iframe');
      frame.id = 'second-workbench';
      frame.src = ${JSON.stringify(`${frameBase}&t=`)} + Date.now() + ${JSON.stringify(`#${frameHash}`)};
      frame.style.width = '900px';
      frame.style.height = '600px';
      frame.style.border = '0';
      document.body.appendChild(frame);
      return true;
    })()`)
    const frameReady = async () => {
      for (let i = 0; i < 40; i += 1) {
        const text = await page.evaluate(`document.getElementById('second-workbench')?.contentDocument?.body?.innerText || ''`)
        if (text.includes('可售批次（1）')) return
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
      throw new Error('second iframe did not load')
    }
    await frameReady()
    await Promise.all([
      page.click('下单'),
      page.evaluate(`(() => {
        const frame = document.getElementById('second-workbench');
        const btn = Array.from(frame.contentDocument.querySelectorAll('button')).find((node) => node.textContent.trim() === '下单');
        if (!btn) return false;
        btn.click();
        return true;
      })()`),
    ])
    await new Promise((resolve) => setTimeout(resolve, 1500))
    current = await state()
    assert(current.orders.length === 1, `concurrent order should create 1 order, got ${current.orders.length}`)
    const sold = current.batches.find((item) => item.id === lastBatch.id)
    assert(sold.stockKg === 0 && sold.status === 'sold_out', 'last item should be sold out exactly once')
    results.push('两个页签并发抢最后 1 件不超卖')

    console.log('browser concurrency/idempotency E2E passed:')
    results.forEach((item, index) => console.log(`  ${index + 1}. ${item}`))
  } finally {
    pages.forEach((page) => page.close())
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
  console.error('browser concurrency/idempotency E2E failed:', error.message)
  process.exit(1)
})
