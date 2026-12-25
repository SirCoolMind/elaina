import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { AgyMessage, AgyTool } from '@proj-airi/stage-shared/agy'

import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

import { errorMessageFrom } from '@moeru/std'
import { looseObject, number, optional, record, safeParse, string, union, unknown } from 'valibot'

/** The tools of one turn, and what runs them. */
export interface TurnTools {
  tools: AgyTool[]
  /** Resolves when the app has the result. The CLI waits for it. */
  call: (name: string, args: unknown) => Promise<AgyMessage>
}

const messageSchema = looseObject({
  id: optional(union([number(), string()])),
  method: string(),
  params: optional(record(string(), unknown())),
})
const DATA_URL = /^data:([^;,]+);base64,(.*)$/s
const MAX_BODY_BYTES = 4_000_000

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES)
      throw new Error('The request is too large.')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function toContent(message: AgyMessage) {
  const images = (message.images ?? []).flatMap((url) => {
    const match = DATA_URL.exec(url)
    return match ? [{ type: 'image', mimeType: match[1], data: match[2] }] : []
  })
  return [{ type: 'text', text: message.text }, ...images]
}

/**
 * Gives the tools of the app to the CLI through MCP, which is its supported way to add tools.
 *
 * The server listens on the loopback address only. Each turn has its own secret address, which works until the turn ends.
 * The server handles plain JSON-RPC requests over HTTP. The CLI does not need the event stream of the protocol.
 */
export class AgyToolServer {
  private readonly turns = new Map<string, TurnTools>()
  private address: Promise<string> | undefined

  /** Opens the address of one turn. */
  async open(turn: TurnTools): Promise<{ url: string, close: () => void }> {
    this.address ??= this.listen()
    const token = randomUUID()
    const url = `${await this.address}/${token}`
    this.turns.set(token, turn)
    return { url, close: () => this.turns.delete(token) }
  }

  private listen(): Promise<string> {
    return new Promise((resolve, reject) => {
      const server = createServer((request, response) => {
        this.handle(request, response).catch(() => {
          if (!response.headersSent)
            response.writeHead(400)
          response.end()
        })
      })
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        // The server must not keep the app alive.
        server.unref()
        resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
      })
    })
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    const turn = this.turns.get(request.url?.slice(1) ?? '')
    if (!turn) {
      response.writeHead(404).end()
      return
    }
    if (request.method !== 'POST') {
      response.writeHead(405).end()
      return
    }
    const message = safeParse(messageSchema, await readBody(request))
    if (!message.success) {
      response.writeHead(400).end()
      return
    }
    const { id, method, params } = message.output
    // A message without an id is a notification.
    if (id === undefined) {
      response.writeHead(202).end()
      return
    }
    const result = await this.answer(turn, method, params ?? {})
    const body = result ? { result } : { error: { code: -32601, message: 'Method not found' } }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, ...body }))
  }

  private async answer(turn: TurnTools, method: string, params: Record<string, unknown>): Promise<object | undefined> {
    switch (method) {
      case 'initialize':
        return { protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'airi', version: '1' } }
      case 'ping':
        return {}
      case 'tools/list':
        return { tools: turn.tools.map(tool => ({ name: tool.name, description: tool.description, inputSchema: tool.parameters })) }
      case 'tools/call': {
        const name = String(params.name)
        try {
          if (!turn.tools.some(tool => tool.name === name))
            throw new Error(`There is no tool with the name ${name}.`)
          return { content: toContent(await turn.call(name, params.arguments ?? {})) }
        }
        catch (error) {
          return { isError: true, content: [{ type: 'text', text: errorMessageFrom(error) ?? 'The tool failed.' }] }
        }
      }
    }
    return undefined
  }
}
