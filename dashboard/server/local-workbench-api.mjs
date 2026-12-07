/**
 * 本地工作台 HTTP 适配层：Vite dev 中间件 + JSON 仓储。
 * 业务规则在 workbench-core.mjs，持久化/事务/幂等缓存在 workbench-repository.mjs；
 * 本文件只负责取身份、解析请求、回包。
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createWorkbench, HttpError, USERS } from './workbench-core.mjs'
import { createJsonRepository } from './workbench-repository.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const workbench = createWorkbench({
  repository: createJsonRepository({ dataFile: join(root, 'data.json') }),
})

/** 本地演示身份从请求头读取；生产环境身份只从 TCB_UUID 读取。 */
function actorOf(req) {
  const uid = String(req.headers['x-local-uid'] || 'dev-local')
  const actor = USERS[uid]
  if (!actor) throw new HttpError(401, 'IDENTITY_INVALID', '未知本地身份')
  return actor
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
      if (raw.length > 1024 * 1024) reject(new Error('请求体过大'))
    })
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

export function localWorkbenchApi() {
  return {
    name: 'local-workbench-api',
    configureServer(server) {
      server.middlewares.use('/api/local', async (req, res, next) => {
        try {
          if (req.method === 'GET' && req.url === '/state') {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify({ ok: true, data: workbench.snapshot() }))
            return
          }
          if (req.method === 'POST' && req.url === '/action') {
            const body = await readBody(req)
            const result = workbench.act(body.action, body.payload, actorOf(req))
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify(result))
            return
          }
          if (req.method === 'GET' && req.url === '/health') {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify({ ok: true, data: { service: 'local-workbench-api' } }))
            return
          }
          next()
        } catch (error) {
          res.statusCode = error.status || 400
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ ok: false, error: { code: error.code || 'LOCAL_ERROR', message: error.message } }))
        }
      })
    },
  }
}
