import type { Peer } from 'crossws'

import { createServer } from 'node:http'

import nodeAdapter from 'crossws/adapters/node'

import { errorMessageFrom } from '@moeru/std'
import { nanoid } from 'nanoid'
import { looseObject, optional, safeParse, string, unknown } from 'valibot'

/** The port that `browser-extension/background.js` connects to. */
export const BROWSER_BRIDGE_PORT = 6148
/** The ID that a browser derives from the `key` in `browser-extension/manifest.json`. */
export const BROWSER_EXTENSION_ORIGIN = 'chrome-extension://blmgbldpocmfhdldckgfjplcmkgkggcc'

const ANSWER_TIMEOUT_MS = 130_000
/** A browser stops the script of an extension after 30 seconds without a message. */
const KEEP_AWAKE_MS = 20_000

const answerSchema = looseObject({ id: string(), result: optional(unknown()), error: optional(string()) })

export type BrowserKind = 'Opera' | 'Edge' | 'Vivaldi' | 'Chrome'

/** Reads the kind of a browser from its name, such as "Opera GX Browser", or from the text that it sends about itself. */
export function browserKindOf(text: string): BrowserKind | undefined {
  if (/opera|\bOPR\//i.test(text))
    return 'Opera'
  if (/\b(?:edge|edg)\b/i.test(text))
    return 'Edge'
  if (/vivaldi/i.test(text))
    return 'Vivaldi'
  return /\b(?:brave|chrome|chromium)\b/i.test(text) && !/remote desktop/i.test(text) ? 'Chrome' : undefined
}

/** Sends commands to the browsers whose extension is connected. A browser connects while the user shares a tab. */
export interface BrowserConnections {
  /** The IDs of the connected browsers. */
  browsers: () => string[]
  /** The kind of a connected browser. Brave says that it is Chrome. */
  kind: (browser: string) => BrowserKind | undefined
  /** Waits for a browser of the user. It gives undefined when none of this kind connects in time. */
  waitForUser: (kind: BrowserKind, timeoutMs: number) => Promise<string | undefined>
  /** The ID of the browser that belongs to the character, while it is connected. */
  own: () => string | undefined
  send: (browser: string, command: string, input: Record<string, unknown>) => Promise<unknown>
}

/**
 * Listens for the browser extension.
 *
 * A website can also open a socket to this computer. The browser sets the origin of a socket, and a website cannot
 * change it, so only the extension gets through.
 */
export class BrowserBridge implements BrowserConnections {
  private readonly peers = new Map<string, Peer>()
  private readonly waiting = new Map<string, { browser: string, resolve: (value: unknown) => void, reject: (error: Error) => void }>()
  private readonly server = createServer((_, response) => response.writeHead(404).end())
  private readonly ownPeers = new Set<string>()
  private readonly ownWaiting = new Set<(browser: string) => void>()
  private readonly kinds = new Map<string, BrowserKind | undefined>()
  private readonly userWaiting = new Set<() => void>()
  port = BROWSER_BRIDGE_PORT
  private timer: ReturnType<typeof setInterval> | undefined

  async start(port = BROWSER_BRIDGE_PORT): Promise<number> {
    const adapter = nodeAdapter({
      hooks: {
        upgrade: (request) => {
          if (request.headers.get('origin') !== BROWSER_EXTENSION_ORIGIN)
            throw new Response(null, { status: 403 })
        },
        open: (peer) => {
          this.peers.set(peer.id, peer)
          this.kinds.set(peer.id, browserKindOf(peer.request.headers.get('user-agent') ?? ''))
          if (new URL(peer.request.url).pathname !== '/own') {
            this.userWaiting.forEach(check => check())
            return
          }
          this.ownPeers.add(peer.id)
          this.ownWaiting.forEach(resolve => resolve(peer.id))
        },
        message: (_, message) => this.receive(message.text()),
        close: peer => this.forget(peer.id),
        error: peer => this.forget(peer.id),
      },
    })
    this.server.on('upgrade', (request, socket, head) => {
      void adapter.handleUpgrade(request, socket, head)
    })
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(port, '127.0.0.1', resolve)
    })
    this.timer = setInterval(() => this.peers.forEach(peer => peer.send('{}')), KEEP_AWAKE_MS)
    const address = this.server.address()
    this.port = typeof address === 'object' && address ? address.port : port
    return this.port
  }

  stop() {
    clearInterval(this.timer)
    for (const [id, peer] of this.peers) {
      peer.terminate()
      this.forget(id)
    }
    this.server.close()
  }

  browsers() {
    return [...this.peers.keys()]
  }

  own() {
    return [...this.ownPeers].at(-1)
  }

  kind(browser: string) {
    return this.kinds.get(browser)
  }

  async waitForUser(kind: BrowserKind, timeoutMs: number): Promise<string | undefined> {
    const find = () => this.browsers().findLast(browser => !this.ownPeers.has(browser) && this.kinds.get(browser) === kind)
    const { promise, resolve } = Promise.withResolvers<string | undefined>()
    const check = () => {
      const browser = find()
      if (browser)
        resolve(browser)
    }
    const timer = setTimeout(resolve, timeoutMs, undefined)
    this.userWaiting.add(check)
    check()
    try {
      return await promise
    }
    finally {
      clearTimeout(timer)
      this.userWaiting.delete(check)
    }
  }

  async waitForOwn(timeoutMs: number): Promise<string> {
    const { promise, resolve, reject } = Promise.withResolvers<string>()
    const timer = setTimeout(() => reject(new Error('The browser of Elaina did not connect.')), timeoutMs)
    this.ownWaiting.add(resolve)
    try {
      return this.own() ?? await promise
    }
    finally {
      clearTimeout(timer)
      this.ownWaiting.delete(resolve)
    }
  }

  async send(browser: string, command: string, input: Record<string, unknown>): Promise<unknown> {
    const peer = this.peers.get(browser)
    if (!peer)
      throw new Error('The browser is not connected.')
    const id = nanoid()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await new Promise<unknown>((resolve, reject) => {
        this.waiting.set(id, { browser, resolve, reject })
        timer = setTimeout(() => reject(new Error('The browser did not answer.')), ANSWER_TIMEOUT_MS)
        peer.send(JSON.stringify({ ...input, id, command }))
      })
    }
    finally {
      clearTimeout(timer)
      this.waiting.delete(id)
    }
  }

  private receive(text: string) {
    let message: unknown
    try {
      message = JSON.parse(text)
    }
    catch (error) {
      console.warn('[laptop] The browser sent a broken message:', errorMessageFrom(error))
      return
    }
    const { success, output } = safeParse(answerSchema, message)
    if (!success)
      return
    const request = this.waiting.get(output.id)
    if (output.error)
      request?.reject(new Error(output.error))
    else
      request?.resolve(output.result)
  }

  private forget(browser: string) {
    this.peers.delete(browser)
    this.ownPeers.delete(browser)
    this.kinds.delete(browser)
    for (const request of this.waiting.values()) {
      if (request.browser === browser)
        request.reject(new Error('The browser closed the connection.'))
    }
  }
}
