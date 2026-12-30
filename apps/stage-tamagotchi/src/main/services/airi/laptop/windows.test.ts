import type { OpenWindow } from './windows'

import { describe, expect, it, vi } from 'vitest'

import { findActiveWindow, findAppWindow } from './windows'

vi.mock('./vitals', () => ({}))

const open = (process: string, more: Partial<OpenWindow> = {}): OpenWindow => ({ handle: process, pid: 2, process, app: null, title: 'Window', front: false, onTop: false, width: 800, height: 600, ...more })
const elaina = open('electron', { pid: 1, front: true, onTop: true })

describe('the window that the user works in', () => {
  it('is the window in front', () => {
    expect(findActiveWindow([open('overlay', { onTop: true }), open('Code'), open('chrome', { front: true })], 1)?.process).toBe('chrome')
  })

  it('is the window under Elaina and the overlays while the user talks to her', () => {
    expect(findActiveWindow([elaina, open('overlay', { onTop: true }), open('Code'), open('chrome')], 1)?.process).toBe('Code')
    expect(findActiveWindow([elaina], 1)).toBeUndefined()
  })
})

describe('the window of an app', () => {
  const windows = [
    open('firefox', { app: 'Firefox', title: 'How to use Spotify - Mozilla Firefox' }),
    open('Code', { app: 'Visual Studio Code' }),
    open('chrome', { app: 'Google Chrome' }),
    open('Spotify', { app: 'Spotify', title: 'A song' }),
    open('explorer', { app: 'Windows Explorer', title: 'Downloads' }),
    open('ApplicationFrameHost', { app: 'Application Frame Host', title: 'Calculator' }),
  ]

  it.each([
    ['chrome', 'chrome'],
    ['VS Code', 'Code'],
    ['spotify', 'Spotify'],
    ['File Explorer', 'explorer'],
    ['calculator', 'ApplicationFrameHost'],
    ['Photoshop', undefined],
    ['', undefined],
  ])('finds %s', (name, process) => {
    expect(findAppWindow(windows, name)?.process).toBe(process)
  })
})
