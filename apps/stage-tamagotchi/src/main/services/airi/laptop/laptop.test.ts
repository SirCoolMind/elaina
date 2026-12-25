import type { PlannerChange, PlannerItem } from '../../../../shared/eventa/laptop'

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { nextDue, Planner } from './planner'
import { findProgram } from './programs'
import { describeSelf, saveUpdateRequest } from './self'
import { readServers } from './ssh'
import { formatBytes, readFolder, readWrites } from './vitals'
import { parseContainers, parseDistros } from './wsl'

vi.mock('electron', () => ({ shell: {} }))

let directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'airi-laptop-'))
})
afterEach(() => rm(directory, { recursive: true, force: true }))

describe('planner', () => {
  const now = new Date(2026, 0, 2, 9, 0).getTime() // A Friday.
  const change = (input: Partial<PlannerChange>): PlannerChange => ({ action: 'add', id: null, kind: null, text: null, inMinutes: null, at: null, repeat: null, ...input })
  function createPlanner() {
    let items: PlannerItem[] = []
    return new Planner({ read: () => items, write: next => items = next })
  }

  it('reminds one time', () => {
    const planner = createPlanner()
    planner.apply(change({ kind: 'reminder', text: 'Drink water', inMinutes: 10 }), now)
    expect(planner.takeDue(now + 9 * 60_000)).toEqual([])
    expect(planner.takeDue(now + 10 * 60_000)).toEqual([{ text: 'Drink water', late: false }])
    expect(planner.takeDue(now + 11 * 60_000)).toEqual([])
  })

  it('says that a reminder is late after the app was closed', () => {
    const planner = createPlanner()
    planner.apply(change({ kind: 'reminder', text: 'Call', at: '2026-01-02T10:00' }), now)
    expect(planner.takeDue(new Date(2026, 0, 2, 12, 0).getTime())).toEqual([{ text: 'Call', late: true }])
  })

  it('moves a weekday reminder over the weekend and past the days that were missed', () => {
    expect(nextDue(now, 'weekdays', now)).toBe(new Date(2026, 0, 5, 9, 0).getTime())
    expect(nextDue(now, 'daily', new Date(2026, 0, 6, 12, 0).getTime())).toBe(new Date(2026, 0, 7, 9, 0).getTime())
    expect(nextDue(now, 'none', now)).toBeNull()
  })

  it('refuses a reminder without a time or in the past', () => {
    const planner = createPlanner()
    expect(() => planner.apply(change({ kind: 'reminder', text: 'x' }), now)).toThrow('needs a time')
    expect(() => planner.apply(change({ kind: 'reminder', text: 'x', at: '2026-01-01T09:00' }), now)).toThrow('in the past')
  })

  it('completes, reopens, and deletes by id', () => {
    const planner = createPlanner()
    const { id } = planner.apply(change({ kind: 'task', text: 'Report' }), now)
    expect(planner.apply(change({ action: 'complete', id }), now).done).toBe(true)
    expect(planner.apply(change({ action: 'reopen', id }), now).done).toBe(false)
    planner.apply(change({ action: 'delete', id }), now)
    expect(planner.items()).toEqual([])
    expect(() => planner.apply(change({ action: 'delete', id }), now)).toThrow('planner_list')
  })
})

describe('vitals', () => {
  it('reads the writes of today and the totals of seven days', async () => {
    const path = join(directory, 'daily_writes.sqlite')
    const database = new DatabaseSync(path)
    database.exec(`CREATE TABLE daily_writes (local_date TEXT, app_key TEXT, display_name TEXT, exe_path TEXT, bytes_written INTEGER);
      INSERT INTO daily_writes VALUES ('2026-01-08', 'a', 'Browser', NULL, 3221225472), ('2026-01-08', 'b', 'Editor', NULL, 1048576), ('2026-01-01', 'a', 'Browser', NULL, 5), ('2026-01-02', 'a', 'Browser', NULL, 2097152);`)
    database.close()
    const result = await readWrites(path, new Date(2026, 0, 8, 12))
    expect(result.writtenTodayByApp).toEqual([{ app: 'Browser', written: '3.0 GB' }, { app: 'Editor', written: '1 MB' }])
    expect(result.writtenByDay.map(day => day.day)).toEqual(['2026-01-08', '2026-01-02'])
  })

  it('measures the entries of a folder, largest first', async () => {
    await mkdir(join(directory, 'big', 'inner'), { recursive: true })
    await writeFile(join(directory, 'big', 'inner', 'a.bin'), 'x'.repeat(3_000_000))
    await writeFile(join(directory, 'small.txt'), 'x')
    const result = await readFolder(directory)
    expect(result.entries).toEqual([{ name: 'big', size: '3 MB' }, { name: 'small.txt', size: '1 KB' }])
    expect(result.complete).toBe(true)
    await expect(readFolder('relative')).rejects.toThrow('full path')
  })

  it('says that a size is not complete when the time ends', async () => {
    await mkdir(join(directory, 'big'))
    const result = await readFolder(directory, -1)
    expect(result.entries[0].size).toMatch(/^at least /)
  })

  it('formats sizes', () => {
    expect([formatBytes(500), formatBytes(1.5 * 1024 ** 3), formatBytes(2 * 1024 ** 4)]).toEqual(['1 KB', '1.5 GB', '2.00 TB'])
  })
})

describe('self', () => {
  it('tells the character its settings, also without source code', async () => {
    const text = await describeSelf({ version: '1.2.3', settings: { 'Send speech automatically': 'off, so speech waits as a draft' } })
    expect(text).toContain('- Send speech automatically: off')
    expect(text).toContain('1.2.3')
    expect(text).not.toContain('last changes')
  })

  it('writes a request that a coding agent can read', async () => {
    const { path, text } = await saveUpdateRequest({ title: 'Hide chat: on Escape!', problem: 'Escape does nothing.', wanted: 'Escape hides the chat.', cause: null }, { version: '1.2.3', directory: join(directory, 'requests'), settings: { Brain: 'agy-cli' }, now: new Date(2026, 0, 2, 9, 5) })
    expect(path).toBe(join(directory, 'requests', '2026-01-02-0905-hide-chat-on-escape.md'))
    expect(await readFile(path, 'utf8')).toBe(text)
    expect(text).toContain('## What must happen\n\nEscape hides the chat.')
    expect(text).toContain('- Brain: agy-cli')
    expect(text).not.toContain('Possible cause')
  })
})

describe('managers', () => {
  it('reads only the system names from the settings', () => {
    expect(parseDistros('distro = "Linux-A"\nprojects_distro = "box"\n[[terminals]]\ndistro = "other"')).toEqual({ containers: 'Linux-A', projects: 'box' })
    expect(parseDistros('')).toEqual({ containers: 'Ubuntu-24.04', projects: 'devbox' })
  })

  it('reads the container list', () => {
    expect(parseContainers('db|running|Up 2 hours|127.0.0.1:5432->5432/tcp\nold|exited|Exited (0) 2 weeks ago|\n')).toEqual([
      { name: 'db', on: true, status: 'Up 2 hours', ports: '127.0.0.1:5432->5432/tcp' },
      { name: 'old', on: false, status: 'Exited (0) 2 weeks ago', ports: '' },
    ])
  })

  it('finds a program without regard to case and separators', () => {
    expect(findProgram('wsl-launch-manager')).toBe('WSL Launch Manager')
    expect(findProgram('cmd.exe')).toBeUndefined()
  })

  it('never returns a password, a key file, or a note, and tests which servers answer', async () => {
    const server = createServer().listen(0, '127.0.0.1')
    await new Promise(resolve => server.once('listening', resolve))
    const port = (server.address() as { port: number }).port
    const path = join(directory, 'sessions.json')
    const secret = { secret: 'TOP-SECRET', keyFile: 'TOP-SECRET', notes: 'TOP-SECRET', extra: 'TOP-SECRET' }
    await writeFile(path, `\uFEFF${JSON.stringify([
      { name: 'web', host: '127.0.0.1', port, user: 'root', group: 'Work', lastUsed: '', jump: '', ...secret },
      { name: 'inner', host: '192.0.2.1', port: 22, user: 'root', group: '', lastUsed: '2026-01-01', jump: 'web', ...secret },
    ])}`)
    const servers = await readServers(true, path)
    server.close()
    expect(servers.map(entry => entry.online)).toEqual(['answers', 'not tested, it needs a jump host'])
    expect(JSON.stringify(servers)).not.toContain('TOP-SECRET')
  })
})
