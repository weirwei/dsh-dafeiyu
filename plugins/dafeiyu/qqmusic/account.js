/**
 * QQ Music account on top of @yakult-green-tea/qq-music-api's serverless `handleRequest`
 * (Web-standard Request in, Response out; nothing listens on a port). Its package root would start
 * a Koa server on import, so only the `/serverless` entry is used.
 *
 * Sessions are "sealed": the token is the encrypted credential. A login lasts about 3 days; the
 * library renews it only in the last 6 hours before expiry, and never past 30 days after the scan,
 * after which the user rescans. index.js checks hourly so the renewal window is not missed.
 * The token stays in this process and the store; nothing here returns it to a caller.
 */

const SESSION_HEADER = 'x-qq-session'
const REFRESH_WINDOW_MS = 6 * 60 * 60 * 1000
const QR_TTL_MS = 5 * 60 * 1000
export const CHANNELS = ['qq', 'wechat']

export class NotLoggedInError extends Error {
  constructor(message = 'QQ Music is not logged in') {
    super(message)
    this.name = 'NotLoggedInError'
  }
}

/**
 * @param {{ store: ReturnType<import('./store.js').createStore>, handleRequest: (req: Request, env: object) => Promise<Response>, now?: () => number }} deps
 */
export function createAccount({ store, handleRequest, now = Date.now }) {
  let envPromise
  const env = () => (envPromise ??= store.secret().then((secret) => ({ QQ_SESSION_SECRET: secret })))
  /** Pending QR logins by short id; the library's unikey carries QR-session cookies, so it stays here. */
  const pending = new Map()

  async function call(path, { method = 'GET', token } = {}) {
    const headers = token ? { [SESSION_HEADER]: token } : {}
    const response = await handleRequest(new Request(`http://qqmusic.local${path}`, { method, headers }), await env())
    let body
    try {
      body = await response.json()
    } catch {
      body = {}
    }
    return { status: response.status, body }
  }

  async function refresh(token) {
    const { status, body } = await call('/login/refresh', { method: 'POST', token })
    if (status !== 200 || !body?.data?.token) return null
    return { token: body.data.token, expiresAt: Number(body.data.expiresAt) || 0 }
  }

  /** The saved session, renewed when it is inside the refresh window; null when there is none or it lapsed. */
  async function session() {
    const saved = await store.readSession()
    if (!saved) return null
    if (saved.expiresAt && saved.expiresAt <= now()) {
      await store.clearSession()
      return null
    }
    if (!saved.expiresAt || saved.expiresAt - now() < REFRESH_WINDOW_MS) {
      const next = await refresh(saved.token)
      if (next) {
        const updated = { ...saved, ...next }
        if (next.token !== saved.token || next.expiresAt !== saved.expiresAt) await store.writeSession(updated)
        return updated
      }
      if (!saved.expiresAt) return saved
    }
    return saved
  }

  function prune() {
    for (const [id, entry] of pending) if (now() - entry.createdAt > QR_TTL_MS) pending.delete(id)
  }

  return {
    /** @returns {Promise<{ loggedIn: boolean, expiresAt?: number, loginAt?: number }>} */
    async status() {
      const current = await session()
      return current ? { loggedIn: true, expiresAt: current.expiresAt, loginAt: current.loginAt } : { loggedIn: false }
    },

    /** Starts a QR login. @returns {Promise<{ id: string, qrimg: string }>} qrimg is a data: URL */
    async createQr(channel) {
      if (!CHANNELS.includes(channel)) throw new Error(`channel must be one of ${CHANNELS.join(', ')}`)
      prune()
      const keyRes = await call(`/login/qr/key?channel=${channel}`)
      const key = keyRes.body?.data?.unikey
      if (!key) throw new Error(`QR key failed: ${keyRes.body?.message ?? keyRes.status}`)
      const imgRes = await call(`/login/qr/create?channel=${channel}&key=${encodeURIComponent(key)}`)
      const qrimg = imgRes.body?.data?.qrimg
      if (typeof qrimg !== 'string' || !qrimg.startsWith('data:image/')) throw new Error(`QR image failed: ${imgRes.body?.message ?? imgRes.status}`)
      const id = crypto.randomUUID()
      pending.set(id, { key, channel, createdAt: now() })
      return { id, qrimg }
    },

    /**
     * Polls one QR login. Upstream codes: 800 expired, 801 waiting, 802 scanned, 803 success.
     * @returns {Promise<{ code: number, message: string, done: boolean }>}
     */
    async checkQr(id) {
      prune()
      const entry = pending.get(id)
      if (!entry) return { code: 800, message: '二维码已过期，请重新生成', done: true }
      const { body } = await call(`/login/qr/check?channel=${entry.channel}&key=${encodeURIComponent(entry.key)}`)
      const code = Number(body?.code) || 0
      if (code === 803) {
        pending.delete(id)
        const token = tokenFromCookie(body.cookie)
        if (!token) return { code: 500, message: '登录成功但没拿到凭证，请重试', done: true }
        const renewed = await refresh(token)
        await store.writeSession({ token: renewed?.token ?? token, expiresAt: renewed?.expiresAt ?? 0, loginAt: now() })
        return { code, message: '登录成功', done: true }
      }
      const failed = code === 800 || (code >= 400 && (code < 800 || code > 803))
      if (failed) pending.delete(id)
      return { code, message: String(body?.message ?? ''), done: failed }
    },

    /** One page of the 我喜欢 list. @returns {Promise<{ songs: Array<{name: string, singers: string[], album: string}>, total: number, more: boolean }>} */
    async liked(offset = 0, limit = 100) {
      const current = await session()
      if (!current) throw new NotLoggedInError()
      const { status, body } = await call(`/user/liked-songs?offset=${offset}&limit=${limit}`, { token: current.token })
      if (status === 401) {
        await store.clearSession()
        throw new NotLoggedInError('QQ Music login has expired')
      }
      if (status !== 200 || body?.code !== 200) throw new Error(`liked songs failed: ${body?.message ?? status}`)
      return {
        songs: (Array.isArray(body.songs) ? body.songs : []).map(normalizeSong),
        total: Number(body.total) || 0,
        more: Boolean(body.more),
      }
    },

    async logout() {
      await store.clearSession()
    },
  }
}

function tokenFromCookie(cookie) {
  for (const part of String(cookie ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === 'qqmusic_session') return part.slice(at + 1).trim()
  }
  return ''
}

/** Upstream song records come in an old shape (songname/albumname) and a new one (name|title/album.name). */
export function normalizeSong(raw) {
  const s = raw?.songInfo ?? raw ?? {}
  const name = s.name ?? s.title ?? s.songname ?? ''
  const singers = (Array.isArray(s.singer) ? s.singer : []).map((x) => x?.name ?? x?.title).filter(Boolean)
  const album = s.album?.name ?? s.album?.title ?? s.albumname ?? ''
  return { name: String(name), singers, album: String(album) }
}
