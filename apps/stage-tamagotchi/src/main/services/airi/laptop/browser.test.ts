import type { BrowserConnections } from './browser-bridge'

import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import manifest from '../../../../../browser-extension/manifest.json'

import { isHumanCheck, LaptopBrowser, needsQuestion } from './browser'
import { BROWSER_EXTENSION_ORIGIN, BrowserBridge, browserKindOf } from './browser-bridge'
import { writeOwnExtension } from './own-browser'

const button = { label: 'Save', kind: 'button', link: null, expands: false, submits: false, secret: false }

function createBrowser(answers: Record<string, unknown> = {}, allow = true, own?: string, trusted = false) {
  const send = vi.fn<BrowserConnections['send']>(async (_, command) => ({
    tabs: [{ id: 7, title: 'Calls', url: 'https://example.com/calls?token=secret' }],
    use: { done: 'Clicked.' },
    ...answers,
  })[command])
  const confirm = vi.fn(async (_message: string, _detail: string, _allow: string) => allow)
  const browser = new LaptopBrowser({ connections: { browsers: () => ['one'], own: () => own, kind: () => undefined, waitForUser: async () => undefined, send }, confirm, askForSite: (message, detail) => confirm(message, detail, 'Allow'), trusted: () => trusted, startOwn: async () => 'one', extensionFolder: '/home/user/extension' })
  const sent = (command: string) => send.mock.calls.filter(call => call[1] === command).map(call => call[2])
  return { browser, confirm, sent }
}

describe('shared browser tabs', () => {
  it('explains the setup when the user shares no tab', async () => {
    const { browser } = createBrowser({ tabs: [] })
    expect((await browser.read({ view: 'tabs', tab: null, part: null })).text).toContain('/home/user/extension')
    await expect(browser.read({ view: 'page', tab: null, part: null })).rejects.toThrow('No tab is open')
  })

  it('gives a long page in parts that a brain can take', async () => {
    const controls = Array.from({ length: 150 }, (_, index) => ({ ...button, kind: 'a', label: `Result ${index + 1}`, link: `https://example.org/${'x'.repeat(200)}` }))
    const { browser } = createBrowser({ page: { text: `${'word '.repeat(2000)}\nThe end`, controls: [{ ...button, label: '' }, ...controls] } })
    const { text: first } = await browser.read({ view: 'page', tab: null, part: null })
    const count = Number(/part 1 of (\d+)/.exec(first)?.[1])
    const parts = await Promise.all(Array.from({ length: count }, async (_, index) => (await browser.read({ view: 'page', tab: null, part: index + 1 })).text))
    expect(Math.max(...parts.map(part => part.length))).toBeLessThan(7_500)
    expect(parts.join('\n')).toContain('The end')
    expect(parts.join('\n')).toContain('151. link: Result 150')
    expect(first).not.toContain('no name')
    await expect(browser.read({ view: 'page', tab: null, part: count + 1 })).rejects.toThrow(`has ${count} parts`)
  })

  it('keeps the query of an address away from the model', async () => {
    const { browser } = createBrowser({ media: [{ url: 'https://cdn.example.com/call.mp3?signature=secret', kind: 'audio', seconds: 61, frameId: 0 }] })
    const { text } = await browser.read({ view: 'media', tab: null, part: null })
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
    await browser.read({ view: 'media', tab: null, part: null })
    expect(await browser.download({ tab: null, number: 1 })).toContain('did not allow')
    expect([...sent('use'), ...sent('download')]).toEqual([])
  })

  it('gives the user one picture of a page in each turn, and a new one after the character used it', async () => {
    const picture = 'data:image/jpeg;base64,AA=='
    const { browser } = createBrowser({ page: { text: 'Hello', controls: [] }, picture: { picture }, scroll: { done: 'Scrolled.' } })
    const read = async (turn: string) => (await browser.read({ view: 'page', tab: null, part: null }, turn)).picture
    expect(await read('one')).toEqual({ url: picture, title: 'Calls' })
    expect(await read('one')).toBeUndefined()
    await browser.act({ action: 'scroll_down', tab: null, control: null, text: null })
    expect(await read('one')).toBeDefined()
    expect(await read('two')).toBeDefined()
  })

  it('reads a page also when the browser gives no picture', async () => {
    const { browser } = createBrowser({ page: { text: 'Hello', controls: [] } })
    const { text, picture } = await browser.read({ view: 'page', tab: null, part: null }, 'one')
    expect(text).toContain('Hello')
    expect(picture).toBeUndefined()
  })

  it('leaves a check for a human alone, and asks nothing', async () => {
    const { browser, confirm, sent } = createBrowser({
      tabs: [{ id: 7, title: 'Captcha', url: 'https://example.com/search' }],
      page: { text: 'Please wait', controls: [] },
      describe: { ...button, label: 'I\'m not a robot' },
    }, true, undefined, true)
    expect((await browser.read({ view: 'page', tab: null, part: null })).text).toContain('Use another website')
    await expect(browser.act({ action: 'click', tab: null, control: 1, text: null })).rejects.toThrow('Never try to pass')
    expect(sent('use')).toEqual([])
    expect(confirm).not.toHaveBeenCalled()
  })

  it('does not take an article about the check for a check', () => {
    expect(isHumanCheck('Just a moment...')).toBe(true)
    expect(isHumanCheck('Search', 'Our systems detected unusual traffic from your network.')).toBe(true)
    expect(isHumanCheck('History of the web', `${'word '.repeat(400)} complete the captcha`)).toBe(false)
  })

  it('never fills a secret field', async () => {
    const { browser, sent } = createBrowser({ describe: { ...button, kind: 'input password', secret: true } })
    await expect(browser.act({ action: 'type', tab: null, control: 1, text: 'x' })).rejects.toThrow('The user must fill it')
    expect(sent('use')).toEqual([])
  })

  it('downloads only from the list that the page gave', async () => {
    const { browser, sent } = createBrowser({ media: [{ url: 'https://example.com/a.mp3?key=1', kind: 'audio', seconds: null, frameId: 0 }], download: { file: 'a.mp3', bytes: 2048 } })
    await expect(browser.download({ tab: null, number: 1 })).rejects.toThrow('no such recording')
    await browser.read({ view: 'media', tab: null, part: null })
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

describe('the permission for every website', () => {
  const page = { open: { id: 9, title: 'Example', url: 'https://example.com/a' }, close: { done: 'The tab is closed.' } }
  const click = { action: 'click', tab: null, control: 1, text: null } as const

  it('opens, clicks, and closes without a question', async () => {
    const { browser, confirm, sent } = createBrowser({ ...page, describe: { ...button, kind: 'clickable', label: '100 Day 20' } }, false, undefined, true)
    expect((await browser.open({ address: 'example.com/a', search: null, browser: 'user_signed_in' })).text).toContain('"tab":"9"')
    await browser.act(click)
    expect(await browser.changeTab({ action: 'close', tab: '7' })).toBe('The tab is closed.')
    expect(confirm).not.toHaveBeenCalled()
    expect(sent('use')).toHaveLength(1)
  })

  it('still asks before a control that sends or pays, and before a download', async () => {
    const { browser, confirm, sent } = createBrowser({ describe: { ...button, label: 'Pay now' }, media: [{ url: 'https://example.com/a.mp3', kind: 'audio', seconds: null, frameId: 0 }] }, false, undefined, true)
    expect(await browser.act(click)).toContain('did not allow')
    await browser.read({ view: 'media', tab: null, part: null })
    expect(await browser.download({ tab: null, number: 1 })).toContain('did not allow')
    expect(confirm).toHaveBeenCalledTimes(2)
    expect([...sent('use'), ...sent('download')]).toEqual([])
  })

  it.each([
    [{ label: '100 Day 20', kind: 'clickable' }, false],
    [{ label: '', kind: 'clickable' }, true],
    [{ label: 'x'.repeat(100), kind: 'clickable' }, true],
    [{ label: 'Search', submits: true }, true],
    [{ label: 'Delete account', link: 'https://example.com/delete' }, true],
  ])('decides whether %o still needs a question', (control, expected) => {
    expect(needsQuestion({ ...button, ...control }, true)).toBe(expected)
  })

  it('asks before it closes a tab of the user without this permission', async () => {
    const { browser, sent } = createBrowser(page, false)
    expect(await browser.changeTab({ action: 'close', tab: '7' })).toContain('did not allow')
    expect(sent('close')).toEqual([])
  })

  it('names the steps when the browser of the user is not connected', async () => {
    const { browser } = createBrowser(page, true, 'one')
    await expect(browser.open({ address: 'example.com', search: null, browser: 'user_signed_in' })).rejects.toThrow('/home/user/extension')
  })
})

describe('the browser that the character opened for the user', () => {
  const page = { id: 9, title: 'Example', url: 'https://example.com/a' }

  it('waits for that browser, although another one is connected', async () => {
    const send = vi.fn<BrowserConnections['send']>(async () => page)
    const waitForUser = vi.fn<BrowserConnections['waitForUser']>(async () => 'opera')
    const browser = new LaptopBrowser({ connections: { browsers: () => ['opera', 'chrome'], own: () => undefined, kind: () => 'Opera', waitForUser, send }, confirm: async () => true, askForSite: async () => true, trusted: () => true, startOwn: async () => 'own', extensionFolder: '' })
    await browser.open({ address: 'example.com/a', search: null, browser: 'user_signed_in' })
    expect([waitForUser.mock.calls.length, send.mock.calls[0][0]]).toEqual([0, 'chrome'])

    send.mockClear()
    browser.expectUserBrowser('Opera')
    expect((await browser.open({ address: 'example.com/a', search: null, browser: 'user_signed_in' })).text).toContain('"browser":"Opera"')
    expect(waitForUser.mock.calls[0][1]).toBeGreaterThan(30_000)
    expect(send.mock.calls[0][0]).toBe('opera')
  })

  it.each([
    ['Opera GX Browser', 'Opera'],
    ['Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36 OPR/124.0.0.0', 'Opera'],
    ['Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0', 'Edge'],
    ['Microsoft Edge', 'Edge'],
    ['Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36', 'Chrome'],
    ['Brave', 'Chrome'],
    ['Chrome Remote Desktop', undefined],
    ['Calculator', undefined],
  ])('reads the kind of %s', (text, kind) => {
    expect(browserKindOf(text)).toBe(kind)
  })
})

describe('the browser of the character', () => {
  const opened = { open: { id: 9, title: 'Example', url: 'https://example.com/a?token=secret' } }

  it('asks one time for a website, and then lets the character use it', async () => {
    const { browser, confirm, sent } = createBrowser({ ...opened, tabs: [opened.open], describe: { ...button, label: 'Play' } }, true, 'one')
    const { text } = await browser.open({ address: 'example.com/a', search: null, browser: 'own_signed_out' })
    expect(text).toContain('own-9')
    expect(text).not.toContain('secret')
    await browser.open({ address: 'https://example.com/b', search: null, browser: 'own_signed_out' })
    await browser.act({ action: 'click', tab: 'own-9', control: 1, text: null })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(sent('open')).toEqual([{ url: 'https://example.com/a' }, { url: 'https://example.com/b' }])
  })

  it('searches without a question', async () => {
    const { browser, confirm, sent } = createBrowser(opened)
    await browser.open({ address: null, search: 'cats & dogs', browser: 'own_signed_out' })
    expect(confirm).not.toHaveBeenCalled()
    expect(sent('open')).toEqual([{ url: 'https://search.brave.com/search?q=cats+%26+dogs' }])
  })

  it('opens nothing without permission, and no address that is not a website', async () => {
    const { browser, sent } = createBrowser(opened, false)
    expect((await browser.open({ address: 'example.com', search: null, browser: 'own_signed_out' })).text).toContain('did not allow')
    for (const address of ['file:///C:/secret.txt', 'brave://settings', 'https://user:pass@example.com', 'javascript:alert(1)'])
      await expect(browser.open({ address, search: null, browser: 'own_signed_out' })).rejects.toThrow('not the address of a website')
    expect(sent('open')).toEqual([])
  })

  it('writes an extension that connects to the app', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'own-extension-'))
    try {
      await writeOwnExtension(resolve('browser-extension'), folder, 6999)
      expect(JSON.parse(await readFile(join(folder, 'own.json'), 'utf8'))).toEqual({ url: 'ws://127.0.0.1:6999/own' })
      const written = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'))
      expect(written).toMatchObject({ key: manifest.key, host_permissions: ['<all_urls>'] })
      // Brave keeps an earlier background script with the same name.
      expect(written.background.service_worker).toMatch(/^background-[0-9a-f]{12}\.js$/)
      expect(await readFile(join(folder, written.background.service_worker), 'utf8')).toBe(await readFile(resolve('browser-extension/background.js'), 'utf8'))
      expect(manifest).not.toHaveProperty('host_permissions')
    }
    finally {
      await rm(folder, { recursive: true })
    }
  })
})

describe('the connection of the extension', () => {
  it('accepts the ID that the manifest key gives', () => {
    const id = createHash('sha256').update(manifest.key, 'base64').digest('hex').slice(0, 32).replaceAll(/./g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)))
    expect(BROWSER_EXTENSION_ORIGIN).toBe(`chrome-extension://${id}`)
  })

  it('waits for a browser of the wanted kind', async () => {
    const bridge = new BrowserBridge()
    const port = await bridge.start(0)
    const connect = (agent: string, path = '/') => {
      const headers = { 'Connection': 'Upgrade', 'Upgrade': 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Origin': BROWSER_EXTENSION_ORIGIN, 'User-Agent': agent }
      // Without a listener for the upgrade, Node closes the socket at once.
      request({ host: '127.0.0.1', port, path, headers }).on('upgrade', (_, socket) => socket.on('error', () => {})).on('error', () => {}).end()
    }
    try {
      expect(await bridge.waitForUser('Opera', 0)).toBeUndefined()
      const opera = bridge.waitForUser('Opera', 5_000)
      connect('Chrome/140.0.0.0')
      connect('Chrome/140.0.0.0 OPR/124.0.0.0', '/own')
      await vi.waitFor(() => expect(bridge.browsers()).toHaveLength(2))
      connect('Chrome/140.0.0.0 OPR/124.0.0.0')
      const found = await opera
      expect(found).toBe(bridge.browsers().at(-1))
      expect(found).not.toBe(bridge.own())
      expect(bridge.kind(found!)).toBe('Opera')
    }
    finally {
      bridge.stop()
    }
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
