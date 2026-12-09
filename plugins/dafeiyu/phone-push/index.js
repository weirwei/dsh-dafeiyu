/**
 * dsh-dafeiyu/phone-push — registers a `push_notify` tool that sends a notification to the user's
 * phone through Bark. Scheduling is not done here: dsh's own Schedule service wakes the
 * session at the right time, and the agent calls push_notify from that turn.
 */
import { LEVELS, normalizeBarkUrl, sendBark } from './bark.js'

export const name = 'phone-push'
export const inject = []

const TITLE_MAX = 60
const BODY_MAX = 1000

/**
 * @param {any} ctx - cordis context (host plane)
 * @param {{barkUrl?: string, defaultTitle?: string, group?: string}} [options]
 */
export function apply(ctx, options = {}) {
  const log = makeLogger(ctx)
  let barkUrl
  try {
    barkUrl = normalizeBarkUrl(options.barkUrl ?? process.env.BARK_URL)
  } catch (error) {
    log.warn(`push_notify disabled: ${error.message}`)
  }
  if (!barkUrl) log.warn('push_notify has no Bark URL; set barkUrl in the profile patch or BARK_URL')

  ctx.inject(['tools'], (toolCtx) => {
    const dispose = toolCtx.tools.register(buildTool({ barkUrl, defaultTitle: options.defaultTitle, group: options.group, log }))
    console.log(`[phone-push] push_notify registered${barkUrl ? '' : ' (no Bark URL: calls will fail)'}`)
    onDispose(toolCtx, () => typeof dispose === 'function' && dispose())
  })
}

/**
 * @param {{barkUrl?: string, defaultTitle?: string, group?: string, log?: any, fetch?: typeof fetch}} deps
 */
export function buildTool({ barkUrl, defaultTitle, group, log, fetch: doFetch }) {
  return {
    name: 'push_notify',
    description:
      "Send a push notification to the user's iPhone (Bark). Use it to deliver a reminder the user asked for, typically from a scheduled task's turn, " +
      'or when the user explicitly asks to be notified. Do not use it for ordinary replies: the user reads those in the chat. ' +
      'Keep it short: the lock screen shows about two lines. ' +
      'When the user asks to be reminded at a time ("18:00 提醒我下班"), create a scheduled task with schedule_create whose target is the current session ' +
      'and whose prompt says to call push_notify with the reminder text (level timeSensitive); a schedule alone only posts into the chat, which the user will not see on a locked phone.',
    parameters: {
      type: 'object',
      properties: {
        body: { type: 'string', description: `Notification text, at most ${BODY_MAX} characters.` },
        title: { type: 'string', description: `Optional title, at most ${TITLE_MAX} characters.${defaultTitle ? ` Defaults to "${defaultTitle}".` : ''}` },
        level: {
          type: 'string',
          enum: LEVELS,
          description: 'active (default): normal alert. timeSensitive: breaks through Focus mode; use for reminders the user set for a specific time. passive: silent, list only.',
        },
      },
      required: ['body'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(rawArgs, exec) {
      if (!barkUrl) throw new Error('push_notify is not configured: no Bark URL. Tell the user to set barkUrl for the phone-push plugin.')
      const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {}
      const body = typeof args.body === 'string' ? args.body.trim() : ''
      if (!body) throw new Error('body must be a non-empty string')
      if (body.length > BODY_MAX) throw new Error(`body is longer than ${BODY_MAX} characters`)
      const title = (typeof args.title === 'string' ? args.title.trim() : '') || defaultTitle || undefined
      if (title && title.length > TITLE_MAX) throw new Error(`title is longer than ${TITLE_MAX} characters`)
      if (args.level !== undefined && !LEVELS.includes(args.level)) throw new Error(`level must be one of ${LEVELS.join(', ')}`)

      await sendBark(barkUrl, { title, body, level: args.level }, { group, signal: exec?.signal, fetch: doFetch })
      log?.info?.(`pushed: ${title ? `${title} / ` : ''}${body.slice(0, 40)}`)
      return 'Notification delivered to Bark.'
    },
    presentCall: (args) => ({ card: 'generic', title: 'Push to phone', kind: 'other', rawInput: args }),
  }
}

function onDispose(ctx, fn) {
  if (typeof ctx.effect === 'function') ctx.effect(() => fn, 'dsh-dafeiyu/phone-push')
  else if (typeof ctx.on === 'function') ctx.on('dispose', fn)
}

function makeLogger(ctx) {
  let host
  try {
    host = typeof ctx.logger === 'function' ? ctx.logger('phone-push') : undefined
  } catch {
    host = undefined
  }
  return {
    info: (m) => (host?.info ? host.info(m) : console.log(`[phone-push] ${m}`)),
    warn: (m) => (host?.warn ? host.warn(m) : console.warn(`[phone-push] ${m}`)),
  }
}

export default { name, inject, apply }
