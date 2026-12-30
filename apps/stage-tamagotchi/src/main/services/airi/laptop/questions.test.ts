import type { LaptopQuestion } from '../../../../shared/eventa/laptop'

import { expect, it, vi } from 'vitest'

import { LaptopQuestions } from './questions'

const question = { message: 'Open?', detail: '', buttons: ['Allow', 'Do not allow'], cancel: 1 }

function setup() {
  const sent: Array<LaptopQuestion & { asks: string }> = []
  const showDialog = vi.fn(async () => 1)
  return { sent, showDialog, questions: new LaptopQuestions({ showDialog, send: entry => sent.push(entry) }) }
}

it('asks in a window for the open chat', async () => {
  const { questions, sent, showDialog } = setup()
  expect(await questions.during(undefined, () => questions.ask(question))).toBe(1)
  expect(showDialog).toHaveBeenCalledOnce()
  expect(sent).toEqual([])
})

it('gives each sub-chat its own question and its own answer', async () => {
  const { questions, sent, showDialog } = setup()
  const runs = ['a', 'b'].map(asks => questions.during(asks, async () => {
    // A tool does other work first, for example it starts the browser.
    await new Promise(resolve => setTimeout(resolve))
    return `${asks}${await questions.ask(question)}`
  }))
  await vi.waitFor(() => expect(sent.map(entry => entry.asks)).toEqual(['a', 'b']))
  questions.answer(sent[1].id, 0)
  questions.answer(sent[0].id, 1)
  expect(await Promise.all(runs)).toEqual(['a1', 'b0'])
  expect(showDialog).not.toHaveBeenCalled()
})
