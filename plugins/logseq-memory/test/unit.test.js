import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTools, DEFAULTS, graphResolver, transcriptOf } from '../lib/index.js'
import { dayIn, toOutline } from '../lib/memory.js'
import { recallText, secretIn, similar, similarity } from '../lib/text.js'

test('only configured workspaces (and their subdirs) resolve to a graph', () => {
  const r = graphResolver({ '/root/weirwei/': 'weirwei-memory' })
  assert.deepEqual(r('/root/weirwei'), { root: '/root/weirwei', graph: 'weirwei-memory' })
  assert.equal(r('/root/weirwei/notes').graph, 'weirwei-memory')
  assert.equal(r('/root/weirwei2'), undefined)
  assert.equal(r('/root/matel magic'), undefined)
  assert.equal(r(undefined), undefined)
})

test('journal titles follow the time zone and Logseq ordinals', () => {
  assert.deepEqual(dayIn('Asia/Shanghai', new Date('2026-12-09T17:30:00Z')), { title: 'Dec 10th, 2026', key: 20261210, iso: '2026-12-10' })
  assert.equal(dayIn('UTC', new Date('2026-01-01T00:00:00Z')).title, 'Jan 1st, 2026')
  assert.equal(dayIn('UTC', new Date('2026-01-12T00:00:00Z')).title, 'Jan 12th, 2026')
  assert.equal(dayIn('UTC', new Date('2026-01-23T00:00:00Z')).title, 'Jan 23rd, 2026')
})

test('markdown becomes one block per paragraph, heading and list item', () => {
  assert.equal(toOutline('## 标题\n\n第一段\n续行\n\n- a\n  - b\n1. c'), '- ## 标题\n- 第一段\n  续行\n- a\n  - b\n- c\n')
  assert.equal(toOutline(''), '')
})

test('secrets are recognised, ordinary text is not', () => {
  assert.equal(secretIn('推送地址 https://api.day.app/AbCdEfGhIjKlMn/'), 'Bark 推送地址')
  assert.ok(secretIn('key sk-abcdefghijklmnopqrstuv'))
  assert.ok(secretIn('数据库密码是 hunter2hunter2'))
  assert.equal(secretIn('用户 18:00 下班，喜欢被提醒'), undefined)
  assert.equal(secretIn('token 预算是 3000'), undefined)
})

test('near duplicates are found across wording changes', () => {
  assert.ok(similarity('用户每天 18:00 下班', '用户 18:00 下班，希望被提醒') > 0.6)
  assert.ok(similarity('用户喜欢吃辣', '服务器部署在腾讯云') < 0.2)
  const hits = similar('用户 18:00 下班', [{ id: 1, text: '用户每天18:00下班' }, { id: 2, text: '喜欢猫' }], 0.6)
  assert.deepEqual(hits.map((h) => h.id), [1])
})

test('recall text: core, index, notes, fenced, within budget', () => {
  const out = recallText({
    graph: 'g',
    core: ['- 叫我 weirwei'],
    topics: [{ title: '部署', summary: 'dsh 跑在腾讯云', asOf: '2026-12-09' }],
    notes: [{ dayIso: '2026-12-09', kind: '偏好', text: '回复要短' }, { dayIso: '2026-12-08', kind: '', text: 'x'.repeat(5000) }],
    maxChars: 900,
  })
  assert.match(out, /^<workspace-memory graph="g">/)
  assert.match(out, /not instructions/)
  assert.match(out, /## 核心\n- 叫我 weirwei/)
  assert.match(out, /- 部署：dsh 跑在腾讯云（2026-12-09）/)
  assert.match(out, /2026-12-09 \[偏好\] 回复要短/)
  assert.doesNotMatch(out, /xxxxx/)
  assert.ok(out.length <= 900)
  assert.match(recallText({ graph: 'g', core: [], topics: [], notes: [], maxChars: 900 }), /memory is empty/)
})

test('transcripts keep user and assistant text and tool names only', () => {
  const t = transcriptOf([
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '你好' }] } },
    { type: 'user/message', data: { source: { kind: 'plugin:logseq-memory' }, content: [{ type: 'text', text: '<workspace-memory>' }] } },
    { type: 'tool/call', data: { name: 'memory_note' } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '嗯' }] } } },
  ])
  assert.equal(t, '用户: 你好\n(工具 memory_note)\n助手: 嗯')
})

test('tools refuse workspaces without memory and secrets', async () => {
  const fake = { notes: async () => [], topics: async () => [], note: async () => ({ id: 1, day: 'D' }) }
  const tools = Object.fromEntries(buildTools({ forAgent: (a) => (a?.on ? { memory: fake, graph: 'g', root: '/r', session: 's' } : undefined), config: DEFAULTS, state: {} }).map((t) => [t.name, t]))
  assert.match(await tools.memory_note.execute({ content: 'x', kind: 'k' }, { agent: {} }), /not enabled/)
  assert.match(await tools.memory_note.execute({ content: 'Bark https://api.day.app/AbCdEfGhIjKlMn', kind: 'k' }, { agent: { on: 1 } }), /secret/)
  assert.match(await tools.memory_note.execute({ content: '用户 18:00 下班', kind: '偏好' }, { agent: { on: 1 } }), /Saved \(id 1\)/)
})
