import type { AgyAskInput } from '@proj-airi/stage-shared/agy'

import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AgyService } from '.'
import { askArguments, parseModels, parseReply } from './cli'
import { AgyHistory, newMessages } from './history'
import { argumentLength, composeInstructions, composePrompt, MAX_PROMPT_LENGTH } from './prompt'

const mocks = vi.hoisted(() => ({ ask: vi.fn() }))

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))
vi.mock('./cli', async importOriginal => ({
  ...await importOriginal<typeof import('./cli')>(),
  ask: mocks.ask,
  locateAgy: async () => 'agy.exe',
}))

const user = (text: string) => ({ role: 'user' as const, text })
const assistant = (text: string) => ({ role: 'assistant' as const, text })

describe('agy command line', () => {
  it('keeps the flag order that the CLI requires, with the prompt last', () => {
    expect(askArguments({ prompt: 'hi "there" & calc', conversationId: 'c1', model: 'm1' })).toEqual([
      '--output-format',
      'json',
      '--disable-slash-commands',
      '--print-timeout',
      '120s',
      '--resume',
      'c1',
      '--model',
      'm1',
      '--print=hi "there" & calc',
    ])
  })

  it('leaves out the optional flags', () => {
    expect(askArguments({ prompt: 'hi' })).toEqual(['--output-format', 'json', '--disable-slash-commands', '--print-timeout', '120s', '--print=hi'])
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

  it('cuts one message that is longer than the limit', () => {
    const prompt = composePrompt({ messages: [user(`${'"'.repeat(50_000)}the end`)] })
    expect(argumentLength(prompt)).toBeLessThanOrEqual(MAX_PROMPT_LENGTH)
    expect(prompt).toContain('the end')
  })

  it('lists the memory tools before large tools use the room', () => {
    const large = { name: 'large', description: 'y'.repeat(8_950), parameters: {} }
    const memory = { name: 'builtIn_writeMemory', description: 'Save facts.', parameters: { type: 'object' } }
    const instructions = composeInstructions('You are AIRI.', [large, memory])
    expect(instructions).toContain('builtIn_writeMemory')
    expect(instructions).not.toContain('- large:')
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
    mocks.ask.mockResolvedValue({ text: 'hi', conversationId: 'c1' })
  })
  afterEach(() => rm(directory, { recursive: true, force: true }))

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
})
