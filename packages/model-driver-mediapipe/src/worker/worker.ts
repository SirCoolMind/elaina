import type { MocapWorkerRequest, MocapWorkerResponse } from './protocol'

import { errorMessageFrom } from '@moeru/std'

import { createMediaPipeBackend } from '../backends/mediapipe'

const backend = createMediaPipeBackend({ moduleWorker: true, preferGpu: true })

async function handle(request: MocapWorkerRequest) {
  if (request.type === 'init')
    return await backend.init(request.config)
  try {
    return await backend.run(request.frame, request.jobs, request.nowMs)
  }
  finally {
    request.frame.close()
  }
}

globalThis.addEventListener('message', async ({ data }: MessageEvent<MocapWorkerRequest>) => {
  let response: MocapWorkerResponse
  try {
    response = { id: data.id, result: await handle(data) ?? undefined }
  }
  catch (error) {
    response = { id: data.id, error: errorMessageFrom(error) ?? 'Motion capture failed' }
  }
  globalThis.postMessage(response)
})
