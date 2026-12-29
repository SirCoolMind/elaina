import type { BrowserConnections } from './browser-bridge'

import { createHash } from 'node:crypto'
import { request } from 'node:http'

import { describe, expect, it, vi } from 'vitest'

import manifest from '../../../../../browser-extension/manifest.json'

import { LaptopBrowser, needsQuestion } from './browser'
import { BROWSER_EXTENSION_ORIGIN, BrowserBridge } from './browser-bridge'

const button = { label: 'Save', kind: 'button', link: null, expands: false, submits: false, secret: false }

function createBrowser(answers: Record<string, unknown> = {}, allow = true) {
  const send = vi.fn<BrowserConnections['send']>(async (_, command) => ({
    tabs: [{ id: 7, title: 'Calls', url: 'https://example.com/calls?token=secret' }],
    use: { done: 'Clicked.' },
    ...answers,
  })[command])
  const confirm = vi.fn(async (_message: string, _detail: string, _allow: string) => allow)
  const browser = new LaptopBrowser({ connections: { browsers: () => ['one'], send }, confirm, extensionFolder: '/home/user/extension' })
  const sent = (command: string) => send.mock.calls.filter(call => call[1] === command).map(call => call[2])
  return { browser, confirm, sent }
}

describe('shared browser tabs', () => {
  it('explains the setup when the user shares no tab', async () => {
    const { browser } = createBrowser({ tabs: [] })
    expect(await browser.read({ view: 'tabs', tab: null })).toContain('/home/user/extension')
    await expect(browser.read({ view: 'page', tab: null })).rejects.toThrow('shares no tab')
  })

  it('keeps the query of an address away from the model', async () => {
    const { browser } = createBrowser({ media: [{ url: 'https://cdn.example.com/call.mp3?signature=secret', kind: 'audio', seconds: 61, frameId: 0 }] })
    const text = await browser.read({ view: 'media', tab: null })
    expect(text).toContain('https://cdn.example.com/call.mp3')
    expect(text).not.toContain('secret')
  })

  it('asks one time for a website, and each time for a control that can change something', async () => {
    const { browser, confirm, sent } = createBrowser({ describe: { ...button, label: 'Play' } })
    await browser.act({ action: 'click', tab: null, control: 1, text: null })
    await browser.act({ action: 'click', tab: null, control: 1, text: null })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(sent('use')).toHaveLength(2)

    const serious = createBrowser({ describe: { ...button, label: 'Send' } })
    await serious.browser.act({ action: 'click', tab: null, control: 1, text: null })
    await serious.browser.act({ action: 'click', tab: null, control: 1, text: null })
    expect(serious.confirm).toHaveBeenCalledTimes(3)
  })

  it('does nothing when the user refuses', async () => {
    const { browser, sent } = createBrowser({ describe: button, media: [{ url: 'https://example.com/a.mp3', kind: 'audio', seconds: null, frameId: 0 }] }, false)
    expect(await browser.act({ action: 'click', tab: null, control: 1, text: null })).toContain('did not allow')
    await browser.read({ view: 'media', tab: null })
    expect(await browser.download({ tab: null, number: 1 })).toContain('did not allow')
    expect([...sent('use'), ...sent('download')]).toEqual([])
  })

  it('never fills a secret field', async () => {
    const { browser, sent } = createBrowser({ describe: { ...button, kind: 'input password', secret: true } })
    await expect(browser.act({ action: 'type', tab: null, control: 1, text: 'x' })).rejects.toThrow('The user must fill it')
    expect(sent('use')).toEqual([])
  })

  it('downloads only from the list that the page gave', async () => {
    const { browser, sent } = createBrowser({ media: [{ url: 'https://example.com/a.mp3?key=1', kind: 'audio', seconds: null, frameId: 0 }], download: { file: 'a.mp3', bytes: 2048 } })
    await expect(browser.download({ tab: null, number: 1 })).rejects.toThrow('no such recording')
    await browser.read({ view: 'media', tab: null })
    expect(await browser.download({ tab: null, number: 1 })).toContain('Saved a.mp3')
    expect(sent('download')).toEqual([{ tab: 7, url: 'https://example.com/a.mp3?key=1', frameId: 0 }])
  })

  it.each([
    [{ label: 'Next' }, false],
    [{ label: 'Recordings', link: 'https://example.com/recordings' }, false],
    [{ label: 'Open and pay' }, true],
    [{ label: 'Log out', link: 'https://example.com/logout' }, true],
    [{ label: '' }, true],
    [{ label: 'Search', submits: true }, true],
  ])('decides whether %o needs a question', (control, expected) => {
    expect(needsQuestion({ ...button, ...control })).toBe(expected)
  })
})

describe('the connection of the extension', () => {
  it('accepts the ID that the manifest key gives', () => {
    const id = createHash('sha256').update(manifest.key, 'base64').digest('hex').slice(0, 32).replaceAll(/./g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)))
    expect(BROWSER_EXTENSION_ORIGIN).toBe(`chrome-extension://${id}`)
  })

  it('refuses a website', async () => {
    const bridge = new BrowserBridge()
    const port = await bridge.start(0)
    const connect = (origin: string) => new Promise<number | undefined>((resolve, reject) => {
      const headers = { 'Connection': 'Upgrade', 'Upgrade': 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Origin': origin }
      const attempt = request({ host: '127.0.0.1', port, headers })
      attempt.on('response', response => resolve(response.statusCode))
      attempt.on('upgrade', (response, socket) => {
        socket.destroy()
        resolve(response.statusCode)
      })
      attempt.on('error', reject)
      attempt.end()
    })
    try {
      expect(await connect('https://example.com')).toBe(403)
      expect(await connect(BROWSER_EXTENSION_ORIGIN)).toBe(101)
    }
    finally {
      bridge.stop()
    }
  })
})
