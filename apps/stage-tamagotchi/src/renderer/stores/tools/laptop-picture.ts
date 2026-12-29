import type { LaptopToolResult } from '../../../shared/eventa/laptop'

import { decodeBase64 } from '@moeru/std/base64'
import { storeChatAsset } from '@proj-airi/stage-ui/libs/chat-assets'
import { array, looseObject, optional, parseJson, pipe, regex, safeParse, strictObject, string } from 'valibot'

// The app writes this part as its own part of the result. A web page can only write text inside another part.
const pictureSchema = pipe(string(), parseJson(), strictObject({
  shown: string(),
  title: string(),
  picture: pipe(string(), regex(/^airi-asset:[0-9a-f]{64}$/)),
}))
const partsSchema = array(looseObject({ type: string(), text: optional(string()) }))

/** Stores the picture with the chat and returns the part of the tool result that names it. The model gets no picture from it. */
export async function storeLaptopPicture({ url, title }: NonNullable<LaptopToolResult['picture']>, sessionId: string) {
  const picture = await storeChatAsset(decodeBase64(url.slice(url.indexOf(',') + 1)), 'image/jpeg', sessionId)
  return { type: 'text' as const, text: JSON.stringify({ shown: 'The user sees this picture with your reply.', title, picture }) }
}

/** Reads the picture of a stored tool result, and the texts that the model got. Other results give nothing. */
export function readLaptopPicture(result: unknown) {
  const parts = safeParse(partsSchema, result)
  if (!parts.success)
    return undefined
  const last = safeParse(pictureSchema, parts.output.at(-1)?.text)
  if (!last.success)
    return undefined
  const { picture, title } = last.output
  return { picture, title, texts: parts.output.slice(0, -1).flatMap(part => part.text ?? []) }
}
