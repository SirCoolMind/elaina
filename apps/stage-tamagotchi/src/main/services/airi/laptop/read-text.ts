import type { Buffer } from 'node:buffer'

import type { NativeImage } from 'electron'

import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { env } from 'node:process'

import { runCommand } from '../../../libs/run-command'

const READ_TIMEOUT_MS = 40_000
/** A longer result reaches some chat providers as a file and not as text. */
const MAX_LENGTH = 7_000
/**
 * Small text on a screen reads better when it is larger. The layout 6 reads complete lines, and 3 looks for columns first.
 * The second reading makes other mistakes, so it shows the doubtful numbers.
 */
const MAIN_READING = { scale: 1.5, layout: '6' }
const CHECK_READING = { scale: 2, layout: '3' }

const AREAS = { top: [0, 0.4], middle: [0.3, 0.7], bottom: [0.6, 1] } as const
export type ScreenArea = keyof typeof AREAS

/** Finds Tesseract and its languages. SnipOCR keeps added languages in its own folder, and that folder comes first. */
function findTesseract(): { program: string, languages: string } | undefined {
  const program = [
    env.ProgramFiles && join(env.ProgramFiles, 'Tesseract-OCR', 'tesseract.exe'),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'Tesseract-OCR', 'tesseract.exe'),
  ].find(path => path && existsSync(path))
  if (!program)
    return undefined
  const shared = env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'SnipOCR', 'tessdata')
  return { program, languages: shared && existsSync(join(shared, 'eng.traineddata')) ? shared : join(dirname(program), 'tessdata') }
}

/** Builds lines from the table that Tesseract writes with one word in each row. An empty line separates two blocks. */
export function linesFromTable(table: string): string {
  const lines: string[] = []
  let lastLine = ''
  let lastBlock = ''
  for (const row of table.split(/\r?\n/).slice(1)) {
    const [,, block, paragraph, line,,,,,, confidence, ...rest] = row.split('\t')
    const word = rest.join('\t').trim()
    if (!word || Number(confidence) < 0)
      continue
    const key = `${block}.${paragraph}.${line}`
    if (key === lastLine) {
      lines[lines.length - 1] += ` ${word}`
      continue
    }
    if (lastBlock && lastBlock !== block)
      lines.push('')
    lines.push(word)
    lastLine = key
    lastBlock = block
  }
  return lines.join('\n')
}

/** Writes "(?)" after each number of three or more digits that the second reading does not have. */
export function markDoubtfulNumbers(text: string, check: string): string {
  const confirmed = new Set(check.match(/\d+/g))
  return text.replaceAll(/\d+/g, number => number.length < 3 || confirmed.has(number) ? number : `${number}(?)`)
}

const HIDDEN = '[hidden]'
const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, HIDDEN],
  // A value after its name, for example "Password: x" or "api_key=x". A count such as "total_tokens=5" stays.
  [/\b((?:password|passwd|passcode|pwd|kata laluan|(?:client[ _-]?)?secret|api[ _-]?key|(?:access|auth|refresh)[ _-]?token)["']?\s*[:=]\s*)\S+/gi, `$1${HIDDEN}`],
  [/\b(bearer\s+)\S{8,}/gi, `$1${HIDDEN}`],
  // Keys of well-known services.
  [/\b(?:sk|pk|rk)[-_][\w-]{12,}|\bgh[a-z]_\w{16,}|\bgithub_pat_\w{16,}|\bxox[a-z]-[\w-]{10,}|\bAKIA[A-Z\d]{12,}|\bAIza[\w-]{20,}|\beyJ[\w-]{10,}\.[\w.-]+/g, HIDDEN],
  // A long run of mixed letters and digits is probably a key. A path or an ID with separators stays.
  [/\b(?=\w*\d)(?=\w*[a-z])\w{32,}={0,2}/gi, HIDDEN],
]

/** Hides text that looks like a key or a password. A secret in another form stays visible. */
export function hideSecrets(text: string): string {
  return SECRETS.reduce((result, [pattern, replacement]) => result.replaceAll(pattern, replacement), text)
}

/** Cuts a long text. The end of a lower area counts more, because the last lines of a log are there. */
export function limitText(text: string, area: ScreenArea | null, length = MAX_LENGTH): string {
  if (text.length <= length)
    return text
  const note = '[The text is too long, so a part is missing. Read one area for the rest.]'
  return area === 'bottom' ? `${note}\n${text.slice(-length)}` : `${text.slice(0, length)}\n${note}`
}

function cropArea(image: NativeImage, area: ScreenArea | null): NativeImage {
  if (!area)
    return image
  const { width, height } = image.getSize()
  const [from, to] = AREAS[area]
  return image.crop({ x: 0, y: Math.floor(height * from), width, height: Math.floor(height * (to - from)) })
}

/**
 * Copies the text of a picture with Tesseract.
 *
 * It runs on this computer without the graphics card, and it gets the picture through a pipe, so no file exists.
 * Tesseract reads the picture in two sizes. A number that differs between them gets the mark "(?)".
 *
 * @param image The picture in full size.
 * @param area The part to read, or null for everything.
 * @param language A Tesseract language code, for example `kor`. English also reads other Latin text, for example Malay.
 */
export async function readText(image: NativeImage, area: ScreenArea | null, language: string | null): Promise<string> {
  const tesseract = findTesseract()
  if (!tesseract)
    throw new Error('The text reader Tesseract is not installed. Use the mode look, or ask the user to install it with: winget install UB-Mannheim.TesseractOCR')
  const extra = language?.trim().toLowerCase()
  if (extra && (!/^[a-z_]+$/.test(extra) || !existsSync(join(tesseract.languages, `${extra}.traineddata`))))
    throw new Error(`The text reader does not have the language ${extra}. The user can add it with SnipOCR.`)
  const languages = extra && extra !== 'eng' ? `${extra}+eng` : 'eng'

  const picture = cropArea(image, area)
  const read = async ({ scale, layout }: typeof MAIN_READING) => {
    const input: Buffer = picture.resize({ width: Math.round(picture.getSize().width * scale), quality: 'best' }).toPNG()
    const { code, stdout } = await runCommand(tesseract.program, ['stdin', 'stdout', '--tessdata-dir', tesseract.languages, '-l', languages, '--psm', layout, '-c', 'tessedit_create_tsv=1'], {
      // Two readings run at once, and the computer stays usable for the user.
      env: { ...env, OMP_THREAD_LIMIT: '2' },
      input,
      timeoutMs: READ_TIMEOUT_MS,
    })
    if (code !== 0)
      throw new Error('The text reader failed.')
    return linesFromTable(stdout)
  }
  const [main, check] = await Promise.all([read(MAIN_READING), read(CHECK_READING)])
  // Secrets go first. The mark of a number can split a key, and the key then stays visible.
  return limitText(markDoubtfulNumbers(hideSecrets(main), check), area)
}
