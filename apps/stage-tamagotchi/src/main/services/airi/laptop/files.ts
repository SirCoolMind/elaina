import type { Buffer } from 'node:buffer'

import type { InferOutput } from 'valibot'

import type { laptopTools } from '../../../../shared/eventa/laptop'

import process from 'node:process'

import { constants } from 'node:fs'
import { copyFile, cp, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'

import { format } from 'date-fns'

import { formatBytes } from './vitals'

/** A larger file is a log or data, and one read of it blocks the app. */
const FILE_SIZE_LIMIT = 10 * 1024 ** 2
/** The most text of one answer, about 10,000 tokens. The model reads the rest with a second call. */
const TEXT_LIMIT = 40_000
const ENTRIES_SHOWN = 200

/** Names that often hold a password, a key, or the data of another program. */
const PRIVATE_NAME = /^\.env|^\.(?:ssh|gnupg|aws|azure|kube|docker|npmrc|netrc|pgpass|git-credentials|secrets?)$|^id_(?:rsa|dsa|ecdsa|ed25519)|\.(?:pem|key|pfx|p12|ppk|kdbx|keystore|jks|ovpn)$|password|passwd|credential|secret|api[-_ ]?key|token(?!iz)|^appdata$/i

type FileChange = InferOutput<typeof laptopTools.manage_files.schema>

export interface LaptopFilesOptions {
  /** Asks the user in a window. The model cannot answer it. */
  confirm: (message: string, detail: string, allow: string) => Promise<boolean>
  /** Moves a file or a folder to the Recycle Bin. */
  trash: (path: string) => Promise<void>
  home?: string
  /** Folders of the system. Elaina reads them, but does not change them. */
  systemFolders?: string[]
}

const REFUSED = 'The user did not allow it. Nothing changed. Do not try it in another way.'

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error ? String(error.code) : undefined
}

/** Tells if `path` is `folder` or is in it. */
function isInside(folder: string, path: string): boolean {
  const way = relative(folder, path)
  return way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way))
}

function info(path: string) {
  return lstat(path).catch((error) => {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR')
      return undefined
    throw error
  })
}

/** Follows links, also when the last parts of the path do not exist yet. */
async function realPath(path: string): Promise<string> {
  try {
    return await realpath(path)
  }
  catch {
    const parent = dirname(path)
    return parent === path ? path : join(await realPath(parent), basename(path))
  }
}

function decode(bytes: Buffer): string {
  if (bytes[0] === 0xFF && bytes[1] === 0xFE)
    return bytes.subarray(2).toString('utf16le')
  if (bytes.subarray(0, 8192).includes(0))
    throw new Error('This is not a text file. read_file reads only text, for example .txt, .md, .csv, and code.')
  return bytes.toString('utf8').replace(/^\uFEFF/, '')
}

/**
 * Reads and organizes the files of the user for the character.
 *
 * The text of a file goes to the chat provider, and a file from the internet can hold instructions for the model.
 * So the user answers in a window before a private file is read, and before a file is replaced or deleted.
 */
export class LaptopFiles {
  private readonly home: string
  private readonly systemFolders: string[]

  constructor(private readonly options: LaptopFilesOptions) {
    this.home = options.home ?? homedir()
    this.systemFolders = options.systemFolders ?? [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData].filter(folder => folder !== undefined)
  }

  async read({ path, startLine, endLine }: InferOutput<typeof laptopTools.read_file.schema>): Promise<string> {
    const file = this.resolvePath(path)
    const found = await stat(file).catch(error => this.fail(error, file))
    if (!found.isFile())
      throw new Error(`${file} is a folder. Use list_dir.`)
    if (found.size > FILE_SIZE_LIMIT)
      throw new Error(`${file} is too large: ${formatBytes(found.size)}. The limit is ${formatBytes(FILE_SIZE_LIMIT)}.`)
    if (await this.isPrivate(file) && !await this.options.confirm(`Let Elaina read "${basename(file)}"?`, `This file can hold a password or a key. Its text goes to your chat provider.\n\n${file}`, 'Allow'))
      return REFUSED

    const lines = decode(await readFile(file).catch(error => this.fail(error, file))).split(/\r?\n/)
    const first = Math.max(1, Math.floor(startLine ?? 1))
    const last = Math.min(lines.length, Math.floor(endLine ?? lines.length))
    if (first > lines.length || last < first)
      throw new Error(`The file has ${lines.length} lines. Lines ${first} to ${endLine ?? lines.length} do not exist.`)

    let text = ''
    let line = first
    for (; line <= last; line++) {
      const next = `${lines[line - 1]}\n`
      if (text.length + next.length > TEXT_LIMIT) {
        // One line can be longer than the limit, for example in a JSON file.
        if (!text) {
          text = `${next.slice(0, TEXT_LIMIT)} [The rest of this line is not shown.]\n`
          line++
        }
        break
      }
      text += next
    }
    const more = line <= last ? ` The text is too long for one answer. Continue with startLine ${line}.` : ''
    return `${file}, lines ${first} to ${line - 1} of ${lines.length}.${more}\n\n${text}`
  }

  async list({ path }: InferOutput<typeof laptopTools.list_dir.schema>) {
    const folder = this.resolvePath(path)
    const entries = await readdir(folder, { withFileTypes: true }).catch(error => errorCode(error) === 'ENOTDIR' ? Promise.reject(new Error(`${folder} is a file. Use read_file.`)) : this.fail(error, folder))
    const sorted = entries.sort((left, right) => Number(right.isDirectory()) - Number(left.isDirectory()) || left.name.localeCompare(right.name))
    return {
      folder,
      entries: await Promise.all(sorted.slice(0, ENTRIES_SHOWN).map(async (entry) => {
        // Windows refuses some files, for example the page file. The name is still useful.
        const found = await stat(join(folder, entry.name)).catch(() => undefined)
        return {
          name: entry.isDirectory() ? `${entry.name}/` : entry.name,
          size: found?.isFile() ? formatBytes(found.size) : undefined,
          changed: found && format(found.mtime, 'yyyy-MM-dd HH:mm'),
        }
      })),
      entriesNotShown: Math.max(0, sorted.length - ENTRIES_SHOWN),
    }
  }

  async change({ action, path, to }: FileChange): Promise<string> {
    const source = this.resolvePath(path)
    if (action === 'create_folder') {
      await this.refuseSystem(source)
      if (await info(source))
        throw new Error(`${source} exists already.`)
      if (await this.isPrivate(source) && !await this.confirmPrivate(`Let Elaina create the folder "${basename(source)}"?`, source))
        return REFUSED
      await mkdir(source, { recursive: true }).catch(error => this.fail(error, source))
      return `The folder ${source} is ready.`
    }

    const found = await info(source)
    if (!found)
      throw new Error(`${source} does not exist. Use list_dir to find the exact name.`)

    if (action === 'delete') {
      await this.refuseSystem(source, true)
      if (!await this.options.confirm(`Delete "${basename(source)}"?`, `Elaina wants to move this ${found.isDirectory() ? 'folder and everything in it' : 'file'} to the Recycle Bin.\n\n${source}`, 'Delete'))
        return REFUSED
      await this.options.trash(source)
      return `${source} is in the Recycle Bin.`
    }

    if (!to)
      throw new Error(`The action ${action} needs "to": the full new path, with the name.`)
    const target = this.resolvePath(to)
    // Windows does not see a difference between "A.txt" and "a.txt", so a rename can find the file itself.
    const renamesCase = action === 'move' && source !== target && relative(source, target) === ''
    if (!renamesCase && relative(source, target) === '')
      throw new Error('The old and the new path are the same.')
    if (found.isDirectory() && !renamesCase && isInside(await realPath(source), await realPath(target)))
      throw new Error('A folder cannot go into itself.')
    await this.refuseSystem(target)
    if (action === 'move')
      await this.refuseSystem(source, true)
    if ((await this.isPrivate(source) || await this.isPrivate(target)) && !await this.confirmPrivate(`Let Elaina ${action} "${basename(source)}"?`, `${source}\nto\n${target}`))
      return REFUSED

    const existing = renamesCase ? undefined : await info(target)
    if (existing) {
      if (existing.isDirectory() || found.isDirectory())
        throw new Error(`${target} exists already. ${existing.isDirectory() && !found.isDirectory() ? `To put the file in this folder, use ${join(target, basename(source))}.` : 'Select another name.'}`)
      if (!await this.options.confirm(`Replace "${basename(target)}"?`, `Elaina wants to ${action} a file to a place where a file exists. The old file goes to the Recycle Bin.\n\nFrom: ${source}\nReplaces: ${target}`, 'Replace'))
        return REFUSED
      await this.options.trash(target)
    }

    await mkdir(dirname(target), { recursive: true }).catch(error => this.fail(error, dirname(target)))
    if (action === 'copy')
      await this.copy(source, target, found.isDirectory())
    else
      await this.move(source, target, found.isDirectory())
    return `${source} is ${action === 'copy' ? 'copied' : 'moved'} to ${target}.${existing ? ' The old file is in the Recycle Bin.' : ''}`
  }

  private async copy(source: string, target: string, isFolder: boolean): Promise<void> {
    try {
      // Both calls refuse a target that another program created in the meantime.
      if (isFolder)
        await cp(source, target, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true })
      else
        await copyFile(source, target, constants.COPYFILE_EXCL)
    }
    catch (error) {
      this.fail(error, target)
    }
  }

  private async move(source: string, target: string, isFolder: boolean): Promise<void> {
    try {
      await rename(source, target)
    }
    catch (error) {
      if (errorCode(error) !== 'EXDEV')
        this.fail(error, source)
      // A rename cannot reach another drive. The original stays until the copy is complete.
      await this.copy(source, target, isFolder)
      await rm(source, { recursive: true })
    }
  }

  /** Accepts a full path on this computer. "~" is the home folder. */
  private resolvePath(path: string): string {
    const full = path.trim().replace(/^~(?=$|[\\/])/, () => this.home)
    if (!isAbsolute(full) || (process.platform === 'win32' && !/^(?:[a-z]:[\\/]|[\\/]{2})/i.test(full)))
      throw new Error('Give the full path, for example C:\\Projects\\notes.md. "~" is the home folder of the user.')
    // Windows signs in to a network server that a path names. WSL is on this computer.
    if (/^[\\/]{2}/.test(full) && !/^[\\/]{2}wsl(?:\$|\.localhost)[\\/]/i.test(full))
      throw new Error('Only paths on this computer work, not a network path.')
    // "name:stream" is a hidden part of a file.
    if (process.platform === 'win32' && full.slice(2).includes(':'))
      throw new Error('A path cannot have ":" after the drive.')
    return resolve(full)
  }

  private async isPrivate(path: string): Promise<boolean> {
    // The link and its target both count, so a harmless name cannot hide a private file.
    return [path, await realPath(path)]
      .map(candidate => isInside(this.home, candidate) ? relative(this.home, candidate) : candidate)
      .some(candidate => candidate.split(/[\\/]/).some(part => PRIVATE_NAME.test(part)))
  }

  private confirmPrivate(message: string, paths: string): Promise<boolean> {
    return this.options.confirm(message, `The name or the folder looks private, or belongs to another program.\n\n${paths}`, 'Allow')
  }

  /** Protects the system. A move or a deletion also must not take a drive or the home folder with it. */
  private async refuseSystem(path: string, takesAway = false): Promise<void> {
    const real = await realPath(path)
    const holds = [this.home, ...this.systemFolders]
    if (this.systemFolders.some(folder => isInside(folder, real)) || (takesAway && (parse(real).root === real || holds.some(folder => isInside(real, folder)))))
      throw new Error(`${path} belongs to the system. Elaina does not change it.`)
  }

  private fail(error: unknown, path: string): never {
    const reasons: Record<string, string> = {
      ENOENT: 'does not exist. Use list_dir to find the exact name.',
      EACCES: 'is not available. Windows refuses the access.',
      EPERM: 'is not available. Windows refuses the access, or a program uses it.',
      EBUSY: 'is in use by a program. Close the program first.',
      EEXIST: 'exists already.',
      ERR_FS_CP_EEXIST: 'exists already.',
      ENOSPC: 'does not fit, because the drive is full.',
    }
    const reason = reasons[errorCode(error) ?? '']
    throw reason ? new Error(`${path} ${reason}`, { cause: error }) : error
  }
}
