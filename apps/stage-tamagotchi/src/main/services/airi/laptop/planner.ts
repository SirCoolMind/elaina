import type { PlannerChange, PlannerItem } from '../../../../shared/eventa/laptop'

import { randomUUID } from 'node:crypto'

import { addDays, addMinutes, addWeeks, isValid, isWeekend, parseISO } from 'date-fns'

/** A reminder that comes this much later than planned was missed, because the app did not run. */
const LATE_MS = 2 * 60_000
/** Completed items that the list keeps. */
const DONE_KEPT = 50

/** The next time of a repeating reminder after `now`. The clock time stays the same. */
export function nextDue(dueAt: number, repeat: PlannerItem['repeat'], now: number): number | null {
  if (repeat === 'none')
    return null
  const step = (date: Date) => repeat === 'weekly' ? addWeeks(date, 1) : addDays(date, 1)
  const fits = (date: Date) => date.getTime() > now && (repeat !== 'weekdays' || !isWeekend(date))
  let next = step(new Date(dueAt))
  while (!fits(next))
    next = step(next)
  return next.getTime()
}

/** The tasks, notes, and reminders of the user. The storage belongs to the caller. */
export class Planner {
  constructor(private readonly storage: { read: () => PlannerItem[], write: (items: PlannerItem[]) => void }) {}

  items(): PlannerItem[] {
    return this.storage.read()
  }

  apply(change: PlannerChange, now: number): PlannerItem {
    if (change.action === 'add') {
      const item = this.create(change, now)
      this.storage.write([...this.items(), item])
      return item
    }
    const item = this.items().find(entry => entry.id === change.id)
    if (!item)
      throw new Error('There is no item with this id. Call planner_list for the ids.')
    if (change.action === 'delete') {
      this.storage.write(this.items().filter(entry => entry.id !== item.id))
      return item
    }
    // A reminder that came and opens again has no time, so it is a plain entry on the list.
    const updated = { ...item, done: change.action === 'complete' }
    this.replace([updated])
    return updated
  }

  /** Returns the reminders whose time came, and moves each repeating one to its next time. */
  takeDue(now: number): Array<{ text: string, late: boolean }> {
    const due = this.items().filter(item => !item.done && item.dueAt !== null && item.dueAt <= now)
    if (due.length)
      this.replace(due.map(item => ({ ...item, dueAt: nextDue(item.dueAt!, item.repeat, now) })))
    return due.map(item => ({ text: item.text, late: now - item.dueAt! > LATE_MS }))
  }

  private create(change: PlannerChange, now: number): PlannerItem {
    const text = change.text?.trim()
    if (!text)
      throw new Error('The item needs a text.')
    const kind = change.kind ?? 'task'
    let dueAt: number | null = null
    if (kind === 'reminder') {
      const due = change.inMinutes !== null ? addMinutes(now, change.inMinutes) : parseISO(change.at ?? '')
      if (!isValid(due))
        throw new Error('A reminder needs a time: inMinutes, or at as YYYY-MM-DDTHH:mm.')
      if (due.getTime() < now)
        throw new Error('The time of the reminder is in the past.')
      dueAt = due.getTime()
    }
    return { id: randomUUID().slice(0, 8), kind, text, done: false, createdAt: now, dueAt, repeat: kind === 'reminder' ? change.repeat ?? 'none' : 'none' }
  }

  private replace(updated: PlannerItem[]) {
    const items = this.items().map(item => updated.find(entry => entry.id === item.id) ?? item)
    const done = items.filter(item => item.done)
    const dropped = new Set(done.slice(0, Math.max(0, done.length - DONE_KEPT)).map(item => item.id))
    this.storage.write(items.filter(item => !dropped.has(item.id)))
  }
}
