/**
 * 登录链路浏览器 E2E（无头 Chrome，真实页面 + 真实路由守卫）。
 *
 * 覆盖：
 * 1. 未登录访问受保护路由统一回登录页；
 * 2. 手机号/验证码前端校验与按钮可用态；
 * 3. 登录页“本地闭环演示”入口直达工作台；
 * 4. 已登录访问 /login 自动回选择工作台；
 * 5. 本地演示身份进入对应分区，越权分区被拦截；
 * 6. 退出登录清除登录态，受保护路由不再放行。
 *
 * 边界：真实短信验证码登录依赖已部署并开启短信身份的 CloudBase 环境；
 * 新环境 hushed-lark 尚未部署，本脚本不发送短信、不点击真实登录，只验证前端表单、守卫与本地演示登录态。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'

const APP = (process.env.APP_URL || 'http://127.0.0.1:5173').replace(/\/$/, '')
const API = `${APP}/api/local`
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const PORT = Number(process.env.CDP_PORT || 9335)

if (!existsSync(CHROME)) throw new Error(`Chrome not found: ${CHROME}`)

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

  /** 在 hash 之前插入缓存参数，避免把路由 hash 拼坏 */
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

  async hash() {
    return (await this.evaluate('location.hash')) || ''
  }

  async waitForText(text, timeout = 8000) {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      if ((await this.text()).includes(text)) return true
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new Error(`timeout waiting for text: ${text}`)
  }

  async waitFor(expression, label, timeout = 6000) {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      if (await this.evaluate(expression)) return true
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
    throw new Error(`timeout waiting for: ${label}`)
  }

  async fill(selector, value) {
    const ok = await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`)
    if (!ok) throw new Error(`input not found: ${selector}`)
  }

  async blur(selector) {
    await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (el) el.dispatchEvent(new Event('blur', { bubbles: true }));
    })()`)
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

async function main() {
  await waitForServer()
  const profile = mkdtempSync(join(tmpdir(), 'dashboard-login-'))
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

    // 1. 未登录访问任意受保护路由，统一回登录页
    await cdp.navigate(`${APP}/#/farmer/products`)
    await cdp.waitForText('登录工作台')
    assert((await cdp.hash()) === '#/login', `farmer route should redirect to /login, got ${await cdp.hash()}`)
    await cdp.navigate(`${APP}/#/admin/users`)
    await cdp.waitForText('登录工作台')
    assert((await cdp.hash()) === '#/login', `admin route should redirect to /login, got ${await cdp.hash()}`)
    results.push('未登录访问农户/管理后台路由均回登录页')

    // 2. 登录表单初始态与手机号、验证码校验
    await cdp.waitFor(`!!document.querySelector('#phone') && !!document.querySelector('#code')`, 'login form')
    assert(await cdp.evaluate(`document.querySelector('.login-btn').disabled === true`), 'submit should start disabled')
    assert(await cdp.evaluate(`document.querySelector('.code-btn').disabled === true`), 'send-code should start disabled')
    assert((await cdp.text()).includes('本地闭环演示'), 'dev local demo link should be visible')

    await cdp.fill('#phone', '123')
    await cdp.blur('#phone')
    await cdp.waitForText('请输入有效的 11 位手机号')
    assert(await cdp.evaluate(`document.querySelector('.code-btn').disabled === true`), 'send-code should stay disabled for invalid phone')

    await cdp.fill('#phone', '13800000000')
    await cdp.waitFor(`document.querySelector('.code-btn').disabled === false`, 'send-code enabled')
    assert(await cdp.evaluate(`document.querySelector('.login-btn').disabled === true`), 'submit should stay disabled without code')

    await cdp.fill('#code', '12')
    await cdp.blur('#code')
    await cdp.waitForText('请输入短信中的 4 至 6 位数字验证码')
    assert(await cdp.evaluate(`document.querySelector('.login-btn').disabled === true`), 'submit should stay disabled for invalid code')

    await cdp.fill('#code', '123456')
    await cdp.waitFor(`document.querySelector('.login-btn').disabled === false`, 'submit enabled with valid phone and code')
    results.push('手机号/验证码校验与按钮可用态正确')

    // 3. 登录页“本地闭环演示”入口直达工作台
    const clicked = await cdp.evaluate(`(() => {
      const link = document.querySelector('.local-demo a');
      if (!link) return false;
      link.click();
      return true;
    })()`)
    assert(clicked, 'local demo link not found')
    await cdp.waitForText('我的农产')
    const demoHref = await cdp.evaluate('location.href')
    assert(demoHref.includes('local=1'), `local demo url should keep local=1, got ${demoHref}`)
    assert((await cdp.hash()) === '#/farmer/products', `local demo should land on farmer products, got ${await cdp.hash()}`)
    results.push('本地演示入口直达农户农产页')

    // 4. 已登录访问 /login 自动回选择工作台；身份数量与授权一致
    await cdp.navigate(`${APP}/?local=1&uid=dev-local#/login`)
    await cdp.waitForText('选择工作台')
    assert((await cdp.hash()) === '#/select', `logged-in /login should redirect to /select, got ${await cdp.hash()}`)
    await cdp.waitFor(`document.querySelectorAll('.role-entry').length === 5`, 'dev-local five workspaces')
    await cdp.navigate(`${APP}/?local=1&uid=dev-consumer#/login`)
    await cdp.waitForText('选择工作台')
    await cdp.waitFor(`document.querySelectorAll('.role-entry').length === 1`, 'dev-consumer one workspace')
    const consumerSelect = await cdp.text()
    assert(consumerSelect.includes('消费者') && !consumerSelect.includes('入库员'), 'dev-consumer should only see consumer workspace')
    results.push('已登录访问 /login 回选择工作台，身份数量随授权变化')

    // 5. 本地身份进入对应分区，越权分区被拦截
    await cdp.navigate(`${APP}/?local=1&uid=dev-consumer#/consumer/orders`)
    await cdp.waitForText('我的预约')
    await cdp.navigate(`${APP}/?local=1&uid=dev-consumer#/keeper/intake`)
    await cdp.waitForText('暂无访问权限')
    assert(!(await cdp.text()).includes('农产品入库'), 'consumer should not see keeper intake')
    await cdp.navigate(`${APP}/?local=1&uid=dev-auditor#/auditor/logs`)
    await cdp.waitForText('审计日志')
    results.push('本地身份进入对应分区，消费者越权访问入库台被拦截')

    // 6. 本地账号页从村庄字典显示村属；退出登录清除登录态
    await cdp.navigate(`${APP}/?local=1&uid=dev-consumer#/consumer/account`)
    await cdp.waitForText('所属村庄：城市')
    await cdp.navigate(`${APP}/?local=1&uid=dev-local#/select`)
    await cdp.waitForText('退出登录')
    await cdp.clickText('退出登录')
    await cdp.waitForText('登录工作台')
    const afterLogout = await cdp.text()
    assert(!afterLogout.includes('可用身份'), 'select page should be gone after logout')
    await cdp.evaluate(`location.hash = '#/farmer/products'`)
    await new Promise((resolve) => setTimeout(resolve, 1200))
    const guarded = await cdp.text()
    assert(guarded.includes('登录工作台'), 'protected route should stay on login after logout')
    assert(!guarded.includes('我的农产'), 'protected business content must not render after logout')
    results.push('本地账号页显示村属；退出登录后受保护路由不再放行')

    console.log('browser login E2E passed:')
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
  }
}

main().catch((error) => {
  console.error('browser login E2E failed:', error.message)
  process.exit(1)
})
