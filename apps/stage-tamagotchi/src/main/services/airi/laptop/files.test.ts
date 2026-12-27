import type { LaptopFilesOptions } from './files'

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LaptopFiles } from './files'

let directory: string
let bin: string
let files: LaptopFiles
const confirm = vi.fn<LaptopFilesOptions['confirm']>()

beforeEach(async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'airi-files-')))
  directory = join(root, 'home')
  bin = join(root, 'bin')
  await Promise.all([mkdir(directory), mkdir(bin)])
  confirm.mockReset().mockResolvedValue(true)
  files = new LaptopFiles({ confirm, home: directory, systemFolders: [join(root, 'system')], trash: path => rename(path, join(bin, basename(path))) })
})
afterEach(() => rm(join(directory, '..'), { recursive: true, force: true }))

const at = (...parts: string[]) => join(directory, ...parts)
const read = (path: string, startLine: number | null = null, endLine: number | null = null) => files.read({ path, startLine, endLine })
const move = (path: string, to: string | null) => files.change({ action: 'move', path, to })

describe('reading', () => {
  it('reads a file, a part of it, and a path from the home folder', async () => {
    await writeFile(at('notes.md'), '\uFEFFone\r\ntwo\r\nthree')
    expect(await read(at('notes.md'))).toBe(`${at('notes.md')}, lines 1 to 3 of 3.\n\none\ntwo\nthree\n`)
    expect(await read('~/notes.md', 2, 2)).toContain('lines 2 to 2 of 3.\n\ntwo\n')
    await expect(read(at('notes.md'), 9)).rejects.toThrow('has 3 lines')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('gives a long file in parts without a gap', async () => {
    const lines = Array.from({ length: 5000 }, (_, index) => `line ${index + 1} of the log`)
    await writeFile(at('long.log'), lines.join('\n'))
    const text: string[] = []
    let next: number | null = 1
    while (next) {
      const [head, ...body]: string[] = (await read(at('long.log'), next)).split('\n\n')
      text.push(body.join('\n\n'))
      next = Number(head.match(/startLine (\d+)/)?.[1]) || null
    }
    expect(text.length).toBeGreaterThan(1)
    expect(text.join('')).toBe(`${lines.join('\n')}\n`)
  })

  it('explains why it cannot read', async () => {
    await writeFile(at('photo.png'), new Uint8Array([1, 0, 2]))
    await writeFile(at('huge.log'), new Uint8Array(11 * 1024 ** 2))
    await expect(read(at('missing.md'))).rejects.toThrow('does not exist')
    await expect(read(at('photo.png'))).rejects.toThrow('not a text file')
    await expect(read(at('huge.log'))).rejects.toThrow('too large: 11 MB')
    await expect(read(directory)).rejects.toThrow('Use list_dir')
    await expect(read('notes.md')).rejects.toThrow('full path')
    await expect(read('\\\\server\\share\\notes.md')).rejects.toThrow(process.platform === 'win32' ? 'network path' : 'full path')
  })

  it('asks before it reads a private file, also through a link', async () => {
    confirm.mockResolvedValue(false)
    await mkdir(at('.ssh'))
    for (const name of ['.env', 'elevenlabs-api-key.txt', join('.ssh', 'config')]) {
      await writeFile(at(name), 'hidden words')
      expect(await read(at(name))).toContain('did not allow')
    }
    await symlink(at('.ssh'), at('harmless'), 'junction')
    expect(await read(at('harmless', 'config'))).toContain('did not allow')
    expect(confirm).toHaveBeenCalledTimes(4)

    confirm.mockResolvedValue(true)
    expect(await read(at('.env'))).toContain('hidden words')
  })

  it('lists folders first', async () => {
    await mkdir(at('work'))
    await writeFile(at('a.txt'), 'x')
    const { entries } = await files.list({ path: '~' })
    expect(entries.map(entry => [entry.name, entry.size])).toEqual([['work/', undefined], ['a.txt', '1 KB']])
    await expect(files.list({ path: at('a.txt') })).rejects.toThrow(/Use read_file|does not exist/)
  })
})

describe('changes', () => {
  it('creates folders, copies, moves, and renames without a question', async () => {
    await files.change({ action: 'create_folder', path: at('work', 'old'), to: null })
    await writeFile(at('work', 'a.txt'), 'a')
    await files.change({ action: 'copy', path: at('work', 'a.txt'), to: at('b.txt') })
    await files.change({ action: 'copy', path: at('work'), to: at('copy') })
    await move(at('work'), at('new', 'work'))
    await move(at('b.txt'), at('B.txt'))
    expect(await readdir(directory)).toEqual(['B.txt', 'copy', 'new'])
    expect(await readFile(at('new', 'work', 'a.txt'), 'utf8')).toBe('a')
    expect(existsSync(at('copy', 'old'))).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('replaces a file only after a yes, and keeps the old one in the bin', async () => {
    await writeFile(at('new.txt'), 'new')
    await writeFile(at('old.txt'), 'old')
    confirm.mockResolvedValueOnce(false)
    expect(await move(at('new.txt'), at('old.txt'))).toContain('Nothing changed')
    expect(await readFile(at('old.txt'), 'utf8')).toBe('old')

    expect(await move(at('new.txt'), at('old.txt'))).toContain('Recycle Bin')
    expect(await readFile(at('old.txt'), 'utf8')).toBe('new')
    expect(await readFile(join(bin, 'old.txt'), 'utf8')).toBe('old')
  })

  it('deletes only after a yes, and only to the bin', async () => {
    await writeFile(at('a.txt'), 'a')
    const remove = () => files.change({ action: 'delete', path: at('a.txt'), to: null })
    confirm.mockResolvedValueOnce(false)
    expect(await remove()).toContain('did not allow')
    expect(existsSync(at('a.txt'))).toBe(true)
    await remove()
    expect(existsSync(at('a.txt'))).toBe(false)
    expect(existsSync(join(bin, 'a.txt'))).toBe(true)
  })

  it('refuses changes that lose files or touch the system', async () => {
    await mkdir(at('one', 'two'), { recursive: true })
    await mkdir(at('three'))
    await writeFile(at('a.txt'), 'a')
    await expect(move(at('one'), at('one', 'two', 'one'))).rejects.toThrow('into itself')
    await expect(move(at('one'), at('three'))).rejects.toThrow('Select another name')
    await expect(move(at('a.txt'), at('three'))).rejects.toThrow(at('three', 'a.txt').slice(-9))
    await expect(move(at('missing'), at('b'))).rejects.toThrow('does not exist')
    await expect(move(at('a.txt'), null)).rejects.toThrow('full new path')
    await expect(move(at('a.txt'), join(directory, '..', 'system', 'a.txt'))).rejects.toThrow('belongs to the system')
    await expect(files.change({ action: 'delete', path: directory, to: null })).rejects.toThrow('belongs to the system')
    await expect(files.change({ action: 'delete', path: join(directory, '..'), to: null })).rejects.toThrow('belongs to the system')
    expect(confirm).not.toHaveBeenCalled()
    expect(await readdir(directory)).toEqual(['a.txt', 'one', 'three'])
  })

  it('asks before it puts a file in a private place', async () => {
    await writeFile(at('start.cmd'), 'x')
    confirm.mockResolvedValue(false)
    expect(await move(at('start.cmd'), at('AppData', 'Startup', 'start.cmd'))).toContain('did not allow')
    expect(await readdir(directory)).toEqual(['start.cmd'])
  })
})
