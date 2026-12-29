import type { LaptopToolName } from '../../../shared/eventa/laptop'

import { defineToolCallWidget } from '@proj-airi/stage-ui/components'

import LaptopPictureToolCallWidget from './laptop-picture-tool-call-widget.vue'

import { readLaptopPicture } from '../../stores/tools/laptop-picture'

/** The laptop tools whose result can have a picture for the user. */
export const LAPTOP_PICTURE_TOOL_NAMES = ['look_at_screen', 'browser_open', 'browser_read', 'open_on_laptop'] as const satisfies LaptopToolName[]

/** The reply shows the picture of the screen or of the web page with the image card of the chat. */
export const laptopPictureToolCallWidget = defineToolCallWidget(LaptopPictureToolCallWidget, (result) => {
  const props = readLaptopPicture(result)
  return props && { props }
}, { reply: ({ picture, title }) => ({ kind: 'image', data: { src: picture, ...(title ? { title } : {}) }, text: title }) })
