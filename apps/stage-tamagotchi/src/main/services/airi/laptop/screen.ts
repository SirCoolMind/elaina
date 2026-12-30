import type { NativeImage } from 'electron'
import type { InferOutput } from 'valibot'

import type { laptopTools } from '../../../../shared/eventa/laptop'
import type { OpenWindow } from './windows'

import { pid } from 'node:process'

import { desktopCapturer, nativeImage, screen } from 'electron'
import { uniq } from 'es-toolkit'

import { findActiveWindow, findAppWindow, readWindows } from './windows'

/**
 * A picture for the model and the user. The title names the app of a window, and it is empty for the whole screen.
 * `sharp` has the full size in the mode read, for the text reader. Nothing stores it.
 */
interface Capture { image: string, sharp: NativeImage, title: string, note: string }

/** Most text on the screen stays readable at this width. A local vision model needs much longer for a larger picture. */
const MAX_WIDTH = 1280

function toSmallJpeg(picture: NativeImage): string {
  const small = picture.getSize().width > MAX_WIDTH ? picture.resize({ width: MAX_WIDTH }) : picture
  return `data:image/jpeg;base64,${small.toJPEG(80).toString('base64')}`
}

/** Takes the picture that the model asked for. This module writes no file. */
export async function capture({ view, app, mode }: InferOutput<typeof laptopTools.look_at_screen.schema>): Promise<Capture> {
  if (view === 'screen')
    return captureScreen(mode === 'read')
  if (view === 'app' && !app?.trim())
    throw new Error('Give the name of the app.')

  const choose = (windows: OpenWindow[]) => view === 'app' ? findAppWindow(windows, app ?? '') : findActiveWindow(windows, pid)
  const listed = readWindows()
  // Electron stretches a window to the size that it gets here, and stretched text is hard to read. So the text reader
  // needs the real size of the window. A description does not, and then both steps run at once.
  const wanted = mode === 'read' ? choose(await listed) : undefined
  const thumbnailSize = wanted?.width && wanted.height ? { width: wanted.width, height: wanted.height } : { width: MAX_WIDTH, height: MAX_WIDTH }
  // Electron takes a picture of every window and cannot take only one. The others are dropped here at once.
  const [windows, sources] = await Promise.all([listed, desktopCapturer.getSources({ types: ['window'], thumbnailSize })])
  const pictures = new Map(sources.map(source => [source.id.split(':')[1], source.thumbnail]))
  const open = windows.filter(({ handle }) => pictures.has(handle))
  const window = choose(open)
  if (!window) {
    const names = uniq(open.filter(entry => entry.pid !== pid).map(entry => entry.app || entry.process)).join(', ')
    throw new Error(`${view === 'app' ? `There is no open window of ${app}. It can be minimized or closed.` : 'No window is open.'}${names && ` Apps with an open window: ${names}.`}`)
  }
  const picture = pictures.get(window.handle)
  if (!picture || picture.isEmpty())
    throw new Error('Windows gave no picture of this window.')
  const title = window.app || window.process
  return {
    image: toSmallJpeg(picture),
    sharp: picture,
    title,
    note: `Only the window "${window.title.slice(0, 120)}" of ${title} now, not the rest of the screen.`,
  }
}

/** Takes a picture of the display where the mouse is. */
async function captureScreen(full: boolean): Promise<Capture> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const width = Math.min(full ? Infinity : MAX_WIDTH, Math.round(display.size.width * display.scaleFactor))
  const height = Math.round(width * display.size.height / display.size.width)
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } })
  const source = sources.find(entry => entry.display_id === String(display.id)) ?? sources[0]
  if (!source || source.thumbnail.isEmpty())
    throw new Error('Windows gave no picture of the screen.')
  return {
    image: toSmallJpeg(source.thumbnail),
    sharp: source.thumbnail,
    title: '',
    note: `The screen of the user now. Your own character window can be in the picture.`,
  }
}

/** Makes a picture of a web page small enough for the chat history. Anything that is not a picture gives nothing. */
export function shrinkPicture(url: string): string | undefined {
  const picture = nativeImage.createFromDataURL(url)
  if (picture.isEmpty())
    return undefined
  return toSmallJpeg(picture)
}
