import type { MocapConfig, MocapJob, PerceptionPartial } from '../types'

export type MocapWorkerRequest
  = | { id: number, type: 'init', config: MocapConfig }
    | { id: number, type: 'run', frame: ImageBitmap, jobs: MocapJob[], nowMs: number }

export type MocapWorkerResponse
  = | { id: number, result?: PerceptionPartial }
    | { id: number, error: string }
