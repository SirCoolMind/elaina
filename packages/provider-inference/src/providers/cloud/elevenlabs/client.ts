export const ELEVENLABS_BASE_URL = 'https://api.elevenlabs.io/'

const PERMISSION_ERROR = 'missing_permissions'

/** An error answer of the ElevenLabs API. `status` is the HTTP status, and `code` is the reason that ElevenLabs gives. */
export class ElevenLabsError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string) {
    super(message)
    this.name = 'ElevenLabsError'
  }

  /** The key is real, but its owner did not allow this endpoint for it. */
  get isPermissionError() {
    return this.code === PERMISSION_ERROR
  }
}

export interface ElevenLabsConnection {
  /** Without a key, ElevenLabs answers only its public endpoints. */
  apiKey?: string
  baseUrl?: string
}

export interface ElevenLabsRequest {
  query?: Record<string, string | undefined>
  /** Plain objects are sent as JSON. */
  body?: FormData | Record<string, unknown>
  signal?: AbortSignal
}

/** ElevenLabs puts its reason into `detail`, which is an object, a string, or a list of field errors. */
async function errorOf(response: Response): Promise<ElevenLabsError> {
  const answer = await response.json().catch(() => undefined) as { detail?: unknown } | undefined
  const detail = answer?.detail
  if (typeof detail === 'string')
    return new ElevenLabsError(response.status, undefined, `ElevenLabs: ${detail}`)

  const { status, message } = (Array.isArray(detail) ? { message: detail[0]?.msg } : detail ?? {}) as { status?: unknown, message?: unknown }
  return new ElevenLabsError(
    response.status,
    typeof status === 'string' ? status : undefined,
    `ElevenLabs: ${typeof message === 'string' && message ? message : `the request failed with status ${response.status}`}`,
  )
}

/** Sends one request straight to ElevenLabs. The key travels only in the `xi-api-key` header. */
export async function requestElevenLabs(connection: ElevenLabsConnection, path: string, request: ElevenLabsRequest = {}): Promise<Response> {
  const baseUrl = connection.baseUrl?.trim() || ELEVENLABS_BASE_URL
  const url = new URL(path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
  for (const [name, value] of Object.entries(request.query ?? {})) {
    if (value !== undefined)
      url.searchParams.set(name, value)
  }

  const headers = new Headers()
  if (connection.apiKey)
    headers.set('xi-api-key', connection.apiKey.trim())
  const { body } = request
  const isJson = body !== undefined && !(body instanceof FormData)
  if (isJson)
    headers.set('Content-Type', 'application/json')

  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: isJson ? JSON.stringify(body) : body,
    signal: request.signal,
  })
  if (!response.ok)
    throw await errorOf(response)
  return response
}
