import type { AgyAskInput, AgyMessage } from '@proj-airi/stage-shared/agy'

import type { AgyProcess, AgyProcessOptions } from './process'

import process from 'node:process'

import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AgyService } from '.'
import { askArguments, parseModels, parseReply } from './cli'
import { AgyHistory, newMessages } from './history'
import { argumentLength, composeInstructions, composePrompt, MAX_PROMPT_LENGTH, signatureOf } from './prompt'

/** `ask` acts as the CLI for one-off requests and for the messages of an open process. */
const mocks = vi.hoisted(() => ({ ask: vi.fn(), opened: [] as Array<{ closed: boolean }> }))

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))
vi.mock('./cli', async importOriginal => ({
  ...await importOriginal<typeof import('./cli')>(),
  ask: mocks.ask,
  locateAgy: async () => 'agy.exe',
}))

vi.mock('./process', async importOriginal => ({
  ...await importOriginal<typeof import('./process')>(),
  openAgyProcess: (path: string, options: AgyProcessOptions): AgyProcess => {
    const state = { closed: false, conversationId: options.conversationId }
    mocks.opened.push(state)
    return {
      get conversationId() { return state.conversationId },
      get ended() { return state.closed },
      ask: async (prompt, { signal, onText }) => {
        const reply = await mocks.ask(path, { ...options, conversationId: state.conversationId, prompt, signal, onText })
        state.conversationId = reply.conversationId
        return reply
      },
      close: () => state.closed = true,
    }
  },
}))

const user = (text: string) => ({ role: 'user' as const, text })
const assistant = (text: string) => ({ role: 'assistant' as const, text })

describe('agy command line', () => {
  it('keeps the flag order that the CLI requires, with the prompt last', () => {
    expect(askArguments({ prompt: 'hi "there" & calc', conversationId: 'c1', model: 'm1', settingsPath: 'p.json' })).toEqual([
      '--output-format',
      'json',
      '--disable-slash-commands',
      '--print-timeout',
      '0s',
      '--settings',
      'p.json',
      '--resume',
      'c1',
      '--model',
      'm1',
      '--print=hi "there" & calc',
    ])
  })

  it('leaves out the optional flags', () => {
    expect(askArguments({ prompt: 'hi' })).toEqual(['--output-format', 'json', '--disable-slash-commands', '--print-timeout', '0s', '--print=hi'])
  })

  it('reads both names of the reply field', () => {
    expect(parseReply('{"response":"a\\n","conversation_id":"c"}')).toMatchObject({ text: 'a', conversationId: 'c' })
    expect(parseReply('{"result":"b","model":"m"}')).toMatchObject({ text: 'b', model: 'm' })
  })

  it('uses output that is not JSON as the reply', () => {
    expect(parseReply('plain words\n').text).toBe('plain words')
  })

  it('throws the reason of a failed turn', () => {
    expect(() => parseReply('{"status":"ERROR","response":"","error":"quota reached"}')).toThrow('quota reached')
  })

  it('reads model ids and skips the progress line', () => {
    expect(parseModels('Fetching available models...\nmodel-a-low\tModel A (Low)\r\nmodel-b\tModel B\n')).toEqual([
      { id: 'model-a-low', name: 'Model A (Low)' },
      { id: 'model-b', name: 'Model B' },
    ])
  })
})

describe('agy prompt', () => {
  it('keeps the newest messages inside the Windows limit', () => {
    const messages = Array.from({ length: 200 }, (_, index) => user(`message ${index} "${'x'.repeat(400)}"`))
    const prompt = composePrompt({ instructions: composeInstructions('You are AIRI.', []), messages })
    expect(argumentLength(prompt)).toBeLessThanOrEqual(MAX_PROMPT_LENGTH)
    expect(prompt).toContain('message 199')
    expect(prompt).not.toContain('message 0 ')
    expect(prompt).toContain('earlier messages of this conversation are not shown')
  })

  it('writes the arguments of a tool in one line', () => {
    const parameters = { type: 'object', properties: { view: { enum: ['a', 'b'] }, path: { anyOf: [{ type: 'string' }, { type: 'null' }] } } }
    expect(signatureOf({ name: 'vitals', description: '', parameters })).toBe('vitals(view: "a"|"b", path: string|null)')
  })

  it('names the fields inside a list', () => {
    const chat = { type: 'object', properties: { title: { type: 'string' }, brief: { type: 'string' } } }
    expect(signatureOf({ name: 'start', description: '', parameters: { type: 'object', properties: { chats: { type: 'array', items: chat } } } })).toBe('start(chats: Array<{title: string, brief: string}>)')
  })

  it('cuts one message that is longer than the limit', () => {
    const prompt = composePrompt({ messages: [user(`${'"'.repeat(50_000)}the end`)] })
    expect(argumentLength(prompt)).toBeLessThanOrEqual(MAX_PROMPT_LENGTH)
    expect(prompt).toContain('the end')
  })
})

describe('agy conversations', () => {
  let directory: string
  let service: AgyService
  const request = (input: Partial<AgyAskInput>): AgyAskInput => ({ requestId: 'r', sessionId: 's1', system: 'You are AIRI.', tools: [], messages: [user('hello')], ...input })

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'airi-agy-'))
    service = new AgyService(directory)
    mocks.ask.mockReset()
    mocks.opened.length = 0
    mocks.ask.mockResolvedValue({ text: 'hi', conversationId: 'c1' })
  })
  afterEach(async () => {
    await service.dispose()
    await rm(directory, { recursive: true, force: true })
  })

  it('keeps the process open for the next message, and opens another one for a new model', async () => {
    await service.ask(request({}))
    const messages = [user('hello'), assistant('hi'), user('next')]
    await service.ask(request({ messages }))
    expect(mocks.opened).toHaveLength(1)
    await service.ask(request({ model: 'm2', messages: [...messages, assistant('hi'), user('more')] }))
    expect(mocks.opened.map(entry => entry.closed)).toEqual([true, false])
    expect(mocks.ask.mock.calls[2][1]).toMatchObject({ conversationId: 'c1', model: 'm2' })
  })

  it('hands over the words while they arrive', async () => {
    mocks.ask.mockImplementation(async (_path, { onText }: { onText: (text: string) => void }) => {
      onText('Hel')
      onText('lo.')
      return { text: 'Hello.', conversationId: 'c1' }
    })
    const words: string[] = []
    expect((await service.ask(request({}), text => words.push(text))).text).toBe('Hello.')
    expect(words).toEqual(['Hel', 'lo.'])
  })

  it('resumes with only the new message', async () => {
    await service.ask(request({}))
    await service.ask(request({ messages: [user('hello'), assistant('hi'), user('what now?')] }))
    const second = mocks.ask.mock.calls[1][1]
    expect(second.conversationId).toBe('c1')
    expect(second.prompt).toContain('what now?')
    expect(second.prompt).not.toContain('hello')
    expect(second.prompt).not.toContain('You are AIRI.')
  })

  it('resumes after a restart of the app', async () => {
    await service.ask(request({}))
    await new AgyService(directory).ask(request({ messages: [user('hello'), assistant('hi'), user('again')] }))
    expect(mocks.ask.mock.calls[1][1].conversationId).toBe('c1')
  })

  it('sends changed instructions to the resumed conversation', async () => {
    await service.ask(request({}))
    await service.ask(request({ system: 'You are AIRI. Memory: likes tea.', messages: [user('hello'), assistant('hi'), user('next')] }))
    const second = mocks.ask.mock.calls[1][1]
    expect(second.conversationId).toBe('c1')
    expect(second.prompt).toContain('likes tea')
  })

  it('starts again with the full history after an edit', async () => {
    await service.ask(request({}))
    await service.ask(request({ messages: [user('goodbye'), assistant('hi'), user('next')] }))
    const second = mocks.ask.mock.calls[1][1]
    expect(second.conversationId).toBeUndefined()
    expect(second.prompt).toContain('goodbye')
  })

  it('starts again only when the CLI lost the conversation', async () => {
    await service.ask(request({}))
    const messages = [user('hello'), assistant('hi'), user('next')]
    mocks.ask.mockRejectedValueOnce(new Error('conversation "c1" not found'))
    await expect(service.ask(request({ messages }))).resolves.toMatchObject({ text: 'hi' })
    expect(mocks.ask.mock.calls[2][1].prompt).toContain('hello')

    mocks.ask.mockRejectedValueOnce(new Error('quota reached'))
    await expect(service.ask(request({ messages: [...messages, assistant('hi'), user('more')] }))).rejects.toThrow('quota reached')
    expect(mocks.ask).toHaveBeenCalledTimes(4)
  })

  it('saves nothing for a one-off request', async () => {
    await service.ask(request({ sessionId: undefined }))
    await expect(stat(join(directory, 'assistant_history.json'))).rejects.toThrow()
  })

  it('removes a deleted session from the file', async () => {
    await service.ask(request({}))
    await service.ask(request({ sessionId: 's2' }))
    await service.forget(['s1'])
    const saved = JSON.parse(await readFile(join(directory, 'assistant_history.json'), 'utf8'))
    expect(saved.threads.map((thread: { id: string }) => thread.id)).toEqual(['s2'])
  })

  // ROOT CAUSE:
  //
  // The service kept one open process. A message of another chat ended that process, also while it worked, so the turn
  // of the first chat failed with "exited with code null".
  //
  // Each chat now has its own process.
  it('lets two chats work at the same time', async () => {
    const signals: AbortSignal[] = []
    const gate = Promise.withResolvers<void>()
    mocks.ask.mockImplementation(async (_path, { signal }: { signal: AbortSignal }) => {
      signals.push(signal)
      await gate.promise
      return { text: 'done', conversationId: 'c1' }
    })
    const turns = [service.ask(request({})), service.ask(request({ sessionId: 's2' }))]
    await vi.waitFor(() => expect(signals).toHaveLength(2))
    expect(mocks.opened.map(process => process.closed)).toEqual([false, false])
    gate.resolve()
    expect((await Promise.all(turns)).map(turn => turn.text)).toEqual(['done', 'done'])
  })

  it('keeps only the newest idle processes', async () => {
    for (const sessionId of ['s1', 's2', 's3'])
      await service.ask(request({ sessionId }))
    expect(mocks.opened.map(process => process.closed)).toEqual([true, false, false])
  })

  it('does not save the reply of a cancelled turn', async () => {
    mocks.ask.mockImplementation((_path, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
    const turn = service.ask(request({}))
    await vi.waitFor(() => expect(mocks.ask).toHaveBeenCalled())
    service.cancel('r')
    await expect(turn).rejects.toThrow()
    expect(await new AgyHistory(join(directory, 'assistant_history.json')).get('s1')).toBeUndefined()
  })

  // ROOT CAUSE:
  //
  // The app adds a `[Context]` block only to the newest user message. The next turn sent that message without the
  // block, so the comparison failed and every turn started a new CLI conversation.
  //
  // The comparison now ignores the block.
  it('continues the conversation after the context block of an older message is gone', () => {
    const known = [user('a\n[Context]\n- system: rules'), assistant('b')]
    expect(newMessages(known, [user('a'), assistant('b'), user('c\n[Context]\n- system: rules')])).toEqual([user('c\n[Context]\n- system: rules')])
  })

  it('ignores white space when it compares messages', () => {
    expect(newMessages([user('a'), assistant('b\n\nc')], [user('a '), assistant('b c'), user('d')])).toEqual([user('d')])
  })

  describe('tools', () => {
    const tools = [{ name: 'weather', description: 'Weather.', parameters: { type: 'object' } }]
    const post = (url: string, method: string, params: object = {}) => fetch(url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    const serverUrl = async (cwd: string) => JSON.parse(await readFile(join(cwd, '.agents', 'mcp_config.json'), 'utf8')).mcpServers.airi.serverUrl as string

    /** Acts as the CLI: lists the tools, calls one, and replies with its result. */
    function useCli(onUrl: (url: string) => void = () => {}) {
      mocks.ask.mockImplementation(async (_path, { cwd }: { cwd: string }) => {
        const url = await serverUrl(cwd)
        onUrl(url)
        const listed = await (await post(url, 'tools/list')).json()
        const called = await (await post(url, 'tools/call', { name: listed.result.tools[0].name, arguments: { city: 'Ipoh' } })).json()
        return { text: JSON.stringify(called.result.content), conversationId: 'c1' }
      })
    }

    it('pauses for a tool call and continues the same run with the result', async () => {
      let url = ''
      useCli(value => url = value)
      const first = await service.ask(request({ tools }))
      expect(first.calls).toMatchObject([{ name: 'weather', arguments: '{"city":"Ipoh"}' }])

      const result: AgyMessage = { role: 'tool', text: 'Rain', toolCallId: first.calls![0].id, images: ['data:image/jpeg;base64,QUJD'] }
      const second = await service.ask(request({ tools, messages: [user('hello'), assistant(''), result] }))
      expect(JSON.parse(second.text)).toEqual([{ type: 'text', text: 'Rain' }, { type: 'image', mimeType: 'image/jpeg', data: 'QUJD' }])
      expect(mocks.ask).toHaveBeenCalledTimes(1)
      // The address stops with the process, and the picture does not reach the disk.
      expect((await post(url, 'tools/list')).status).toBe(200)
      await service.dispose()
      expect((await post(url, 'tools/list')).status).toBe(404)
      expect(await readFile(join(directory, 'assistant_history.json'), 'utf8')).not.toContain('data:image')
    })

    it('stops a run that waits for a tool when the user sends another message', async () => {
      useCli()
      let signal: AbortSignal | undefined
      const run = mocks.ask.getMockImplementation()!
      mocks.ask.mockImplementationOnce((path, options) => {
        signal = options.signal
        return run(path, options)
      })
      await service.ask(request({ tools }))
      expect(signal?.aborted).toBe(false)
      await service.ask(request({ tools, messages: [user('hello'), user('never mind')] }))
      expect(signal?.aborted).toBe(true)
    })

    it('allows only the tools of the app', async () => {
      await service.ask(request({ tools }))
      const { cwd, settingsPath } = mocks.ask.mock.calls[0][1]
      const { permissions } = JSON.parse(await readFile(settingsPath, 'utf8'))
      expect(permissions.allow).toEqual(['mcp(airi/*)'])
      expect(permissions.deny).toContain('command(*)')
      await service.dispose()
      await expect(serverUrl(cwd)).rejects.toThrow()

      await service.ask(request({ sessionId: 's2' }))
      expect(JSON.parse(await readFile(mocks.ask.mock.calls[1][1].settingsPath, 'utf8')).permissions.deny).toContain('mcp(*)')
    })
  })
})

describe('agy process', () => {
  /** A stand-in for the CLI that answers each line, and fails for the word "fail". */
  const script = `
    const out = value => process.stdout.write(JSON.stringify(value) + '\\n')
    out({ event: 'init' })
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const text = JSON.parse(line).message.content
      if (text === 'wait')
        return
      if (text === 'fail') {
        out({ event: 'result', result: { status: 'ERROR', error: 'quota reached' } })
        return process.exit(1)
      }
      out({ event: 'step_update', step_update: { step_type: 'user_input' } })
      out({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'Où ', usage: { input_tokens: 10, output_tokens: 2, cache_read_tokens: 5 } } })
      out({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: text } })
      out({ event: 'result', result: { status: 'SUCCESS', response: 'Où ' + text, conversation_id: 'c9', usage: { input_tokens: 999, output_tokens: 999 } } })
    })`
  let directory: string
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'airi-agy-'))
    await writeFile(join(directory, 'cli.cjs'), script)
  })
  afterEach(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }))

  async function open() {
    const { openAgyProcess } = await vi.importActual<typeof import('./process')>('./process')
    // Node ignores the arguments of the CLI after the script.
    return openAgyProcess(process.execPath, { cwd: directory, settingsPath: 'p.json' }, [join(directory, 'cli.cjs')])
  }
  const options = (onText = (_: string) => {}) => ({ signal: new AbortController().signal, onText })

  it('answers several messages and streams each one', async () => {
    const cli = await open()
    const words: string[] = []
    expect(await cli.ask('un', options(text => words.push(text)))).toMatchObject({ text: 'Où un', conversationId: 'c9' })
    expect(await cli.ask('deux', options())).toMatchObject({ text: 'Où deux' })
    // The result of the CLI has the total of all messages. Each reply has only its own tokens.
    expect((await cli.ask('trois', options())).usage).toEqual({ inputTokens: 15, cachedInputTokens: 5, outputTokens: 2 })
    expect(words).toEqual(['Où ', 'un'])
    await expect(cli.ask('fail', options())).rejects.toThrow('quota reached')
    expect(cli.ended).toBe(true)
  })

  it('ends when the user stops the answer', async () => {
    const cli = await open()
    const controller = new AbortController()
    const reply = cli.ask('wait', { signal: controller.signal, onText: () => {} })
    controller.abort(new Error('stopped'))
    await expect(reply).rejects.toThrow('stopped')
    await expect(cli.ask('un', options())).rejects.toThrow('closed')
  })
})
