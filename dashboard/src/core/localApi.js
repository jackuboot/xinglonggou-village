/**
 * 本地生产闭环 API（仅 Vite dev 插件提供）。
 * 与未来云函数契约保持同一形状：{ ok, data } / { ok:false, error }。
 */
function localUid() {
  if (!import.meta.env.DEV || typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('uid') || 'dev-local'
}

async function request(path, options = {}) {
  const uid = localUid()
  const response = await fetch(`/api/local${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(uid ? { 'x-local-uid': uid } : {}),
    },
    ...options,
  })
  const payload = await response.json()
  if (!response.ok || payload.ok === false) {
    throw new Error((payload.error && payload.error.message) || `HTTP ${response.status}`)
  }
  return payload.data
}

export function getLocalState() {
  return request('/state')
}

export function localAction(action, payload = {}) {
  return request('/action', {
    method: 'POST',
    body: JSON.stringify({ action, payload }),
  })
}

export async function resetLocalState() {
  await localAction('reset')
  return getLocalState()
}
