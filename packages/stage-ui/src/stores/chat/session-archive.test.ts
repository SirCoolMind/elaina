import type { ChatSessionMeta } from '../../types/chat-session'

import { subDays, subHours } from 'date-fns'
import { describe, expect, it } from 'vitest'

import { sessionsToArchive } from './session-archive'

const now = new Date('2026-01-31T12:00:00Z').getTime()
function meta(sessionId: string, updatedAt: number, extra: Partial<ChatSessionMeta> = {}): ChatSessionMeta {
  return { sessionId, userId: 'local', characterId: 'airi', createdAt: updatedAt, updatedAt, ...extra }
}

describe('sessionsToArchive', () => {
  it('keeps the 10 newest conversations', () => {
    const metas = Array.from({ length: 12 }, (_, index) => meta(`s${index}`, subHours(now, index).getTime()))
    expect(sessionsToArchive(metas, new Set(), now)).toEqual(['s10', 's11'])
  })

  it('archives a conversation after 30 days', () => {
    expect(sessionsToArchive([meta('new', subDays(now, 29).getTime()), meta('old', subDays(now, 31).getTime())], new Set(), now)).toEqual(['old'])
  })

  it('keeps pinned, open, hidden, and archived conversations as they are', () => {
    const old = subDays(now, 40).getTime()
    const metas = [meta('pinned', old, { pinnedAt: old }), meta('open', old), meta('hidden', old, { hidden: true }), meta('archived', old, { archivedAt: old })]
    expect(sessionsToArchive(metas, new Set(['open']), now)).toEqual([])
  })
})
