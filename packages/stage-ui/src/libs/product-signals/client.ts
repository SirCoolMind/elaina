/** Delivery options that callers of product events pass. */
export interface AnalyticsCaptureOptions {
  /** The event happens before document navigation. */
  beforeNavigation?: boolean
}

/**
 * This fork contains no analytics provider and no error reporting SDK, so no build can send product events.
 * The settings and the onboarding notice for analytics stay hidden.
 */
export function isAnalyticsAvailableInBuild(): boolean {
  return false
}

/** Discards the event and returns `false`, because nothing captures events. */
export function captureAnalyticsEvent(_name: string, _properties: object, _options?: AnalyticsCaptureOptions): boolean {
  return false
}
