/**
 * Bark client. One function: POST a JSON notification to `<barkUrl>/push`-compatible endpoint.
 *
 * Bark accepts POST {title, body, level, group, url, ...} at the device URL
 * (https://api.day.app/<key>). It answers {code: 200, message: "success"} on success.
 */

export const LEVELS = ['active', 'timeSensitive', 'passive']

/**
 * Normalize the configured device URL: trim, drop trailing slashes, require https.
 * @param {string | undefined} raw
 * @returns {string | undefined}
 */
export function normalizeBarkUrl(raw) {
  const value = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : ''
  if (!value) return undefined
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('barkUrl is not a valid URL')
  }
  if (parsed.protocol !== 'https:') throw new Error('barkUrl must use https')
  if (parsed.pathname.split('/').filter(Boolean).length === 0) throw new Error('barkUrl must include the device key, e.g. https://api.day.app/<key>')
  return value
}

/**
 * Send one notification.
 * @param {string} barkUrl - normalized device URL
 * @param {{title?: string, body: string, level?: string, url?: string}} message
 * @param {{group?: string, timeoutMs?: number, signal?: AbortSignal, fetch?: typeof fetch}} [opts]
 * @returns {Promise<{ok: true}>}
 */
export async function sendBark(barkUrl, message, opts = {}) {
  const doFetch = opts.fetch ?? fetch
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 10_000)
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
  const payload = { body: message.body, group: opts.group ?? 'dsh' }
  if (message.title) payload.title = message.title
  if (message.level) payload.level = message.level
  if (message.url) payload.url = message.url

  let response
  try {
    response = await doFetch(barkUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload),
      signal,
    })
  } catch (error) {
    // Never echo the URL: it contains the device key.
    throw new Error(`Bark request failed: ${error?.name === 'TimeoutError' ? 'timed out' : error?.message ?? error}`)
  }
  let data
  try {
    data = await response.json()
  } catch {
    data = undefined
  }
  if (!response.ok || data?.code !== 200) {
    throw new Error(`Bark rejected the push: HTTP ${response.status}${data?.message ? `, ${data.message}` : ''}`)
  }
  return { ok: true }
}
