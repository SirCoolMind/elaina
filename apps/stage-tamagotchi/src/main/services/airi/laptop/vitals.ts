import process from 'node:process'

import { access, readdir, stat } from 'node:fs/promises'
import { cpus, freemem, totalmem, uptime } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { format, subDays } from 'date-fns'

import { runCommand } from '../../../libs/run-command'

const GB = 1024 ** 3
const FOLDER_TIME_LIMIT_MS = 20_000
const FOLDER_ENTRIES_SHOWN = 25

/** Formats a size with the units of Windows, for example "1.5 GB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * GB)
    return `${(bytes / 1024 / GB).toFixed(2)} TB`
  if (bytes >= GB)
    return `${(bytes / GB).toFixed(1)} GB`
  if (bytes >= 1024 ** 2)
    return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.ceil(bytes / 1024)} KB`
}

/** Runs a fixed PowerShell command that writes JSON. No text of the model gets into the command. */
export async function queryPowerShell(command: string): Promise<unknown[]> {
  const result = await runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress @(${command})`], { timeoutMs: 20_000 })
  if (result.code !== 0)
    throw new Error(result.stderr.trim().split('\n')[0] || 'PowerShell failed.')
  return JSON.parse(result.stdout || '[]') as unknown[]
}

/** Lists the local drives. A network drive stays out, because reading a drive of WSL starts its system. */
async function readDrives() {
  const rows = await queryPowerShell('Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID, VolumeName, Size, FreeSpace') as Array<{ DeviceID: string, VolumeName: string | null, Size: number | null, FreeSpace: number | null }>
  return rows.flatMap(({ DeviceID, VolumeName, Size, FreeSpace }) => Size && FreeSpace !== null
    ? [{ drive: DeviceID, name: VolumeName || undefined, total: formatBytes(Size), used: formatBytes(Size - FreeSpace), free: formatBytes(FreeSpace), usedPercent: Math.round((1 - FreeSpace / Size) * 100) }]
    : [])
}

async function readProcessorPercent() {
  const sample = () => cpus().reduce((sum, { times }) => ({
    idle: sum.idle + times.idle,
    all: sum.all + times.idle + times.user + times.sys + times.irq + times.nice,
  }), { idle: 0, all: 0 })
  const first = sample()
  await sleep(500)
  const second = sample()
  return Math.round((1 - (second.idle - first.idle) / Math.max(1, second.all - first.all)) * 100)
}

export async function readGraphicsCards() {
  const result = await runCommand('nvidia-smi.exe', ['--query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits'], { timeoutMs: 5_000 }).catch(() => undefined)
  if (result?.code !== 0)
    return []
  return result.stdout.trim().split(/\r?\n/).map((line) => {
    const [name, used, total, load, temperature] = line.split(',').map(value => value.trim())
    return { name, usedMb: Number(used), totalMb: Number(total), loadPercent: Number(load), temperatureC: Number(temperature) }
  })
}

async function readOverview() {
  const [drives, processorPercent, graphicsCards, disks] = await Promise.all([
    readDrives(),
    readProcessorPercent(),
    readGraphicsCards(),
    queryPowerShell('Get-PhysicalDisk | Select-Object FriendlyName, MediaType, HealthStatus').catch(() => []),
  ])
  return {
    drives,
    memory: { total: formatBytes(totalmem()), used: formatBytes(totalmem() - freemem()), free: formatBytes(freemem()) },
    processorPercent,
    graphicsCards: graphicsCards.map(({ usedMb, totalMb, ...card }) => ({ ...card, memory: `${usedMb} of ${totalMb} MB` })),
    disks,
    hoursSinceStart: Math.round(uptime() / 3600),
  }
}

async function readApps() {
  const rows = await queryPowerShell('Get-Process | Group-Object ProcessName | ForEach-Object { [pscustomobject]@{ name = $_.Name; count = $_.Count; bytes = ($_.Group | Measure-Object WorkingSet64 -Sum).Sum } } | Sort-Object bytes -Descending | Select-Object -First 20') as Array<{ name: string, count: number, bytes: number }>
  return { appsByMemory: rows.map(row => ({ app: row.name, processes: row.count, memory: formatBytes(row.bytes) })) }
}

/** The database that Vitals writes. This module only reads it. */
export function vitalsDatabasePath() {
  return join(process.env.LOCALAPPDATA ?? '', 'vitals', 'resource-monitor', 'data', 'daily_writes.sqlite')
}

/** Reads what Vitals recorded about disk writes: the apps of one day, and the totals of the seven days until it. */
export async function readWrites(path: string, now: Date) {
  await access(path).catch(() => {
    throw new Error('Vitals has no records on this computer. Open Vitals one time.')
  })
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(path, { readOnly: true })
  try {
    const today = format(now, 'yyyy-MM-dd')
    const apps = database.prepare('SELECT display_name AS app, bytes_written AS bytes FROM daily_writes WHERE local_date = ? ORDER BY bytes_written DESC LIMIT 20').all(today)
    const days = database.prepare('SELECT local_date AS day, SUM(bytes_written) AS bytes FROM daily_writes WHERE local_date > ? GROUP BY local_date ORDER BY local_date DESC').all(format(subDays(now, 7), 'yyyy-MM-dd'))
    return {
      source: 'Vitals records these numbers while it runs.',
      writtenTodayByApp: apps.map(row => ({ app: String(row.app), written: formatBytes(Number(row.bytes)) })),
      writtenByDay: days.map(row => ({ day: String(row.day), written: formatBytes(Number(row.bytes)) })),
    }
  }
  finally {
    database.close()
  }
}

/** Adds the sizes of all files below a path. It does not follow links, and it stops at the time limit. */
async function sizeOf(path: string, deadline: number, state: { complete: boolean }): Promise<number> {
  if (performance.now() > deadline) {
    state.complete = false
    return 0
  }
  const entries = await readdir(path, { withFileTypes: true }).catch(() => {
    state.complete = false
    return []
  })
  let total = 0
  const directories: string[] = []
  const files: string[] = []
  for (const entry of entries) {
    if (entry.isDirectory())
      directories.push(join(path, entry.name))
    else if (entry.isFile())
      files.push(join(path, entry.name))
  }
  for (const size of await Promise.all(files.map(file => stat(file).then(info => info.size, () => 0))))
    total += size
  for (const directory of directories)
    total += await sizeOf(directory, deadline, state)
  return total
}

/** Measures each entry of one folder, largest first. */
export async function readFolder(path: string | null, timeLimitMs = FOLDER_TIME_LIMIT_MS) {
  if (!path || !isAbsolute(path))
    throw new Error('Give the full path of a folder, for example C:\\Projects.')
  const entries = await readdir(path, { withFileTypes: true })
  const deadline = performance.now() + timeLimitMs
  const sizes = await Promise.all(entries.filter(entry => entry.isDirectory() || entry.isFile()).map(async (entry) => {
    const target = join(path, entry.name)
    const state = { complete: true }
    const bytes = entry.isFile()
      ? await stat(target).then(info => info.size, () => 0)
      : await sizeOf(target, deadline, state)
    return { name: entry.name, bytes, complete: state.complete }
  }))
  const sorted = sizes.sort((first, second) => second.bytes - first.bytes)
  return {
    folder: path,
    total: formatBytes(sizes.reduce((sum, entry) => sum + entry.bytes, 0)),
    complete: sizes.every(entry => entry.complete),
    note: 'A size with "at least" is not complete, because the time ended or Windows refused a folder.',
    entries: sorted.slice(0, FOLDER_ENTRIES_SHOWN).map(entry => ({ name: entry.name, size: `${entry.complete ? '' : 'at least '}${formatBytes(entry.bytes)}` })),
    entriesNotShown: Math.max(0, sorted.length - FOLDER_ENTRIES_SHOWN),
  }
}

export async function readVitals(input: { view: 'overview' | 'apps' | 'writes' | 'folder', path: string | null }): Promise<object> {
  switch (input.view) {
    case 'overview': return readOverview()
    case 'apps': return readApps()
    case 'writes': return readWrites(vitalsDatabasePath(), new Date())
    case 'folder': return readFolder(input.path)
  }
}
