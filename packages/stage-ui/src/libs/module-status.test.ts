import type { AddressInfo } from 'node:net'

import { createServer } from 'node:http'

import { describe, expect, it } from 'vitest'

import { moduleStatusOf, selectionTextOf, serverAnswers } from './module-status'

describe('moduleStatusOf', () => {
  it('reports a server that does not answer, although the module is set up', () => {
    const connection = { state: 'offline', detail: 'No answer' } as const
    expect(moduleStatusOf({ enabled: true, configured: true, connection })).toEqual(connection)
  })

  it('puts the switch and a missing selection before the connection', () => {
    const connection = { state: 'online' } as const
    expect(moduleStatusOf({ enabled: false, configured: false, connection }).state).toBe('off')
    expect(moduleStatusOf({ enabled: true, configured: false, connection }).state).toBe('not-set-up')
    expect(moduleStatusOf({ enabled: true, configured: true }).state).toBe('checking')
  })
})

describe('selectionTextOf', () => {
  it('leaves out empty and repeated parts', () => {
    expect(selectionTextOf(['LM Studio', '', undefined, 'model-a', 'model-a'])).toBe('LM Studio · model-a')
  })
})

describe('serverAnswers', () => {
  it('counts an error status as an answer, and a closed port as none', async () => {
    const server = createServer((_request, response) => response.writeHead(404).end())
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
    expect(await serverAnswers(baseUrl)).toBe(true)

    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    expect(await serverAnswers(baseUrl)).toBe(false)
  })

  it('gives up on a server that never replies', async () => {
    const server = createServer(() => {})
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    expect(await serverAnswers(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, 100)).toBe(false)
    server.closeAllConnections()
    server.close()
  })
})
