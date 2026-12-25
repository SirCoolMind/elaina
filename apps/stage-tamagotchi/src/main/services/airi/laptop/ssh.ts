import process from 'node:process'

import { readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { join } from 'node:path'

import { array, nullish, number, object, parse, string } from 'valibot'

const CHECK_TIMEOUT_MS = 4_000

// The schema drops every other field, so passwords, key files, and notes never leave this module.
const sessionsSchema = array(object({
  name: string(),
  host: string(),
  port: nullish(number()),
  user: nullish(string()),
  group: nullish(string()),
  lastUsed: nullish(string()),
  jump: nullish(string()),
}))

function answers(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, timeout: CHECK_TIMEOUT_MS })
    const finish = (result: boolean) => {
      socket.destroy()
      resolve(result)
    }
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

export async function readServers(check: boolean, path = join(process.env.LOCALAPPDATA ?? '', 'SSHLaunchManager', 'sessions.json')) {
  const text = await readFile(path, 'utf8').catch(() => {
    throw new Error('SSH Manager has no saved servers on this computer.')
  })
  const sessions = parse(sessionsSchema, JSON.parse(text.replace(/^\uFEFF/, '')))
  return Promise.all(sessions.map(async ({ name, host, port, user, group, lastUsed, jump }) => {
    let online: string | undefined
    if (check) {
      // Only the jump host can reach such a server.
      if (jump)
        online = 'not tested, it needs a jump host'
      else
        online = await answers(host, port ?? 22) ? 'answers' : 'does not answer'
    }
    return { name, address: `${host}:${port ?? 22}`, user, group, lastUsed: lastUsed || 'never', online }
  }))
}
