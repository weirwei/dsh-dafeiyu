/**
 * dsh-logseq-memory — long-term agent memory in Logseq, one graph per workspace.
 *
 * Only workspaces listed in `workspaces` (session cwd or a parent dir → graph) get memory.
 * - Recall: before each user turn, the core page, the topic index and pending notes are
 *   added to the prompt as fenced data (skipped when unchanged since the last injection).
 * - In-session writes go to today's journal only (memory_note / memory_update); topic pages
 *   are written only by the weekly consolidation run (memory_consolidate_* tools).
 * - Consolidation: a dsh schedule per workspace (default Sat 23:00), run early when pending
 *   notes pile up; it ends with a deterministic cleanup of old consolidated notes.
 */
import { randomUUID } from 'node:crypto'
import { CORE_PAGE, DIGEST, DROPPED, WorkspaceMemory, isoOfKey } from './memory.js'
import { recallText, secretIn, similar } from './text.js'
import { CONSOLIDATION_GUIDE } from './guide.js'

export const name = 'logseq-memory'
export const inject = []

const SOURCE = 'plugin:logseq-memory'
const DAY = 86_400_000
export const DEFAULTS = {
  home: '/root/.dsh/logseq',
  timeZone: 'Asia/Shanghai',
  recallDays: 7,
  maxInjectChars: 4000,
  coreMaxChars: 1000,
  topicMaxChars: 3000,
  retentionDays: 90,
  duplicateThreshold: 0.5,
  consolidation: { cron: '0 23 * * 6', backlog: 50 },
  timeoutMs: 30_000,
}

/** @param {Record<string, string>} workspaces @returns {(cwd: string) => {root: string, graph: string} | undefined} */
export function graphResolver(workspaces = {}) {
  const entries = Object.entries(workspaces).map(([dir, graph]) => [dir.replace(/\/+$/, ''), graph])
  return (cwd) => {
    const dir = String(cwd ?? '').replace(/\/+$/, '')
    const hit = entries.find(([root]) => dir === root || dir.startsWith(root + '/'))
    return hit ? { root: hit[0], graph: hit[1] } : undefined
  }
}

const taskTitle = (graph) => `整理记忆 · ${graph}`
const taskPrompt = (graph) => `定时任务：整理长期记忆图谱 ${graph}。先调用 memory_consolidate_start，严格按它返回的规程完成整理，最后调用 memory_consolidate_finish。不要和用户闲聊，不要做别的事。`

function promptOf(messages) {
  return (messages ?? []).filter((m) => m?.source?.kind === 'user').flatMap((m) => m.content ?? []).filter((b) => b?.type === 'text' && b.text).map((b) => b.text).join('\n').trim()
}

function lastInjected(session) {
  const events = session.snapshotEvents?.() ?? session.events ?? []
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e?.type === 'user/message' && e.data?.source?.kind === SOURCE) return (e.data.content ?? []).map((b) => b.text ?? '').join('\n')
  }
  return undefined
}

/** Plain transcript of stored session events (user / assistant text, tool names). */
export function transcriptOf(events) {
  const out = []
  for (const e of events ?? []) {
    if (e?.type === 'user/message' && e.data?.source?.kind === 'user') out.push('用户: ' + textOf(e.data))
    else if (e?.type === 'assistant/message' && e.data?.message) out.push('助手: ' + textOf(e.data.message))
    else if (e?.type === 'tool/call' && e.data?.name) out.push(`(工具 ${e.data.name})`)
  }
  return out.filter((l) => l.trim() && !/^(用户|助手): $/.test(l)).join('\n')
}
const textOf = (m) => (m.content ?? []).filter((b) => b?.type === 'text' && b.text).map((b) => b.text).join('\n').trim()

/**
 * @param {any} ctx
 * @param {Partial<typeof DEFAULTS> & {workspaces?: Record<string, string>}} [options]
 */
export function apply(ctx, options = {}) {
  const config = { ...DEFAULTS, ...options, consolidation: { ...DEFAULTS.consolidation, ...(options.consolidation ?? {}) } }
  const resolve = graphResolver(config.workspaces)
  const memories = new Map()
  const state = { sessions: undefined, schedule: undefined, lastRun: new Map(), lastTrigger: new Map() }
  const memoryOf = (graph) => {
    if (!memories.has(graph)) memories.set(graph, new WorkspaceMemory(config, graph))
    return memories.get(graph)
  }
  const forAgent = (agent) => {
    const hit = agent?.session?.header ? resolve(agent.session.header.cwd) : undefined
    return hit ? { ...hit, memory: memoryOf(hit.graph), session: agent.session.header.id } : undefined
  }
  console.log(`[logseq-memory] workspaces: ${Object.entries(config.workspaces ?? {}).map(([d, g]) => `${d} → ${g}`).join(', ') || '(none: memory off)'}`)

  async function recall(memory) {
    const since = new Date(Date.now() - (config.recallDays - 1) * DAY)
    const [core, topics, pending] = await Promise.all([
      memory.read(CORE_PAGE, { changelog: false }),
      memory.topics(),
      memory.notes({ pendingOnly: true }),
    ])
    const sinceKey = Number(new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone }).format(since).replace(/-/g, ''))
    const notes = pending.filter((n) => n.dayKey >= sinceKey).map((n) => ({ ...n, dayIso: isoOfKey(n.dayKey) }))
    return { text: recallText({ graph: memory.graph, core, topics, notes, maxChars: config.maxInjectChars }), backlog: pending.length }
  }

  async function maybeTriggerConsolidation(graph, backlog) {
    const limit = config.consolidation.backlog
    if (!limit || backlog < limit || !state.schedule) return
    const since = Math.max(state.lastRun.get(graph) ?? 0, state.lastTrigger.get(graph) ?? 0)
    if (Date.now() - since < DAY) return
    state.lastTrigger.set(graph, Date.now())
    try {
      const task = tasksOf(await state.schedule.list({})).find((t) => t.title === taskTitle(graph))
      if (task) {
        await state.schedule.run({ id: task.id })
        console.log(`[logseq-memory] ${graph}: ${backlog} pending notes, consolidation run early`)
      }
    } catch (error) {
      console.log(`[logseq-memory] ${graph}: early consolidation failed: ${error.message}`)
    }
  }

  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    const decision = await next()
    if (decision.kind !== 'enter' || signal?.aborted || agent.session.header.origin === 'subagent') return decision
    const ws = forAgent(agent)
    if (!ws || !promptOf(decision.messages)) return decision
    let r
    try {
      r = await recall(ws.memory)
    } catch (error) {
      console.log(`[logseq-memory] recall failed for ${ws.graph}: ${error.message}`)
      return decision
    }
    maybeTriggerConsolidation(ws.graph, r.backlog)
    if (r.text === lastInjected(agent.session)) return decision
    console.log(`[logseq-memory] recall ${ws.graph}: ${r.text.length} chars, ${r.backlog} pending, into ${ws.session}`)
    const message = { id: randomUUID(), role: 'user', content: [{ type: 'text', text: r.text }], source: { kind: SOURCE, form: 'recall' } }
    return { kind: 'enter', messages: [...decision.messages, message] }
  }, { prepend: true })

  ctx.inject(['tools'], (toolCtx) => {
    for (const tool of buildTools({ forAgent, config, state })) {
      const dispose = toolCtx.tools.register(tool)
      if (typeof dispose === 'function' && typeof toolCtx.effect === 'function') toolCtx.effect(() => dispose, `logseq-memory/${tool.name}`)
    }
    console.log('[logseq-memory] tools registered')
  })

  ctx.inject(['sessionPersistence'], (scoped) => {
    state.sessions = scoped.sessionPersistence
    scoped.on?.('dispose', () => { if (state.sessions === scoped.sessionPersistence) state.sessions = undefined })
  })

  // one consolidation schedule per memory workspace, created when missing; `new` targets need
  // the Web composition's sessionController, so wait for it too
  ctx.inject(['schedule', 'sessionController'], (scoped) => {
    const schedule = scoped.schedule
    state.schedule = schedule
    scoped.on?.('dispose', () => { if (state.schedule === schedule) state.schedule = undefined })
    if (!config.consolidation.cron) return
    ;(async () => {
      const existing = new Set(tasksOf(await schedule.list({})).map((t) => t.title))
      for (const [root, graph] of Object.entries(config.workspaces ?? {})) {
        if (existing.has(taskTitle(graph))) continue
        await schedule.create({
          title: taskTitle(graph),
          prompt: taskPrompt(graph),
          timing: { kind: 'cron', cron: { expression: config.consolidation.cron, time_zone: config.timeZone } },
          target: { kind: 'new', create: { cwd: root.replace(/\/+$/, '') } },
        })
        console.log(`[logseq-memory] created schedule "${taskTitle(graph)}" (${config.consolidation.cron} ${config.timeZone})`)
      }
    })().catch((error) => console.log(`[logseq-memory] schedule setup failed: ${error.message}`))
  })
}

const tasksOf = (r) => (Array.isArray(r) ? r : r?.items ?? r?.tasks ?? [])

const OFF = 'Memory is not enabled for this workspace.'
const ids = (s) => String(s ?? '').split(/[\s,，]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0)

/** @param {{forAgent: (agent: any) => any, config: typeof DEFAULTS, state: any}} deps */
export function buildTools({ forAgent, config, state }) {
  const tool = (name, description, properties, required, run) => ({
    name,
    description,
    parameters: { type: 'object', properties, required },
    output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
    async execute(args, exec) {
      const ws = forAgent(exec?.agent)
      if (!ws) return OFF
      try {
        return await run(ws, args ?? {})
      } catch (error) {
        return `Memory error: ${error.message}`
      }
    },
  })
  const str = (description) => ({ type: 'string', description })
  const guardSecret = (text) => {
    const s = secretIn(text)
    if (s) throw new Error(`refused: the text looks like it contains a secret (${s}). Never store credentials in memory.`)
  }

  return [
    // ---- in-session -------------------------------------------------------------------------
    tool('memory_note',
      "Save one durable fact to this workspace's long-term memory (today's journal). One short self-contained sentence with an absolute date if time matters. " +
      'kind: a short category; reuse one already in use (see memory_search/recall) unless none fits. ' +
      'If a near-duplicate exists the note is NOT saved and the candidates are returned: then call memory_update on one of them, or call again with force="true" if it is really new.',
      { content: str('The fact, self-contained.'), kind: str('Category, e.g. 偏好 / 决定 / 事实 / 事件.'), force: str('"true" to save even if similar notes exist.') }, ['content', 'kind'],
      async (ws, { content, kind, force }) => {
        const c = String(content ?? '').trim()
        if (!c) return 'Nothing to save: content is empty.'
        guardSecret(c)
        if (force !== 'true') {
          const pending = (await ws.memory.notes({ pendingOnly: true })).map((n) => ({ id: n.id, text: n.text, where: n.day }))
          const topics = (await ws.memory.topics()).map((t) => ({ id: t.id, text: `${t.title} ${t.summary}`, where: `topic ${t.title}` }))
          const dup = similar(c, [...pending, ...topics], config.duplicateThreshold)
          if (dup.length) return 'NOT saved, similar memory exists:\n' + dup.map((d) => `- id ${d.id} (${d.where}, ${(d.score * 100) | 0}%): ${d.text}`).join('\n') +
            '\nUpdate a pending note with memory_update(id, ...), leave a topic to the weekly consolidation, or retry with force="true".'
        }
        const r = await ws.memory.note({ content: c, kind: String(kind ?? '').trim(), session: ws.session })
        return `Saved (id ${r.id}) to ${ws.graph} / ${r.day}.`
      }),
    tool('memory_update', 'Correct or extend a pending journal note by id (content and/or kind). Notes already consolidated into a topic cannot be edited; save a new note instead.',
      { id: str('Note id.'), content: str('New full content (optional).'), kind: str('New kind (optional).') }, ['id'],
      async (ws, { id, content, kind }) => {
        if (content) guardSecret(content)
        return `Updated note ${id} on ${await ws.memory.updateNote(Number(id), { content: content?.trim(), kind: kind?.trim() })}.`
      }),
    tool('memory_search', "Search this workspace's long-term memory by keyword (topic pages first, then notes newest first). Use short keywords; try synonyms if nothing matches.",
      { query: str('Keyword or short phrase.') }, ['query'],
      async (ws, { query }) => {
        const hits = await ws.memory.search(String(query ?? ''))
        return hits.length ? hits.map((h) => `- [${h.dayKey ? isoOfKey(h.dayKey) : h.page}] ${h.text}`).join('\n') : 'No matching memory.'
      }),
    tool('memory_read', `Read one page of this workspace's long-term memory: a topic title from the index, "${CORE_PAGE}", or a journal day like "Dec 9th, 2026".`,
      { page: str('Exact page title.') }, ['page'],
      async (ws, { page }) => {
        const lines = await ws.memory.read(String(page ?? ''))
        return lines.length ? lines.join('\n') : `Page "${page}" is empty or does not exist.`
      }),

    // ---- consolidation (scheduled run only) --------------------------------------------------
    tool('memory_consolidate_start', 'ONLY for the scheduled memory consolidation run. Returns the procedure, all pending notes, topic pages, kinds in use and recent sessions.',
      {}, [],
      async (ws) => {
        state.lastRun.set(ws.graph, Date.now())
        const [pending, topics, all, core] = await Promise.all([ws.memory.notes({ pendingOnly: true }), ws.memory.topics(), ws.memory.notes(), ws.memory.read(CORE_PAGE)])
        const kinds = [...new Set(all.map((n) => n.kind).filter((k) => k && k !== DIGEST))]
        const sessions = await recentSessions(state, ws.root, 8)
        return [
          CONSOLIDATION_GUIDE({ topicMaxChars: config.topicMaxChars, coreMaxChars: config.coreMaxChars, retentionDays: config.retentionDays }),
          `\n# 核心记忆（${CORE_PAGE}）\n${core.join('\n') || '(空)'}`,
          `\n# 主题页（${topics.length}）\n${topics.map((t) => `- ${t.title}｜${t.summary || '无摘要'}｜aka: ${t.aka || '-'}｜as_of ${t.asOf || '-'}`).join('\n') || '(无)'}`,
          `\n# 已用的 kind\n${kinds.join('、') || '(无)'}`,
          `\n# 待整理笔记（${pending.length}，按日期从旧到新）\n${[...pending].reverse().map((n) => `- id ${n.id} ${isoOfKey(n.dayKey)} [${n.kind || '-'}] ${n.text}${n.session ? ` (session ${n.session})` : ''}`).join('\n') || '(无)'}`,
          `\n# 近 8 天的会话（需要时用 memory_session_read 读）\n${sessions.map((s) => `- ${s.id} ${s.created} ${s.events ?? '?'} 事件`).join('\n') || '(读不到会话列表)'}`,
        ].join('\n')
      }),
    tool('memory_session_read', 'ONLY for the consolidation run: read a stored session of this workspace as a plain transcript, in chunks.',
      { session_id: str('Session id.'), offset: str('Character offset, default 0.') }, ['session_id'],
      async (ws, { session_id, offset }) => {
        if (!state.sessions) return 'Session store unavailable.'
        const snap = await state.sessions.stat(String(session_id))
        if (!snap) return `Session ${session_id} not found.`
        if (!resolveSame(ws.root, snap.header?.cwd)) return `Session ${session_id} belongs to another workspace.`
        const handle = await state.sessions.open(String(session_id), 'read')
        let text
        try {
          const { events } = await handle.read()
          text = transcriptOf(events.slice(handle.inheritedEventCount ?? 0))
        } finally {
          await handle.close()
        }
        const start = Number(offset) || 0
        const chunk = text.slice(start, start + 8000)
        return `${chunk}\n\n[${start}-${start + chunk.length} of ${text.length} chars${start + chunk.length < text.length ? `; continue with offset ${start + chunk.length}` : ''}]`
      }),
    tool('memory_topic_write', `ONLY for the consolidation run: create or rewrite a topic page. body is the full new content (markdown, one fact per paragraph or bullet, each with （截至 YYYY-MM-DD）), at most ${config.topicMaxChars} chars. The 变更记录 is kept and change is prepended to it.`,
      { title: str('Topic title: a noun phrase, no "/" or "#".'), summary: str('One sentence shown in the index.'), aka: str('Synonyms / keywords, comma separated.'), body: str('Full page body, markdown.'), change: str('One line for 变更记录: what changed and why.') }, ['title', 'summary', 'body', 'change'],
      async (ws, a) => {
        const title = String(a.title ?? '').trim()
        if (!title || title === CORE_PAGE) throw new Error(`invalid topic title; use memory_core_write for ${CORE_PAGE}`)
        guardSecret(`${a.summary} ${a.body}`)
        if (String(a.body).length > config.topicMaxChars) throw new Error(`body is ${String(a.body).length} chars, over ${config.topicMaxChars}: condense it (merge, drop superseded detail) and retry`)
        const r = await ws.memory.writeTopic({ title, summary: a.summary, aka: a.aka, body: a.body, change: a.change })
        return `${r.created ? 'Created' : 'Rewrote'} topic "${title}" (${r.chars} chars).`
      }),
    tool('memory_core_write', `ONLY for the consolidation run: rewrite ${CORE_PAGE} (user profile and standing working rules, recalled in full every turn), at most ${config.coreMaxChars} chars.`,
      { body: str('Full new content, markdown bullets.'), change: str('One line for 变更记录.') }, ['body', 'change'],
      async (ws, { body, change }) => {
        guardSecret(body)
        if (String(body).length > config.coreMaxChars) throw new Error(`core is ${String(body).length} chars, over ${config.coreMaxChars}: keep only what matters every turn`)
        await ws.memory.writeTopic({ title: CORE_PAGE, summary: '每轮都会加载的用户画像与长期规则', body, change })
        return `Rewrote ${CORE_PAGE}.`
      }),
    tool('memory_mark', `ONLY for the consolidation run: mark pending notes as handled. to = the topic title they were merged into, "${CORE_PAGE}", or "${DROPPED}" for noise.`,
      { ids: str('Note ids, comma separated.'), to: str(`Topic title, ${CORE_PAGE} or ${DROPPED}.`) }, ['ids', 'to'],
      async (ws, a) => {
        const list = ids(a.ids)
        if (!list.length) throw new Error('no valid ids')
        await ws.memory.mark(list, String(a.to).trim())
        return `Marked ${list.length} note(s) → ${a.to}.`
      }),
    tool('memory_consolidate_finish', `ONLY for the consolidation run, last step: writes the weekly digest to today's journal, then deletes consolidated notes older than ${config.retentionDays} days. Returns what is still pending and any oversized topics.`,
      { digest: str('3-8 lines: what was merged, created, dropped, conflicts resolved.') }, ['digest'],
      async (ws, { digest }) => {
        guardSecret(digest)
        const r = await ws.memory.note({ content: `本周记忆整理：${String(digest).trim()}`, kind: DIGEST, source: '整理', session: ws.session })
        await ws.memory.mark([r.id], DIGEST)
        const removed = await ws.memory.cleanup(config.retentionDays)
        const left = (await ws.memory.notes({ pendingOnly: true })).length
        state.lastRun.set(ws.graph, Date.now())
        return `Digest saved to ${r.day}. Cleanup removed ${removed} consolidated note(s) older than ${config.retentionDays} days. Still pending: ${left}.`
      }),
  ]
}

function resolveSame(root, cwd) {
  const dir = String(cwd ?? '').replace(/\/+$/, '')
  return dir === root || dir.startsWith(root + '/')
}

async function recentSessions(state, root, days) {
  if (!state.sessions) return []
  try {
    const since = Date.now() - days * DAY
    const all = await state.sessions.list()
    return all.filter((s) => resolveSame(root, s.header?.cwd) && s.header?.origin !== 'subagent')
      .map((s) => ({ id: s.header.id, createdAt: Date.parse(s.header.createdAt ?? '') || 0, events: s.eventCount }))
      .filter((s) => s.createdAt >= since || s.createdAt === 0)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 30)
      .map((s) => ({ ...s, created: s.createdAt ? new Date(s.createdAt).toISOString().slice(0, 16) : '?' }))
  } catch {
    return []
  }
}

export default { name, inject, apply }
