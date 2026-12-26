import type { ChildProcess } from 'node:child_process'

import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { PocketTtsChunk, PocketTtsSpeakInput } from '@proj-airi/stage-shared/pocket-tts'

import process from 'node:process'

import { spawn } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { useLogg } from '@guiiai/logg'
import { defineInvokeHandler, defineStreamInvokeHandler, toStreamHandler } from '@moeru/eventa'
import { errorMessageFrom } from '@moeru/std'
import { pocketTtsCancel, pocketTtsListVoices, pocketTtsPrepare, pocketTtsSpeak } from '@proj-airi/stage-shared/pocket-tts'
import { app } from 'electron'

/** The server writes a WAV file as it speaks. Its header has this fixed size. */
const WAV_HEADER_BYTES = 44
const START_LIMIT_MS = 30_000
/** The program holds about 830 MB of memory, so it ends after this time without speech. */
const IDLE_LIMIT_MS = 15 * 60_000
const VOICE_EXTENSION = '.safetensors'

interface Server {
  voice: string
  process: ChildProcess
  /** Resolves to the address after the model is in memory. */
  url: Promise<string>
}

export interface PocketTtsOptions {
  /** Has the program, `config.yaml`, and the `voices` folder. */
  directory: string
  /** The program and the arguments before its own. A test runs a script in place of the program. */
  command?: [path: string, ...leadingArguments: string[]]
}

/**
 * Speaks with the Pocket TTS program of Kyutai, on the processor and without a network connection.
 *
 * The first sentence starts the program. It stays open, because the model needs more than one second to load.
 * The program loads one voice from a local file, so another voice starts it again.
 */
export class PocketTtsService {
  private readonly log = useLogg('pocket-tts').useGlobalConfig()
  private readonly running = new Map<string, AbortController>()
  private server: Server | undefined
  private idle: NodeJS.Timeout | undefined

  constructor(private readonly options: PocketTtsOptions) {}

  async listVoices(): Promise<string[]> {
    const files = await readdir(join(this.options.directory, 'voices')).catch(() => [])
    return files.filter(file => file.endsWith(VOICE_EXTENSION)).map(file => file.slice(0, -VOICE_EXTENSION.length)).sort()
  }

  async prepare(voice: string): Promise<void> {
    await this.open(voice)
  }

  cancel(requestId: string): void {
    this.running.get(requestId)?.abort()
  }

  /** Sends the samples to `onAudio` while the program makes them. */
  async speak(input: PocketTtsSpeakInput, onAudio: (audio: Uint8Array) => void): Promise<void> {
    const controller = new AbortController()
    this.running.set(input.requestId, controller)
    try {
      const url = await this.open(input.voice)
      const response = await fetch(new URL('/tts', url), { method: 'POST', body: new URLSearchParams({ text: input.text }), signal: controller.signal })
      if (!response.ok || !response.body)
        throw new Error(`Pocket TTS answered with status ${response.status}.`)
      let header = WAV_HEADER_BYTES
      for await (const bytes of response.body) {
        const audio = bytes.subarray(header)
        header -= bytes.length - audio.length
        if (audio.length > 0)
          onAudio(audio)
      }
    }
    finally {
      this.running.delete(input.requestId)
      this.waitForIdle()
    }
  }

  dispose(): void {
    clearTimeout(this.idle)
    this.server?.process.kill()
    this.server = undefined
  }

  private waitForIdle(): void {
    clearTimeout(this.idle)
    this.idle = setTimeout(() => this.running.size === 0 ? this.dispose() : this.waitForIdle(), IDLE_LIMIT_MS)
    this.idle.unref()
  }

  private async open(voice: string): Promise<string> {
    if (this.server?.voice === voice)
      return this.server.url
    // The voice becomes a path, so only a name from the folder is valid.
    if (!(await this.listVoices()).includes(voice))
      throw new Error(`Pocket TTS has no voice "${voice}" in ${this.options.directory}.`)
    // Another request can open the same voice while this one reads the folder.
    if (this.server?.voice === voice)
      return this.server.url
    this.dispose()
    const server = this.start(voice)
    this.server = server
    this.waitForIdle()
    return server.url
  }

  private start(voice: string): Server {
    const { directory, command = [join(directory, 'pocket-tts.exe')] } = this.options
    const [path, ...leadingArguments] = command
    const startedAt = performance.now()
    const child = spawn(path, [
      ...leadingArguments,
      'serve',
      '--host',
      '127.0.0.1',
      // The system selects a free port. The program prints it.
      '--port',
      '0',
      '--config',
      join(directory, 'config.yaml'),
      '--default-voice',
      join(directory, 'voices', `${voice}${VOICE_EXTENSION}`),
    ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: process.env })

    const url = new Promise<string>((resolve, reject) => {
      let output = ''
      const timer = setTimeout(() => {
        child.kill()
        reject(new Error('Pocket TTS did not start in time.'))
      }, START_LIMIT_MS)
      const read = (data: string) => {
        // The program writes lines for each sentence. Only the start is of interest.
        output = (output + data).slice(-4000)
        const address = output.match(/Server running on (http:\/\/127\.0\.0\.1:\d+)/)?.[1]
        if (!address)
          return
        clearTimeout(timer)
        resolve(address)
      }
      child.stdout.setEncoding('utf8').on('data', read)
      child.stderr.setEncoding('utf8').on('data', read)
      child.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.once('exit', (code) => {
        clearTimeout(timer)
        // The next sentence starts the program again.
        if (this.server?.process === child)
          this.server = undefined
        reject(new Error(`Pocket TTS ended with code ${code}. ${output.trim().slice(-300)}`))
      })
    })
    url.then(
      () => this.log.withFields({ voice, milliseconds: Math.round(performance.now() - startedAt) }).log('Pocket TTS is ready.'),
      (error) => {
        if (this.server?.process === child)
          this.server = undefined
        this.log.withError(error).warn('Pocket TTS did not start.')
      },
    )
    return { voice, process: child, url }
  }
}

/** Registers the voice service on the main IPC context. */
export function setupPocketTts(context: ReturnType<typeof createContext>['context']) {
  const service = new PocketTtsService({ directory: join(homedir(), '.elaina', 'pocket-tts') })
  defineInvokeHandler(context, pocketTtsListVoices, () => service.listVoices())
  defineInvokeHandler(context, pocketTtsPrepare, ({ voice }) => service.prepare(voice))
  defineInvokeHandler(context, pocketTtsCancel, ({ requestId }) => service.cancel(requestId))
  defineStreamInvokeHandler(context, pocketTtsSpeak, toStreamHandler<PocketTtsSpeakInput, PocketTtsChunk>(async ({ payload, emit }) => {
    try {
      await service.speak(payload, audio => emit({ audio }))
    }
    catch (error) {
      emit({ error: errorMessageFrom(error) ?? 'Pocket TTS failed.' })
    }
  }))
  app.once('before-quit', () => service.dispose())
}
