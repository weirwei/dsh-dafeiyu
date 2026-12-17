import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { NotLoggedInError, createAccount, normalizeSong } from '../qqmusic/account.js'
import { buildTools, formatPage } from '../qqmusic/index.js'
import { createStore } from '../qqmusic/store.js'

const HOUR = 3600_000

/** Fake of the library's handleRequest; records calls, answers per path. */
function fakeUpstream({ now }) {
  const calls = []
  const state = { scanned: false, token: 'tok-1', expiresAt: now() + 48 * HOUR }
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const handleRequest = async (request, env) => {
    assert.ok(env.QQ_SESSION_SECRET?.length >= 32)
    const url = new URL(request.url)
    const token = request.headers.get('x-qq-session')
    calls.push({ method: request.method, path: url.pathname, token, query: Object.fromEntries(url.searchParams) })
    switch (url.pathname) {
      case '/login/qr/key':
        return json(200, { code: 200, data: { unikey: `key-${url.searchParams.get('channel')}` } })
      case '/login/qr/create':
        return json(200, { code: 200, data: { qrimg: 'data:image/png;base64,AAAA' } })
      case '/login/qr/check':
        return state.scanned ? json(200, { code: 803, cookie: `qqmusic_session=${state.token}` }) : json(200, { code: 801, message: 'Waiting for QR scan' })
      case '/login/refresh':
        if (!token) return json(401, { code: 401 })
        return json(200, { code: 200, data: { token: state.token, expiresAt: state.expiresAt, rotated: false } })
      case '/user/liked-songs':
        if (token !== state.token) return json(401, { code: 401, message: 'Login required' })
        return json(200, {
          code: 200,
          songs: [
            { songInfo: { name: '晴天', singer: [{ name: '周杰伦' }], album: { name: '叶惠美' } } },
            { songname: '后来', singer: [{ name: '刘若英' }], albumname: '我等你' },
          ],
          total: 250,
          more: true,
        })
      default:
        return json(404, {})
    }
  }
  return { calls, state, handleRequest }
}

async function setup() {
  let t = 1_000_000_000_000
  const now = () => t
  const dir = join(await mkdtemp(join(tmpdir(), 'qqmusic-')), 'data')
  const store = createStore(dir)
  const upstream = fakeUpstream({ now })
  const account = createAccount({ store, handleRequest: upstream.handleRequest, now })
  return { dir, store, upstream, account, advance: (ms) => (t += ms), now }
}

test('QR login saves a private session and liked songs use it', async () => {
  const { dir, upstream, account } = await setup()
  assert.deepEqual(await account.status(), { loggedIn: false })
  await assert.rejects(account.liked(), NotLoggedInError)

  const { id, qrimg } = await account.createQr('qq')
  assert.match(qrimg, /^data:image\/png/)
  assert.equal((await account.checkQr(id)).code, 801)
  upstream.state.scanned = true
  const done = await account.checkQr(id)
  assert.deepEqual([done.code, done.done], [803, true])
  assert.equal((await account.checkQr(id)).code, 800, 'a used QR id is gone')

  const saved = JSON.parse(await readFile(join(dir, 'session.json'), 'utf8'))
  assert.equal(saved.token, 'tok-1')
  assert.equal((await stat(join(dir, 'session.json'))).mode & 0o777, 0o600)
  assert.equal((await stat(join(dir, 'secret'))).mode & 0o777, 0o600)
  assert.equal((await stat(dir)).mode & 0o777, 0o700)

  const page = await account.liked(0, 100)
  assert.deepEqual(page.songs[0], { name: '晴天', singers: ['周杰伦'], album: '叶惠美' })
  assert.deepEqual(page.songs[1], { name: '后来', singers: ['刘若英'], album: '我等你' })
  assert.equal(upstream.calls.at(-1).token, 'tok-1')
  assert.equal(upstream.calls.filter((c) => c.path === '/login/refresh').length, 1, 'no refresh outside the 6h window')
})

test('session renews inside the refresh window and lapses after expiry', async () => {
  const { upstream, account, advance, now } = await setup()
  upstream.state.scanned = true
  const { id } = await account.createQr('wechat')
  await account.checkQr(id)

  advance(43 * HOUR) // 5h left
  upstream.state.token = 'tok-2'
  upstream.state.expiresAt = now() + 24 * HOUR
  await account.liked()
  assert.equal(upstream.calls.at(-1).token, 'tok-2', 'rotated token is used and saved')

  advance(25 * HOUR)
  assert.deepEqual(await account.status(), { loggedIn: false })
})

test('rejected token clears the session', async () => {
  const { store, upstream, account } = await setup()
  upstream.state.scanned = true
  await account.checkQr((await account.createQr('qq')).id)
  await store.writeSession({ token: 'stale', expiresAt: upstream.state.expiresAt, loginAt: 0 })
  await assert.rejects(account.liked(), /expired/)
  assert.equal(await store.readSession(), null)
})

test('invalid channel is refused', async () => {
  const { account } = await setup()
  await assert.rejects(account.createQr('weibo'), /channel/)
})

test('tools format pages and hand out the login link', async () => {
  const fake = {
    status: async () => ({ loggedIn: false }),
    liked: async () => {
      throw new NotLoggedInError()
    },
  }
  const [login, liked] = buildTools({ account: async () => fake, loginUrl: 'https://x.example/qqmusic/login' })
  assert.match(await login.execute({}), /not logged in.*https:\/\/x\.example\/qqmusic\/login/s)
  assert.match(await liked.execute({}), /https:\/\/x\.example\/qqmusic\/login/)

  const text = formatPage({ songs: [{ name: 'A', singers: ['B', 'C'], album: 'D' }], total: 3, more: true }, 100)
  assert.equal(text, '101. A - B / C《D》\n\nSongs 101-101 of 3. More remain: call again with offset 101.')
  assert.equal(normalizeSong({ title: 'T', singer: [] }).name, 'T')
})
