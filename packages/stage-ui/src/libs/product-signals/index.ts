import type { AnalyticsCaptureOptions } from './client'
import type { AnalyticsEvent, InferAnalyticsEventPayload } from './utils/dsl'

import { captureAnalyticsEvent } from './client'

export * from './client'
export * from './events'
export * from './privacy-policy'
export * from './surface'
export type { AnalyticsEvent, InferAnalyticsEventPayload } from './utils/dsl'
export { defineEvent } from './utils/dsl'

/** The boundary that product code calls for events. This fork discards them. See `isAnalyticsAvailableInBuild`. */
export interface AnalyticsRecorder {
  emit: <Event extends AnalyticsEvent<object>>(event: Event, payload: InferAnalyticsEventPayload<Event>, options?: AnalyticsCaptureOptions) => boolean
  recordFirstMessage: () => boolean
}

const recorder: AnalyticsRecorder = {
  emit: (event, payload, options) => captureAnalyticsEvent(event.name, payload, options),
  recordFirstMessage: () => false,
}

export function getAnalytics(): AnalyticsRecorder {
  return recorder
}
