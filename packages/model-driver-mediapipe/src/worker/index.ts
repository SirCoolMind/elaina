import type { MocapBackend, PerceptionPartial } from '../types'
import type { MocapWorkerRequest, MocapWorkerResponse } from './protocol'

type RequestBody<T> = T extends MocapWorkerRequest ? Omit<T, 'id'> : never

/** The models scale each picture down to 256 pixels or less, so a small copy gives the same result. */
const FRAME_WIDTH = 480

/** Runs the detection in a worker, so it does not hold up the page. Call `dispose` to stop the worker and free its memory. */
export function createWorkerMocapBackend(): MocapBackend & { dispose: () => void } {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const waiting = new Map<number, PromiseWithResolvers<PerceptionPartial | undefined>>()
  let lastId = 0
  let busy = false

  function failAll(message: string) {
    for (const { reject } of waiting.values())
      reject(new Error(message))
    waiting.clear()
  }

  worker.addEventListener('message', ({ data }: MessageEvent<MocapWorkerResponse>) => {
    const request = waiting.get(data.id)
    waiting.delete(data.id)
    if ('error' in data)
      request?.reject(new Error(data.error))
    else
      request?.resolve(data.result)
  })
  worker.addEventListener('error', event => failAll(event.message || 'The motion capture worker failed to start'))

  function send(body: RequestBody<MocapWorkerRequest>, transfer: Transferable[] = []) {
    const request = Promise.withResolvers<PerceptionPartial | undefined>()
    const id = ++lastId
    waiting.set(id, request)
    worker.postMessage({ ...body, id }, transfer)
    return request.promise
  }

  return {
    init: async (config) => {
      await send({ type: 'init', config })
    },
    isBusy: () => busy,
    run: async (source, jobs, nowMs) => {
      busy = true
      try {
        const frame = await createImageBitmap(source as ImageBitmapSource, { resizeWidth: FRAME_WIDTH })
        return await send({ type: 'run', frame, jobs, nowMs }, [frame]) ?? {}
      }
      finally {
        busy = false
      }
    },
    dispose: () => {
      worker.terminate()
      failAll('Motion capture stopped')
    },
  }
}
