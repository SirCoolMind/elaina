import process from 'node:process'

import { Buffer } from 'node:buffer'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PocketTtsService } from '.'

vi.mock('electron', () => ({ app: { once: () => {} } }))

/** Acts as the program: it prints its address and answers with a WAV header and the text as its samples. */
const PROGRAM = `
const { createServer } = require('node:http')
const { appendFileSync } = require('node:fs')
const voice = process.argv[process.argv.indexOf('--default-voice') + 1]
appendFileSync(__dirname + '/starts.txt', voice + '\\n')
if (voice.includes('broken')) { console.error('bad model'); process.exit(3) }
const server = createServer(async (request, response) => {
  let body = ''
  for await (const chunk of request) body += chunk
  const text = new URLSearchParams(body).get('text')
  response.write(Buffer.alloc(30))
  await new Promise(resolve => setTimeout(resolve, 20))
  response.write(Buffer.concat([Buffer.alloc(14), Buffer.from(text)]))
  if (text !== 'forever') response.end()
})
server.listen(0, '127.0.0.1', () => console.error('INFO: Server running on http://127.0.0.1:' + server.address().port + ' (Press CTRL+C to quit)'))
`

let directory: string
let service: PocketTtsService

async function speak(text: string, voice = 'azelma', requestId = 'r1') {
  const chunks: Uint8Array[] = []
  await service.speak({ requestId, text, voice }, audio => chunks.push(audio))
  return Buffer.concat(chunks).toString()
}

async function startedVoices() {
  const lines = (await readFile(join(directory, 'starts.txt'), 'utf8')).trim().split('\n')
  return lines.map(line => line.match(/(\w+)\.safetensors$/)?.[1])
}

describe('pocket tts service', () => {
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'pocket-tts-'))
    await mkdir(join(directory, 'voices'))
    for (const voice of ['eve', 'azelma', 'broken'])
      await writeFile(join(directory, 'voices', `${voice}.safetensors`), '')
    await writeFile(join(directory, 'program.cjs'), PROGRAM)
    service = new PocketTtsService({ directory, command: [process.execPath, join(directory, 'program.cjs')] })
  })

  afterEach(async () => {
    service.dispose()
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('lists the voice files, and nothing when the folder does not exist', async () => {
    expect(await service.listVoices()).toEqual(['azelma', 'broken', 'eve'])
    expect(await new PocketTtsService({ directory: join(directory, 'missing') }).listVoices()).toEqual([])
  })

  it('removes the WAV header, also when it arrives in parts', async () => {
    expect(await speak('Hello there')).toBe('Hello there')
  })

  it('keeps one program open for a voice and starts it again for another voice', async () => {
    await Promise.all([speak('one', 'azelma', 'a'), speak('two', 'azelma', 'b')])
    await speak('three')
    expect(await startedVoices()).toEqual(['azelma'])

    await speak('four', 'eve')
    expect(await startedVoices()).toEqual(['azelma', 'eve'])
  })

  it('ends a request that the caller cancels', async () => {
    const speaking = service.speak({ requestId: 'long', text: 'forever', voice: 'azelma' }, () => service.cancel('long'))
    await expect(speaking).rejects.toThrow()
    expect(await speak('next')).toBe('next')
  })

  it('refuses a voice that is not in the folder', async () => {
    await expect(speak('Hi', '../program')).rejects.toThrow('has no voice')
  })

  it('reports why the program ended, and starts it again for the next sentence', async () => {
    await expect(speak('Hi', 'broken')).rejects.toThrow(/code 3.*bad model/)
    expect(await speak('Hi')).toBe('Hi')
  })
})
