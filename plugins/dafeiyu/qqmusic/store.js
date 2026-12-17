/**
 * Files under the qqmusic data directory (default ~/.dsh/qqmusic, mode 700):
 * - secret        32 random bytes (hex) that seal the QQ Music session token. Generated once and kept,
 *                 because a new secret makes every saved token unreadable (the user would rescan).
 * - session.json  { token, expiresAt, loginAt } of the logged-in account. The token is the sealed
 *                 credential itself, so the file is mode 600 and never logged.
 */
import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export function createStore(dir) {
  const secretPath = join(dir, 'secret')
  const sessionPath = join(dir, 'session.json')

  async function ensureDir() {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await chmod(dir, 0o700)
  }

  async function writePrivate(path, text) {
    await ensureDir()
    const tmp = `${path}.${process.pid}.tmp`
    await writeFile(tmp, text, { mode: 0o600 })
    await rename(tmp, path)
  }

  return {
    async secret() {
      try {
        const value = (await readFile(secretPath, 'utf8')).trim()
        if (value.length >= 32) return value
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
      const value = randomBytes(32).toString('hex')
      await writePrivate(secretPath, `${value}\n`)
      return value
    },
    async readSession() {
      try {
        const data = JSON.parse(await readFile(sessionPath, 'utf8'))
        if (data && typeof data.token === 'string' && data.token) return data
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
      }
      return null
    },
    async writeSession(session) {
      await writePrivate(sessionPath, `${JSON.stringify(session)}\n`)
    },
    async clearSession() {
      await rm(sessionPath, { force: true })
    },
  }
}
