import { describe, expect, it, vi } from 'vitest'

import { hideSecrets, limitText, linesFromTable, markDoubtfulNumbers } from './read-text'

vi.mock('electron', () => ({}))

const row = (block: number, line: number, word: string, confidence = 95) => ['5', '1', block, '1', line, '1', '0', '0', '10', '10', confidence, word].join('\t')

describe('the text reader', () => {
  it('joins the words of a line and separates the blocks', () => {
    const table = ['level\tpage_num', row(1, 1, 'total'), row(1, 1, '86531'), row(1, 2, 'done'), row(1, 2, '', -1), row(2, 1, 'Tetapan')].join('\r\n')
    expect(linesFromTable(table)).toBe('total 86531\ndone\n\nTetapan')
  })

  it('marks a number that the second reading does not have', () => {
    expect(markDoubtfulNumbers('total=88531 slot 1 prompt=86842', 'total=86531 prompt=86842')).toBe('total=88531(?) slot 1 prompt=86842')
  })

  it.each([
    ['Password: hunter2!', 'Password: [hidden]'],
    ['api_key="abc123"', 'api_key=[hidden]'],
    ['Authorization: Bearer abcdefgh12345', 'Authorization: Bearer [hidden]'],
    ['key sk-example-0123456789abcdef end', 'key [hidden] end'],
    ['id 0123456789abcdef0123456789abcdef', 'id [hidden]'],
  ])('hides the secret in %j', (text, expected) => {
    expect(hideSecrets(text)).toBe(expected)
  })

  it.each([
    'prompt_tokens=41900 completion_tokens=2586 total_tokens=78157',
    'Token count: 78157',
    '/home/user/projects/example/src/components/chat2/index.ts',
    '2026-01-02 11:10:00 [DEBUG] 123e4567-e89b-12d3-a456-426614174000',
  ])('keeps the usual text %j', (text) => {
    expect(hideSecrets(text)).toBe(text)
  })

  it('keeps the end of a long lower area, and the start of any other text', () => {
    expect(limitText('first middle last', 'bottom', 4)).toMatch(/too long.*\nlast$/)
    expect(limitText('first middle last', null, 5)).toMatch(/^first\n.*too long/)
    expect(limitText('short', null)).toBe('short')
  })
})
