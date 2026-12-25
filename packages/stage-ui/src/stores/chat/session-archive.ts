import type { ChatSessionMeta } from '../../types/chat-session'

import { subDays } from 'date-fns'

/** The conversations of one character that stay in its recent list. */
export const RECENT_SESSION_LIMIT = 10
/** A conversation without a change for this time leaves the recent list. */
export const RECENT_SESSION_DAYS = 30

/**
 * Selects the conversations of one character that move from the recent list to the archive: those after the newest
 * {@link RECENT_SESSION_LIMIT}, and those older than {@link RECENT_SESSION_DAYS} days.
 * Pinned conversations, open conversations, and the hidden conversations of background tasks stay.
 */
export function sessionsToArchive(metas: readonly ChatSessionMeta[], openSessionIds: ReadonlySet<string>, now: number): string[] {
  const oldest = subDays(now, RECENT_SESSION_DAYS).getTime()
  return metas
    .filter(meta => !meta.hidden && !meta.recipeId && meta.archivedAt === undefined)
    .sort((first, second) => second.updatedAt - first.updatedAt)
    .filter((meta, index) => (index >= RECENT_SESSION_LIMIT || meta.updatedAt < oldest) && !meta.pinnedAt && !openSessionIds.has(meta.sessionId))
    .map(meta => meta.sessionId)
}
