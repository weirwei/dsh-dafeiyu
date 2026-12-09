import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeBarkUrl, sendBark } from '../phone-push/bark.js'
import { buildTool } from '../phone-push/index.js'

const URL_OK = 'https://api.day.app/KEY123'

function fakeFetch(reply = { status: 200, json: { code: 200, message: 'success' } }) {
  const calls = []
  const fn = async (url, init) => {
    calls.push({ url, init, payload: JSON.parse(init.body) })
    if (reply instanceof Error) throw reply
    return { ok: reply.status >= 200 && reply.status < 300, status: reply.status, json: async () => reply.json }
  }
  fn.calls = calls
  return fn
}

test('normalizeBarkUrl trims, strips slashes, requires https and a key', () => {
  assert.equal(normalizeBarkUrl('  https://api.day.app/KEY123/ '), URL_OK)
  assert.equal(normalizeBarkUrl(undefined), undefined)
  assert.equal(normalizeBarkUrl(''), undefined)
  assert.throws(() => normalizeBarkUrl('http://api.day.app/KEY'), /https/)
  assert.throws(() => normalizeBarkUrl('https://api.day.app/'), /device key/)
  assert.throws(() => normalizeBarkUrl('not a url'), /valid URL/)
})

test('sendBark posts JSON with group and optional fields', async () => {
  const f = fakeFetch()
  await sendBark(URL_OK, { title: 'T', body: 'B', level: 'timeSensitive' }, { fetch: f })
  assert.equal(f.calls[0].url, URL_OK)
  assert.equal(f.calls[0].init.method, 'POST')
  assert.deepEqual(f.calls[0].payload, { body: 'B', group: 'dsh', title: 'T', level: 'timeSensitive' })
})

test('sendBark rejects a non-200 Bark code without leaking the key', async () => {
  const f = fakeFetch({ status: 400, json: { code: 400, message: 'failed to get device token' } })
  await assert.rejects(sendBark(URL_OK, { body: 'B' }, { fetch: f }), (e) => /HTTP 400, failed to get device token/.test(e.message) && !e.message.includes('KEY123'))
})

test('sendBark wraps network errors without leaking the key', async () => {
  const f = fakeFetch(new Error(`connect ECONNREFUSED ${URL_OK}`.replace(URL_OK, 'x')))
  await assert.rejects(sendBark(URL_OK, { body: 'B' }, { fetch: f }), (e) => e.message.startsWith('Bark request failed') && !e.message.includes('KEY123'))
})

test('tool applies default title and validates input', async () => {
  const f = fakeFetch()
  const tool = buildTool({ barkUrl: URL_OK, defaultTitle: '大肥鱼', fetch: f })
  assert.equal(await tool.execute({ body: '  该下班了  ' }), 'Notification delivered to Bark.')
  assert.deepEqual(f.calls[0].payload, { body: '该下班了', group: 'dsh', title: '大肥鱼' })
  await assert.rejects(tool.execute({ body: '   ' }), /non-empty/)
  await assert.rejects(tool.execute({ body: 'x', level: 'loud' }), /level must be/)
  await assert.rejects(tool.execute({ body: 'x'.repeat(1001) }), /longer than 1000/)
})

test('tool without a Bark URL fails loudly', async () => {
  const tool = buildTool({})
  await assert.rejects(tool.execute({ body: 'x' }), /not configured/)
})
