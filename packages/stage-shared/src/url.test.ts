import { describe, expect, it } from 'vitest'

import { isLoopbackUrl, isWebUrl } from './url'

describe('isWebUrl', () => {
  it.each([
    'https://example.com/report',
    'http://localhost:5173/',
    'HTTPS://EXAMPLE.COM',
  ])('accepts the web URL %s', (url) => {
    expect(isWebUrl(url)).toBe(true)
  })

  it.each([
    'javascript:alert(1)',
    'data:text/html,hi',
    'file:///etc/passwd',
    // A prefix check accepted these, but they have no host.
    'http://',
    'https://',
    'not a url',
  ])('rejects %s', (url) => {
    expect(isWebUrl(url)).toBe(false)
  })
})

describe('isLoopbackUrl', () => {
  it('accepts only a server on this computer', () => {
    expect(['http://127.0.0.1:8080/v1/', 'http://localhost:1234', 'http://[::1]:80/'].every(isLoopbackUrl)).toBe(true)
    expect(['https://example.com/', 'http://localhost.example.com/', '', undefined].some(isLoopbackUrl)).toBe(false)
  })
})
