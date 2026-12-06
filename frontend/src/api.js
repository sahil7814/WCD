const KEY = 'wcd_token'
export const getToken = () => sessionStorage.getItem(KEY)
export const setToken = (t) => (t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY))

export class ApiError extends Error {
  constructor(message, status, errors) { super(message); this.status = status; this.errors = errors || {} }
}

export async function api(path, { method = 'GET', body, params } = {}) {
  const qs = params ? '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)).toString() : ''
  const res = await fetch('/api' + path + qs, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  })
  if (res.status === 401 && getToken()) { setToken(null); window.dispatchEvent(new Event('wcd-logout')) }
  const data = await res.json().catch(() => ({}))
  if (res.status === 403 && data.code === 'PASSWORD_CHANGE_REQUIRED') window.dispatchEvent(new Event('wcd-pwchange'))
  if (!res.ok) throw new ApiError(data.message || 'Request failed', res.status, data.errors)
  return data
}

export async function download(path, params, filename) {
  const qs = '?' + new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v !== '' && v != null)).toString()
  const res = await fetch('/api' + path + qs, { headers: { Authorization: `Bearer ${getToken()}` } })
  if (!res.ok) throw new Error('Export failed')
  const url = URL.createObjectURL(await res.blob())
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  a.click(); URL.revokeObjectURL(url)
}
