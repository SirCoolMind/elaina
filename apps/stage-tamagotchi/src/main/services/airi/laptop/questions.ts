import type { LaptopQuestion } from '../../../../shared/eventa/laptop'

import { AsyncLocalStorage } from 'node:async_hooks'

import { nanoid } from 'nanoid'

type Question = Omit<LaptopQuestion, 'id'>

/**
 * Asks the user the questions of the laptop tools.
 *
 * A tool of the open chat asks in a window of the operating system. A tool of a sub-chat asks in the main chat, because
 * several sub-chats can ask at the same time and each question needs the name of its sub-chat. Each tool call keeps its
 * own place to ask through its asynchronous context, so the tools do not know who called them.
 */
export class LaptopQuestions {
  private readonly caller = new AsyncLocalStorage<string>()
  private readonly open = new Map<string, { asks: string, resolve: (choice: number) => void }>()

  constructor(private readonly options: {
    /** Shows a question in a window of the operating system. */
    showDialog: (question: Question) => Promise<number>
    /** Sends a question to the window that called the tool. */
    send: (question: LaptopQuestion & { asks: string }) => void
  }) {}

  /** Runs a tool call. With `asks`, its questions go to that caller. A question that stays open ends with the call. */
  async during<T>(asks: string | undefined, run: () => Promise<T>): Promise<T> {
    if (!asks)
      return run()
    try {
      return await this.caller.run(asks, run)
    }
    finally {
      for (const [id, question] of this.open) {
        if (question.asks === asks)
          this.open.delete(id)
      }
    }
  }

  /** Resolves to the index of the pressed button. */
  ask(question: Question): Promise<number> {
    const asks = this.caller.getStore()
    if (!asks)
      return this.options.showDialog(question)
    const { promise, resolve } = Promise.withResolvers<number>()
    const id = nanoid()
    this.open.set(id, { asks, resolve })
    this.options.send({ ...question, id, asks })
    return promise
  }

  answer(id: string, choice: number) {
    this.open.get(id)?.resolve(choice)
    this.open.delete(id)
  }
}
