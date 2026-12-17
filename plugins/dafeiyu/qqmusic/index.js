/**
 * dsh-dafeiyu/qqmusic — lets the agent read the user's QQ Music 我喜欢 list.
 *
 * Login is a page, not a tool: /qqmusic/login (behind dsh's own auth) shows a QR for 手机 QQ or 微信,
 * polls it and saves the sealed session under the data directory. Tools:
 * - qqmusic_login: login state and the page link to hand the user.
 * - qqmusic_liked: one page of 我喜欢 (name, singers, album).
 * The session token never leaves the host: no route or tool returns it.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CHANNELS, NotLoggedInError, createAccount } from './account.js'
import { loginPage } from './login-page.js'
import { createStore } from './store.js'

export const name = 'qqmusic'
export const inject = []

const ROUTE = '/qqmusic'
const PAGE_MAX = 100
const KEEP_ALIVE_MS = 60 * 60 * 1000

/**
 * @param {any} ctx - cordis context (host plane)
 * @param {{ publicUrl?: string, dataDir?: string }} [options]
 */
export function apply(ctx, options = {}) {
  const store = createStore(options.dataDir || join(homedir(), '.dsh', 'qqmusic'))
  let accountPromise
  const account = () =>
    (accountPromise ??= import('@yakult-green-tea/qq-music-api/serverless').then((mod) =>
      createAccount({ store, handleRequest: mod.handleRequest ?? mod.default }),
    ))
  const loginUrl = `${String(options.publicUrl || '').replace(/\/+$/, '')}${ROUTE}/login`

  // A sealed login lasts about 3 days and renews only in its last 6 hours, so a user who does not
  // read 我喜欢 for a few days would lose it. Check hourly; status() renews inside the window.
  const keepAlive = setInterval(() => {
    account()
      .then((a) => a.status())
      .catch((error) => console.warn(`[qqmusic] keep-alive failed: ${error?.message ?? error}`))
  }, KEEP_ALIVE_MS)
  keepAlive.unref?.()
  onDispose(ctx, () => clearInterval(keepAlive))

  ctx.inject(['webServer'], (webCtx) => {
    const dispose = webCtx.webServer.register({ kind: 'prefix', path: ROUTE, handler: (req, res) => handleHttp(req, res, account) })
    onDispose(webCtx, () => typeof dispose === 'function' && dispose())
  })

  ctx.inject(['tools'], (toolCtx) => {
    const disposers = buildTools({ account, loginUrl }).map((tool) => toolCtx.tools.register(tool))
    console.log(`[qqmusic] qqmusic_login, qqmusic_liked registered; login page ${loginUrl}`)
    onDispose(toolCtx, () => disposers.forEach((d) => typeof d === 'function' && d()))
  })
}

/** HTTP side. dsh authenticates every request before it gets here (route auth defaults to required). */
export async function handleHttp(req, res, account) {
  const url = new URL(req.url || '/', 'http://local')
  const sub = url.pathname.slice(ROUTE.length) || '/'
  try {
    if (req.method === 'GET' && (sub === '/login' || sub === '/')) {
      return send(res, 200, loginPage(ROUTE), 'text/html; charset=utf-8')
    }
    if (req.method === 'GET' && sub === '/api/status') return sendJson(res, 200, await (await account()).status())
    if (req.method === 'GET' && sub === '/api/check') {
      return sendJson(res, 200, await (await account()).checkQr(url.searchParams.get('id') || ''))
    }
    if (req.method === 'POST' && sub === '/api/qr') {
      if (!sameOrigin(req)) return sendJson(res, 403, { error: 'cross-site request refused' })
      const body = await readJson(req)
      const channel = CHANNELS.includes(body?.channel) ? body.channel : 'qq'
      return sendJson(res, 200, await (await account()).createQr(channel))
    }
    return sendJson(res, 404, { error: 'not found' })
  } catch (error) {
    console.warn(`[qqmusic] ${req.method} ${sub} failed: ${error?.message ?? error}`)
    return sendJson(res, 502, { error: String(error?.message ?? error) })
  }
}

export function buildTools({ account, loginUrl }) {
  const text = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] }
  const loginHint = `Ask the user to open ${loginUrl} (on a computer is easiest), scan the QR with 手机 QQ or 微信 and confirm on the phone, then try again.`
  return [
    {
      name: 'qqmusic_login',
      description:
        "Check whether the user's QQ Music account is connected and get the login page link. " +
        'Use it when the user wants to connect or reconnect QQ Music, or after qqmusic_liked reports that it is not logged in. ' +
        'Login happens on that page by QR scan; this tool cannot log in by itself.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: text,
      async execute() {
        const status = await (await account()).status()
        if (!status.loggedIn) return `QQ Music is not logged in. ${loginHint}`
        const until = status.expiresAt ? ` The login is valid until ${new Date(status.expiresAt).toISOString()}.` : ''
        return `QQ Music is logged in.${until} To switch accounts or renew, the user opens ${loginUrl} and scans again.`
      },
      presentCall: (args) => ({ card: 'generic', title: 'QQ 音乐登录状态', kind: 'other', rawInput: args }),
    },
    {
      name: 'qqmusic_liked',
      description:
        "Read the user's QQ Music 我喜欢 (liked songs), newest first, one page at a time. " +
        `Each page has at most ${PAGE_MAX} songs; when the result says more songs remain, call again with the next offset if you need them. ` +
        'Use it when the user asks about their liked songs or music taste, or wants recommendations based on them.',
      parameters: {
        type: 'object',
        properties: {
          offset: { type: 'integer', minimum: 0, description: 'Songs to skip. Default 0.' },
          limit: { type: 'integer', minimum: 1, maximum: PAGE_MAX, description: `Songs in this page, at most ${PAGE_MAX}. Default ${PAGE_MAX}.` },
        },
        additionalProperties: false,
      },
      output: text,
      async execute(rawArgs) {
        const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {}
        const offset = Number.isInteger(args.offset) && args.offset >= 0 ? args.offset : 0
        const limit = Number.isInteger(args.limit) ? Math.min(PAGE_MAX, Math.max(1, args.limit)) : PAGE_MAX
        let page
        try {
          page = await (await account()).liked(offset, limit)
        } catch (error) {
          if (error instanceof NotLoggedInError) return `${error.message}. ${loginHint}`
          throw error
        }
        return formatPage(page, offset)
      },
      presentCall: (args) => ({ card: 'generic', title: 'QQ 音乐 · 我喜欢', kind: 'read', rawInput: args }),
    },
  ]
}

export function formatPage({ songs, total, more }, offset) {
  if (!songs.length) return total ? `No songs at offset ${offset}; 我喜欢 has ${total} songs.` : '我喜欢 is empty.'
  const lines = songs.map((s, i) => `${offset + i + 1}. ${s.name}${s.singers.length ? ` - ${s.singers.join(' / ')}` : ''}${s.album ? `《${s.album}》` : ''}`)
  const end = offset + songs.length
  const tail = more ? `Songs ${offset + 1}-${end} of ${total}. More remain: call again with offset ${end}.` : `Songs ${offset + 1}-${end} of ${total}. That is the end of the list.`
  return `${lines.join('\n')}\n\n${tail}`
}

function sameOrigin(req) {
  const site = req.headers['sec-fetch-site']
  if (site) return site === 'same-origin'
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

async function readJson(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 4096) throw new Error('request body too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  } catch {
    return {}
  }
}

function send(res, status, body, type) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(body)
}

function sendJson(res, status, value) {
  send(res, status, JSON.stringify(value), 'application/json; charset=utf-8')
}

function onDispose(ctx, fn) {
  if (typeof ctx.effect === 'function') ctx.effect(() => fn, 'dsh-dafeiyu/qqmusic')
  else if (typeof ctx.on === 'function') ctx.on('dispose', fn)
}

export default { name, inject, apply }
