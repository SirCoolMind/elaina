import type { GenerationProvider } from '@proj-airi/provider-inference'
import type { ExecutableTool } from '@xsai/text'

import type { LlmStreamOptions } from './ai/chat-llm/llm'

import en from '@proj-airi/i18n/locales/en'

import { seedCachedCharacters, seedProfileSetting } from '@proj-airi/stage-shared/storage'
import { chat as createChatModel } from '@xsai/text-chat'
import { createPinia, disposePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-vue'
import { createI18n } from 'vue-i18n'

import SubChatsPanel from '../components/scenarios/chat/components/sub-chats-panel.vue'

import { extractMessageText } from '../libs/chat-sync'
import { MANAGE_SUB_CHATS_TOOL_NAME, START_SUB_CHATS_TOOL_NAME } from '../tools/sub-chats'
import { isSubChat } from '../types/chat-session'
import { useLLM } from './ai/chat-llm/llm'
import { useChatStore } from './chat'
import { useChatSessionStore } from './chat/session-store'
import { MAX_RUNNING_SUB_CHATS, SUB_CHAT_MAX_STEPS, SUB_CHATS_NOTICE_SOURCE } from './chat/sub-chats'
import { useModsServerChannelStore } from './mods/api/channel-server'
import { useConsciousnessStore } from './modules/consciousness'

const pinias: ReturnType<typeof createPinia>[] = []

const provider: GenerationProvider = {
  generation: model => ({ protocol: 'chat-completions', model: createChatModel({ model, baseURL: 'https://example.com/' }), config: { model, baseURL: 'https://example.com/' } }),
}

interface Turn {
  sessionId: string
  /** The text of the message that the turn answers, with the whole conversation around it. */
  context: string
  tool: (name: string) => ExecutableTool | undefined
  options: LlmStreamOptions | undefined
}

/** Mounts the chat with real stores and the panel. `reply` plays the model: it can call tools, and its text is the reply. */
async function setupChat(reply: (turn: Turn) => Promise<string> | string) {
  const modules = {
    consciousness: { provider: 'openai-compatible', model: 'test-model' },
    vision: { provider: '', model: '' },
    speech: { provider: '', model: '', voice_id: '' },
  }
  seedCachedCharacters([['default', { name: 'Character', version: '1.0', extensions: { airi: { agents: {}, modules } } }]])
  seedProfileSetting('card.legacy-module-defaults', modules)
  const pinia = createPinia()
  pinias.push(pinia)
  const screen = await render(SubChatsPanel, { global: { plugins: [pinia, createI18n({ legacy: false, locale: 'en', messages: { en } })] } })
  const chat = useChatStore(pinia)
  const sessions = useChatSessionStore(pinia)
  await sessions.initialize()
  const characterId = sessions.sessionMetas[sessions.activeSessionId]?.characterId ?? 'default'
  const main = await sessions.createSession(characterId, { title: 'Main chat' })
  await sessions.setActiveSession(main)
  vi.spyOn(useConsciousnessStore(pinia), 'getChatProviderInstance').mockResolvedValue(provider)
  const turns: Turn[] = []
  vi.spyOn(useLLM(pinia), 'stream').mockImplementation(async (_model, _provider, context, options?: LlmStreamOptions) => {
    const tools = typeof options?.tools === 'function' ? await options.tools() : options?.tools ?? []
    const turn: Turn = {
      sessionId: options?.requestCorrelation?.conversationId ?? '',
      context: JSON.stringify(context),
      tool: name => tools?.find((tool): tool is ExecutableTool => tool.name === name && 'execute' in tool),
      options,
    }
    turns.push(turn)
    const text = await Promise.race([
      Promise.resolve(reply(turn)),
      new Promise<never>((_, reject) => options?.abortSignal?.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')))),
    ])
    await options?.onStreamEvent?.({ type: 'text-delta', text })
    await options?.onStreamEvent?.({ type: 'finish' })
  })
  const subChats = () => Object.values(sessions.sessionMetas).filter(isSubChat).sort((a, b) => a.createdAt - b.createdAt)
  const notices = () => sessions.getSessionMessages(main).filter(message => message.role === 'user' && message.notice?.source === SUB_CHATS_NOTICE_SOURCE).map(extractMessageText)
  return { chat, sessions, main, turns, subChats, notices, screen }
}

const start = (turn: Turn, ...titles: string[]) => turn.tool(START_SUB_CHATS_TOOL_NAME)!.execute({ chats: titles.map(title => ({ title, brief: `Brief of ${title}` })) }, { callId: 'start' })
const guarded = (turn: Turn, run: () => Promise<string>) => turn.options!.guardTool!({ type: 'function', name: 'probe', inputSchema: {}, execute: run } as unknown as ExecutableTool)

afterEach(() => {
  vi.restoreAllMocks()
  for (const pinia of pinias.splice(0)) {
    useModsServerChannelStore(pinia).dispose()
    useChatStore(pinia).dispose()
    disposePinia(pinia)
  }
  localStorage.clear()
})

describe('sub-chats', () => {
  it('runs three at once, queues the rest, and gives one combined notice', async () => {
    const gates = new Map<string, () => void>()
    const { chat, main, turns, subChats, notices } = await setupChat(async (turn) => {
      if (turn.sessionId === main_()) {
        if (turns_().length === 1)
          await start(turn, 'One', 'Two', 'Three', 'Four')
        return 'Main reply'
      }
      await new Promise<void>(resolve => gates.set(turn.sessionId, resolve))
      return `Report ${turn.sessionId}`
    })
    function main_() {
      return main
    }
    function turns_() {
      return turns
    }
    await chat.send({ sessionId: main, text: 'Search in four chats' })

    await expect.poll(() => gates.size).toBe(MAX_RUNNING_SUB_CHATS)
    expect(subChats().map(meta => meta.task.status)).toEqual(['running', 'running', 'running', 'queued'])
    const [first, , , fourth] = subChats()
    gates.get(first.sessionId)!()
    await expect.poll(() => gates.has(fourth.sessionId)).toBe(true)
    expect(notices()).toEqual([])
    for (const open of gates.values())
      open()

    await expect.poll(() => notices().length).toBe(1)
    for (const meta of subChats())
      expect(notices()[0]).toContain(`Report ${meta.sessionId}`)
    // The brief is all that a sub-chat knows of the main chat, and it starts no sub-chats.
    const turn = turns.find(turn => turn.sessionId === first.sessionId)!
    expect(turn.context).toContain('Brief of One')
    expect(turn.context).not.toContain('Search in four chats')
    expect(turn.tool(START_SUB_CHATS_TOOL_NAME)).toBeUndefined()
    // The notice carries text of web pages, so its turn starts nothing.
    await expect.poll(() => turns.filter(turn => turn.sessionId === main).length).toBe(2)
    const noticeTurn = turns.findLast(turn => turn.sessionId === main)!
    expect(noticeTurn.tool(START_SUB_CHATS_TOOL_NAME)).toBeUndefined()
    expect(await noticeTurn.tool(MANAGE_SUB_CHATS_TOOL_NAME)!.execute({ action: 'stop', chat: 'One', text: null }, { callId: 'x' })).toContain('Only a message of the user')
  })

  it('explains a wrong call instead of starting an empty sub-chat', async () => {
    let result: unknown
    const { chat, main, subChats } = await setupChat(async (turn) => {
      result = await turn.tool(START_SUB_CHATS_TOOL_NAME)!.execute({ chats: [{ title: 'One', prompt: 'Search' }] }, { callId: 'start' })
      return 'Main reply'
    })
    await chat.send({ sessionId: main, text: 'Go' })

    expect(result).toContain('"brief"')
    expect(subChats()).toEqual([])
  })

  it('tries a failed sub-chat one more time, and then tells what is missing', async () => {
    const { chat, main, subChats, notices, turns } = await setupChat(async (turn) => {
      if (subChats_().length === 0)
        await start(turn, 'Broken')
      if (turn.context.includes('Brief of Broken'))
        throw new Error('The website is down')
      return 'Main reply'
    })
    function subChats_() {
      return subChats()
    }
    await chat.send({ sessionId: main, text: 'Go' })

    await expect.poll(() => notices().length).toBe(1)
    expect(subChats()[0].task.status).toBe('failed')
    expect(turns.filter(turn => turn.sessionId === subChats()[0].sessionId)).toHaveLength(2)
    expect(notices()[0]).toContain('Broken (not finished)')
    expect(notices()[0]).toContain('The website is down')
  })

  it('stops one sub-chat without a notice about it', async () => {
    const { chat, main, subChats, notices, turns } = await setupChat(async (turn) => {
      if (turn.context.includes('Brief of'))
        return new Promise<string>(() => {})
      await start(turn, 'Endless')
      return 'Started'
    })
    await chat.send({ sessionId: main, text: 'Go' })
    await expect.poll(() => turns.length).toBe(2)
    await chat.stopSubChat(subChats()[0].sessionId)

    await expect.poll(() => chat.subChatActivity[subChats()[0].sessionId]).toBeUndefined()
    expect(subChats()[0].task.status).toBe('interrupted')
    expect(notices()).toEqual([])
  })

  it('tells a working sub-chat about a message of the user, and reports its answer too', async () => {
    const working = Promise.withResolvers<void>()
    let toolResult: unknown
    const { chat, main, subChats, notices, turns } = await setupChat(async (turn) => {
      if (turn.context.includes('Also check Mojeek'))
        return 'Mojeek report'
      if (turn.context.includes('Brief of')) {
        await working.promise
        toolResult = await guarded(turn, async () => 'Tool text').execute({}, { callId: 'probe' })
        return 'First report'
      }
      if (turn.tool(START_SUB_CHATS_TOOL_NAME))
        await start(turn, 'Search')
      return 'Main reply'
    })
    await chat.send({ sessionId: main, text: 'Go' })
    await expect.poll(() => turns.length).toBe(2)
    // The message is stored when its turn starts, after the running one.
    void chat.submit({ sessionId: subChats()[0].sessionId, messageId: 'steer', text: 'Also check Mojeek' })
    working.resolve()

    await expect.poll(() => notices().length).toBe(1)
    expect(toolResult).toContain('Tool text')
    expect(toolResult).toContain('Also check Mojeek')
    expect(notices()[0]).toContain('First report')
    expect(notices()[0]).toContain('Mojeek report')
  })

  it('ends the tools of a sub-chat at the step limit', async () => {
    const results: unknown[] = []
    const { chat, main, notices } = await setupChat(async (turn) => {
      if (turn.context.includes('Brief of') && turn.options?.guardTool) {
        const tool = guarded(turn, async () => 'ok')
        for (let index = 0; index <= SUB_CHAT_MAX_STEPS; index++)
          results.push(await tool.execute({}, { callId: `${index}` }))
        return 'Partial report'
      }
      if (turn.tool(START_SUB_CHATS_TOOL_NAME))
        await start(turn, 'Long')
      return 'Main reply'
    })
    await chat.send({ sessionId: main, text: 'Go' })

    await expect.poll(() => notices().length).toBe(1)
    expect(results.at(-2)).toBe('ok')
    expect(results.at(-1)).toContain('limit of 30 steps')
    expect(notices()[0]).toContain('It stopped at the limit of 30 steps.')
    expect(notices()[0]).toContain('Partial report')
  })

  it('shows the question of a sub-chat in the main chat and passes the answer on', async () => {
    let choice: number | undefined
    const { chat, main, screen, notices } = await setupChat(async (turn) => {
      if (turn.context.includes('Brief of') && turn.options?.guardTool) {
        choice = await chat_().askInSubChat(turn.sessionId, { id: 'q', message: 'Let Elaina open example.com?', detail: 'https://example.com', buttons: ['Allow', 'Do not allow'], cancel: 1 })
        return 'Report'
      }
      if (turn.tool(START_SUB_CHATS_TOOL_NAME))
        await start(turn, 'Research')
      return 'Main reply'
    })
    function chat_() {
      return chat
    }
    await chat.send({ sessionId: main, text: 'Go' })

    await expect.element(screen.getByText('Let Elaina open example.com?')).toBeVisible()
    await expect.element(screen.getByText('1 sub-chat, 1 running, 1 needs you')).toBeVisible()
    await screen.getByRole('button', { name: 'Allow', exact: true }).click()
    await expect.poll(() => notices().length).toBe(1)
    expect(choice).toBe(0)
  })

  it('does not continue after a restart, and asks the user first', async () => {
    const { chat, sessions, main, subChats, notices, turns } = await setupChat(() => 'Reply')
    const characterId = sessions.sessionMetas[main].characterId
    await sessions.createSession(characterId, { setActive: false, hidden: true, title: 'Left over', parentSessionId: main, task: { status: 'running', startedAt: Date.now(), brief: 'Old brief' } })
    expect(await chat.interruptOrphanedSubChats()).toEqual([main])
    await chat.announceInterruptedSubChats(main)

    await expect.poll(() => notices().length).toBe(1)
    expect(notices()[0]).toContain('Left over')
    expect(subChats()[0].task.status).toBe('interrupted')
    expect(turns.every(turn => turn.sessionId === main)).toBe(true)
  })

  it('deletes the sub-chats with their main chat', async () => {
    const { chat, main, subChats, notices } = await setupChat(async (turn) => {
      if (turn.tool(START_SUB_CHATS_TOOL_NAME))
        await start(turn, 'Child')
      return 'Reply'
    })
    await chat.send({ sessionId: main, text: 'Go' })
    await expect.poll(() => notices().length).toBe(1)
    await chat.deleteSessions([main])

    expect(subChats()).toEqual([])
  })
})
