// One workspace's memory graph.
//
// Layout (see README):
// - notes: top-level blocks on journal pages, properties kind / source / session /
//   consolidated (empty = pending, else the topic it went to, or 丢弃 / 整理);
// - topic pages: tagged 主题, properties summary / aka / as_of, body + a 变更记录 block;
// - core page: 核心记忆 (tagged 主题 too, excluded from the index), always recalled in full.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCli } from './cli.js'

export const CORE_PAGE = '核心记忆'
export const TOPIC_TAG = '主题'
export const CHANGELOG = '变更记录'
export const DROPPED = '丢弃'
export const DIGEST = '整理'
const PROPS = ['kind', 'source', 'session', 'consolidated', 'summary', 'aka', 'as_of']

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const ordinal = (d) => d + (d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th')
const edn = (s) => JSON.stringify(String(s))

/** Date parts in a time zone, so "today" follows the user, not the container (UTC). */
export function dayIn(timeZone, date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(date).map((p) => [p.type, p.value]))
  const y = Number(parts.year), m = Number(parts.month), d = Number(parts.day)
  return { title: `${MONTHS[m - 1]} ${ordinal(d)}, ${y}`, key: y * 10000 + m * 100 + d, iso: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` }
}
export const isoOfKey = (k) => `${String(k).slice(0, 4)}-${String(k).slice(4, 6)}-${String(k).slice(6, 8)}`

/** Markdown → Logseq outline: one block per paragraph / heading / list item. */
export function toOutline(markdown) {
  const out = []
  for (const chunk of String(markdown).replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = chunk.split('\n').filter((l) => l.trim())
    if (!lines.length) continue
    if (lines.every((l) => /^\s*([-*]|\d+\.)\s/.test(l))) {
      for (const l of lines) out.push('  '.repeat(Math.floor(l.match(/^\s*/)[0].length / 2)) + '- ' + l.trim().replace(/^([-*]|\d+\.)\s+/, ''))
      continue
    }
    out.push('- ' + lines[0].trim(), ...lines.slice(1).map((l) => '  ' + l.trim()))
  }
  return out.length ? out.join('\n') + '\n' : ''
}

/** Render pulled blocks (db/id, block/title, block/order, block/parent) as an indented outline. */
function renderTree(blocks, rootId) {
  const kids = new Map()
  for (const b of blocks) {
    const p = b['block/parent']?.['db/id']
    if (!kids.has(p)) kids.set(p, [])
    kids.get(p).push(b)
  }
  const lines = []
  const walk = (id, depth) => {
    for (const b of (kids.get(id) ?? []).sort((a, c) => (a['block/order'] < c['block/order'] ? -1 : 1))) {
      if (b['block/title']) lines.push('  '.repeat(depth) + '- ' + b['block/title'])
      walk(b['db/id'], depth + 1)
    }
  }
  walk(rootId, 0)
  return lines
}

/** A freshly created graph's worker answers a moment later: retry a few times. */
async function retry(fn, attempts = 5, delayMs = 1000) {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (error) {
      if (i >= attempts) throw error
      await new Promise((r) => setTimeout(r, delayMs))
    }
  }
}

/** Blocks minus the top-level block titled `title` and everything under it. */
function dropSubtree(blocks, pageId, title) {
  const root = blocks.find((b) => b['block/parent']?.['db/id'] === pageId && b['block/title'] === title)
  if (!root) return blocks
  const gone = new Set([root['db/id']])
  let grew = true
  while (grew) {
    grew = false
    for (const b of blocks) if (!gone.has(b['db/id']) && gone.has(b['block/parent']?.['db/id'])) { gone.add(b['db/id']); grew = true }
  }
  return blocks.filter((b) => !gone.has(b['db/id']))
}

export class WorkspaceMemory {
  /** @param {{home: string, timeoutMs?: number, timeZone: string}} config @param {string} graph */
  constructor(config, graph) {
    this.config = config
    this.graph = graph
    this.ready = undefined
  }

  cli(args) {
    return runCli(this.config, [...args, '--graph', this.graph])
  }
  query(q, inputs) {
    return this.cli(['query', '--query', q, ...(inputs ? ['--inputs', JSON.stringify(inputs)] : [])]).then((d) => d.result)
  }
  today() {
    return dayIn(this.config.timeZone)
  }

  /** Create the graph, its properties and the topic tag on first use; resolve property idents. */
  ensure() {
    this.ready ??= (async () => {
      const graphs = (await runCli(this.config, ['graph', 'list'])).graphs ?? []
      if (!graphs.includes(this.graph)) {
        // a worker left over from an earlier attempt can make create time out after the
        // graph already exists: trust a second listing over the error
        await runCli(this.config, ['graph', 'create', '--graph', this.graph]).catch(async (error) => {
          if (!((await runCli(this.config, ['graph', 'list'])).graphs ?? []).includes(this.graph)) throw error
        })
      }
      const idents = await retry(() => this.idents())
      for (const name of PROPS) if (!idents[name]) await this.cli(['upsert', 'property', '--name', name, '--type', 'default'])
      if (!(await this.query(`[:find ?t . :where [?t :block/title ${edn(TOPIC_TAG)}] [?t :block/tags ?c] [?c :db/ident :logseq.class/Tag]]`))) await this.cli(['upsert', 'tag', '--name', TOPIC_TAG])
      this.ident = await this.idents()
    })().catch((e) => {
      this.ready = undefined
      throw e
    })
    return this.ready
  }
  async idents() {
    const rows = (await this.query(`[:find ?n ?i :where [?p :block/tags ?c] [?c :db/ident :logseq.class/Property] [?p :block/title ?n] [?p :db/ident ?i]]`)) ?? []
    const out = {}
    for (const [n, i] of rows) if (PROPS.includes(n) && String(i).startsWith('user.property/')) out[n] = ':' + i
    return out
  }
  /** EDN property map with resolved idents; empty values are skipped. */
  props(values) {
    const parts = Object.entries(values).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${this.ident[k]} ${edn(v)}`)
    return parts.length ? `{${parts.join(' ')}}` : undefined
  }
  async setProps(id, values) {
    const p = this.props(values)
    if (p) await this.cli(['upsert', 'block', '--id', String(id), '--update-properties', p])
  }

  // ---- notes ------------------------------------------------------------------------------

  /** Append one note to today's journal page. @returns {{id: number, day: string}} */
  async note({ content, kind, source = '对话', session }) {
    await this.ensure()
    const day = this.today()
    const args = ['upsert', 'block', '--target-page', day.title, '--content', content]
    const p = this.props({ kind, source, session })
    if (p) args.push('--update-properties', p)
    const res = await this.cli(args)
    return { id: (res.result ?? [])[0], day: day.title }
  }

  /** Top-level journal blocks with their properties, newest day first. */
  async notes({ sinceKey, pendingOnly = false } = {}) {
    await this.ensure()
    const I = this.ident
    const pull = `[:db/id :block/title :block/order {:block/page [:block/journal-day :block/title]} ${PROPS.slice(0, 4).map((k) => `{${I[k]} [:block/title]}`).join(' ')}]`
    const where = `[?p :block/journal-day ?j] ${sinceKey ? `[(>= ?j ${Number(sinceKey)})]` : ''} [?b :block/page ?p] [?b :block/parent ?p] (not [?b :logseq.property/created-from-property _])`
    const rows = (await this.query(`[:find (pull ?b ${pull}) :where ${where}]`)) ?? []
    const val = (b, k) => b[I[k].slice(1)]?.['block/title'] ?? ''
    const notes = rows.map(([b]) => ({
      id: b['db/id'],
      text: b['block/title'] ?? '',
      order: b['block/order'],
      dayKey: b['block/page']?.['block/journal-day'],
      day: b['block/page']?.['block/title'],
      kind: val(b, 'kind'),
      source: val(b, 'source'),
      session: val(b, 'session'),
      consolidated: val(b, 'consolidated'),
    })).filter((n) => n.text)
    notes.sort((a, b) => b.dayKey - a.dayKey || (a.order < b.order ? -1 : 1))
    return pendingOnly ? notes.filter((n) => !n.consolidated) : notes
  }

  async noteById(id) {
    return (await this.notes()).find((n) => n.id === Number(id))
  }

  /** Edit a pending note (content and/or kind). Consolidated notes are frozen. */
  async updateNote(id, { content, kind }) {
    const note = await this.noteById(id)
    if (!note) throw new Error(`note ${id} not found (only journal notes can be updated)`)
    if (note.consolidated) throw new Error(`note ${id} is already consolidated into "${note.consolidated}"; add a new note instead`)
    if (content) await this.cli(['upsert', 'block', '--id', String(id), '--content', content])
    if (kind) await this.setProps(id, { kind })
    return note.day
  }

  /** Mark notes as consolidated into `to` (a topic title, 丢弃 or 整理). */
  async mark(ids, to) {
    await this.ensure()
    for (const id of ids) await this.setProps(id, { consolidated: to })
  }

  /** Delete consolidated notes older than `days`. Pending notes are never deleted. */
  async cleanup(days) {
    const cutoff = dayIn(this.config.timeZone, new Date(Date.now() - days * 86_400_000)).key
    const old = (await this.notes()).filter((n) => n.consolidated && n.consolidated !== DIGEST && n.dayKey < cutoff)
    for (let i = 0; i < old.length; i += 50) await this.cli(['remove', 'block', '--id', JSON.stringify(old.slice(i, i + 50).map((n) => n.id))])
    return old.length
  }

  // ---- pages ------------------------------------------------------------------------------

  /** Topic pages (tag 主题), without the core page. */
  async topics() {
    await this.ensure()
    const I = this.ident
    const rows = (await this.query(`[:find (pull ?p [:db/id :block/title {${I.summary} [:block/title]} {${I.aka} [:block/title]} {${I.as_of} [:block/title]}]) :where [?t :block/title ${edn(TOPIC_TAG)}] [?t :block/tags ?c] [?c :db/ident :logseq.class/Tag] [?p :block/tags ?t]]`)) ?? []
    const v = (p, k) => p[I[k].slice(1)]?.['block/title'] ?? ''
    return rows.map(([p]) => ({ id: p['db/id'], title: p['block/title'], summary: v(p, 'summary'), aka: v(p, 'aka'), asOf: v(p, 'as_of') }))
      .filter((t) => t.title !== CORE_PAGE)
      .sort((a, b) => (a.asOf < b.asOf ? 1 : -1))
  }

  async pageId(title) {
    return this.query(`[:find ?p . :where [?p :block/title ${edn(title)}] [?p :block/name _]]`)
  }

  /** Outline of a page (all levels), or [] when absent/empty. */
  async read(title, { changelog = true } = {}) {
    await this.ensure()
    const pid = await this.pageId(title)
    if (!pid) return []
    const rows = (await this.query(`[:find (pull ?b [:db/id :block/title :block/order {:block/parent [:db/id]}]) :in $ ?p :where [?b :block/page ?p] (not [?b :logseq.property/created-from-property _])]`, [pid])) ?? []
    const blocks = rows.map((r) => r[0])
    return renderTree(changelog ? blocks : dropSubtree(blocks, pid, CHANGELOG), pid)
  }

  /**
   * Replace a topic page's body, keeping and extending its 变更记录.
   * @returns {{chars: number, created: boolean}}
   */
  async writeTopic({ title, summary, aka, body, change }) {
    await this.ensure()
    if (/[/#]/.test(title)) throw new Error('page titles cannot contain "/" or "#"')
    const today = this.today().iso
    const pid = await this.pageId(title)
    let history = []
    if (pid) {
      const rows = (await this.query(`[:find (pull ?b [:db/id :block/title :block/order {:block/parent [:db/id]}]) :in $ ?p :where [?b :block/page ?p] (not [?b :logseq.property/created-from-property _])]`, [pid])) ?? []
      const blocks = rows.map((r) => r[0])
      const log = blocks.find((b) => b['block/parent']?.['db/id'] === pid && b['block/title'] === CHANGELOG)
      if (log) history = renderTree(blocks, log['db/id']).map((l) => l.replace(/^\s*- /, ''))
      const top = blocks.filter((b) => b['block/parent']?.['db/id'] === pid).map((b) => b['db/id'])
      for (let i = 0; i < top.length; i += 50) await this.cli(['remove', 'block', '--id', JSON.stringify(top.slice(i, i + 50))])
    }
    await this.cli(['upsert', 'page', '--page', title, '--update-tags', JSON.stringify([TOPIC_TAG]), '--update-properties', this.props({ summary, aka, as_of: today })])
    if (change) history.unshift(`${today} ${change}`)
    const outline = toOutline(body) + (history.length ? `- ${CHANGELOG}\n${history.map((h) => '  - ' + h).join('\n')}\n` : '')
    if (outline) await this.writeBlocks(title, outline)
    return { chars: String(body).length, created: !pid }
  }

  async writeBlocks(title, outline) {
    const dir = await mkdtemp(join(tmpdir(), 'logseq-memory-'))
    try {
      const file = join(dir, 'blocks.md')
      await writeFile(file, outline)
      await this.cli(['upsert', 'block', '--target-page', title, '--blocks-file', file])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  // ---- search -----------------------------------------------------------------------------

  /** Blocks matching `query` with their page; topic pages first, then notes newest first. */
  async search(query, limit = 20) {
    await this.ensure()
    const items = ((await this.cli(['search', 'block', '--content', query])).items ?? []).slice(0, 60)
    if (!items.length) return []
    const ids = items.map((i) => i['db/id'])
    const rows = (await this.query(`[:find ?b ?pt ?j ?cfp :in $ [?b ...] :where [?b :block/page ?p] [?p :block/title ?pt] [(get-else $ ?p :block/journal-day 0) ?j] [(get-else $ ?b :logseq.property/created-from-property 0) ?cfp]]`, [ids])) ?? []
    const propName = new Map(Object.entries(this.ident).map(([k, v]) => [v.slice(1), k]))
    const propIds = new Map()
    for (const [, , , cfp] of rows) if (cfp && !propIds.has(cfp)) propIds.set(cfp, propName.get(await this.query('[:find ?i . :in $ ?e :where [?e :db/ident ?i]]', [cfp])))
    const LABEL = { summary: '摘要', aka: '别名' }
    // a property value block stays in the DB after the value changes: keep only current ones
    const propBlocks = rows.filter((r) => r[3]).map((r) => r[0])
    const current = new Set(propBlocks.length ? ((await this.query('[:find [?b ...] :in $ [?b ...] :where [?b :block/page ?p] [?b :logseq.property/created-from-property ?prop] [?prop :db/ident ?i] [?p ?i ?b]]', [propBlocks])) ?? []) : [])
    const page = new Map(rows.filter((r) => !r[3] || current.has(r[0])).map(([b, pt, j, cfp]) => [b, { page: pt, dayKey: j, prop: cfp ? propIds.get(cfp) : undefined }]))
    return items.filter((i) => page.has(i['db/id']) && i['block/title'] !== CHANGELOG)
      .map((i) => ({ id: i['db/id'], text: i['block/title'], ...page.get(i['db/id']) }))
      .filter((h) => !h.prop || LABEL[h.prop])
      .map((h) => (h.prop ? { ...h, text: `${LABEL[h.prop]}：${h.text}` } : h))
      .sort((a, b) => (a.dayKey !== 0) - (b.dayKey !== 0) || b.dayKey - a.dayKey)
      .slice(0, limit)
  }
}
