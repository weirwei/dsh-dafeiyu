// Runs the Logseq 2.0 CLI that dsh-logseq-sync stages under ~/.dsh/logseq (runtime + auth).
// Sharing its HOME means one db-worker-node per graph, also used by its sync daemon.
import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export class LogseqError extends Error {}

/** Newest staged runtime, e.g. ~/.dsh/logseq/runtime/2.0.2/js/logseq-cli.js */
export function findCli(home) {
  const root = join(home, 'runtime')
  if (!existsSync(root)) return undefined
  const versions = readdirSync(root).filter((v) => existsSync(join(root, v, '.ready'))).sort()
  const latest = versions.at(-1)
  return latest ? join(root, latest, 'js', 'logseq-cli.js') : undefined
}

/**
 * @param {{home: string, timeoutMs?: number}} config
 * @param {string[]} args
 * @returns {Promise<any>} the `data` of the CLI's json envelope
 */
export async function runCli(config, args) {
  try {
    return await runOnce(config, args)
  } catch (error) {
    // the per-graph worker sometimes drops the first request after a (re)start with no output
    if (!(error instanceof LogseqError) || !/no output/.test(error.message)) throw error
    await new Promise((r) => setTimeout(r, 500))
    return runOnce(config, args)
  }
}

function runOnce(config, args) {
  const cli = findCli(config.home)
  if (!cli) return Promise.reject(new LogseqError(`Logseq CLI runtime not found under ${config.home}/runtime (install dsh-logseq-sync first)`))
  const timeoutMs = config.timeoutMs ?? 30_000
  const env = { ...process.env, HOME: config.home, LOGSEQ_KEYTAR_FILE: join(config.home, '.keytar.json') }
  delete env.NODE_OPTIONS
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args, '--output', 'json', '--timeout-ms', String(timeoutMs)], {
      cwd: config.home,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs + 15_000,
      killSignal: 'SIGKILL',
    })
    let out = ''
    child.stdout.setEncoding('utf8').on('data', (c) => (out += c))
    child.stderr.resume()
    child.on('error', (e) => reject(new LogseqError(`logseq ${args[0]} failed to run: ${e.message}`)))
    child.on('close', () => {
      const line = out.trim().split('\n').reverse().find((l) => l.startsWith('{'))
      let env
      try {
        env = JSON.parse(line ?? '')
      } catch {
        return reject(new LogseqError(`logseq ${args.slice(0, 2).join(' ')}: ${out.trim().slice(0, 300) || 'no output'}`))
      }
      if (env.status === 'ok') return resolve(env.data)
      reject(new LogseqError(`logseq ${args.slice(0, 2).join(' ')}: ${env.error?.message ?? JSON.stringify(env.error)}`))
    })
  })
}
