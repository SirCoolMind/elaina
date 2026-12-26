import { describe, expect, it } from 'vitest'

import { isStageLoading } from './stage-loading'

describe('isStageLoading', () => {
  it('waits while the model of the Stage is not resolved or not mounted', () => {
    expect(isStageLoading({ componentState: 'pending', stageModelRenderer: undefined, hasRenderError: false, characterVisible: true })).toBe(true)
    expect(isStageLoading({ componentState: 'loading', stageModelRenderer: 'vrm', hasRenderError: false, characterVisible: true })).toBe(true)
  })

  it('stops when the Stage mounts or reports an error', () => {
    expect(isStageLoading({ componentState: 'mounted', stageModelRenderer: 'live2d', hasRenderError: false, characterVisible: true })).toBe(false)
    expect(isStageLoading({ componentState: 'loading', stageModelRenderer: 'vrm', hasRenderError: true, characterVisible: true })).toBe(false)
  })

  // ROOT CAUSE:
  //
  // A synchronized card can name a model that is neither on this device nor in the cloud.
  // The settings store then sets the renderer to `disabled`, and the Stage shows a prompt
  // to select another model. A `disabled` Stage never reaches `mounted`, so the loading
  // overlay covered the prompt forever, and the page never reported healthy to the updater.
  it('stops when the Stage has no model to load', () => {
    expect(isStageLoading({ componentState: 'pending', stageModelRenderer: 'disabled', hasRenderError: false, characterVisible: true })).toBe(false)
  })

  it('stops when the user hides the character', () => {
    expect(isStageLoading({ componentState: 'pending', stageModelRenderer: 'vrm', hasRenderError: false, characterVisible: false })).toBe(false)
  })
})
