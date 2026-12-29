import { desktopCapturer, nativeImage, screen } from 'electron'

/** Most text on the screen stays readable at this width. A local vision model needs much longer for a larger picture. */
const MAX_WIDTH = 1280

/** Takes a picture of the display where the mouse is. This module writes no file. */
export async function captureScreen(): Promise<{ image: string, note: string }> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const width = Math.min(MAX_WIDTH, Math.round(display.size.width * display.scaleFactor))
  const height = Math.round(width * display.size.height / display.size.width)
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } })
  const source = sources.find(entry => entry.display_id === String(display.id)) ?? sources[0]
  if (!source || source.thumbnail.isEmpty())
    throw new Error('Windows gave no picture of the screen.')
  return {
    image: `data:image/jpeg;base64,${source.thumbnail.toJPEG(80).toString('base64')}`,
    note: `The screen of the user now. Your own character window can be in the picture.`,
  }
}

/** Makes a picture of a web page small enough for the chat history. Anything that is not a picture gives nothing. */
export function shrinkPicture(url: string): string | undefined {
  const picture = nativeImage.createFromDataURL(url)
  if (picture.isEmpty())
    return undefined
  const small = picture.getSize().width > MAX_WIDTH ? picture.resize({ width: MAX_WIDTH }) : picture
  return `data:image/jpeg;base64,${small.toJPEG(80).toString('base64')}`
}
