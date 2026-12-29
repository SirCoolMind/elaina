/* eslint-disable unicorn/prefer-dom-node-text-content -- `innerText` leaves out the text that the page hides from the user. */
/**
 * Functions that run inside a shared page. The browser sends the source of each function to the page,
 * so a function cannot use anything from outside its own body.
 */

/** Reads the visible text and numbers the controls. The page keeps the controls for {@link describeControl} and {@link useControl}. */
export function readPage() {
  const selector = 'a[href], button, input, select, textarea, summary, audio, video, [contenteditable="true"], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="option"]'
  const controls = []
  const collect = (root) => {
    for (const element of root.querySelectorAll('*')) {
      if (element.shadowRoot)
        collect(element.shadowRoot)
      const box = element.matches(selector) && element.getBoundingClientRect()
      const visible = box && ((box.width > 0 && box.height > 0 && element.checkVisibility({ visibilityProperty: true })) || element.matches('audio, video'))
      if (visible && element.type !== 'hidden' && controls.length < 150)
        controls.push(element)
    }
  }
  collect(document)

  const describe = (element) => {
    const tag = element.tagName.toLowerCase()
    const type = (element.getAttribute('type') ?? '').toLowerCase()
    const names = [element.getAttribute('aria-label'), element.labels?.[0]?.innerText, tag === 'select' ? '' : element.innerText, element.getAttribute('title'), element.getAttribute('placeholder'), element.getAttribute('alt'), ['submit', 'button', 'reset'].includes(type) ? element.value : '', element.getAttribute('name')]
    const hints = `${element.getAttribute('autocomplete') ?? ''} ${element.getAttribute('name') ?? ''} ${element.id}`.toLowerCase()
    return {
      label: (names.find(name => name?.trim()) ?? '').trim().replaceAll(/\s+/g, ' ').slice(0, 100),
      kind: element.isContentEditable ? 'text box' : tag === 'input' ? `input ${type || 'text'}` : element.getAttribute('role') || tag,
      link: tag === 'a' && element.origin !== 'null' ? element.origin + element.pathname : null,
      expands: element.hasAttribute('aria-expanded') || tag === 'summary',
      submits: Boolean(element.form) && (type === 'submit' || (tag === 'button' && type !== 'button' && type !== 'reset')),
      secret: ['password', 'file'].includes(type) || /password|passwd|cc-|card-?num|cvv|cvc|one-time|otp|\bpin\b|security-?code/.test(hints),
    }
  }
  globalThis.elainaPage = { controls, describe }
  return { text: (document.body?.innerText ?? '').replaceAll(/\n{3,}/g, '\n\n').slice(0, 12_000), controls: controls.map(describe) }
}

/** Describes one control again, because a page can change after the reading. */
export function describeControl(index) {
  const page = globalThis.elainaPage
  const element = page?.controls[index]
  return element?.isConnected ? page.describe(element) : null
}

/** Clicks or fills one control, only while it still has the label that the user or the app accepted. */
export async function useControl(index, label, text) {
  const page = globalThis.elainaPage
  const element = page?.controls[index]
  if (!element?.isConnected || page.describe(element).label !== label)
    return { error: 'The page changed. Read the page again.' }
  if (element.disabled)
    return { error: 'This control is off now.' }
  element.scrollIntoView({ block: 'center' })

  if (text === null) {
    if (element.matches('audio, video')) {
      if (!element.paused) {
        element.pause()
        return { done: 'It is paused now.' }
      }
      // A browser can refuse to play a sound before the user clicked something on the page.
      return await element.play().then(() => ({ done: 'It plays now.' }), () => ({ error: 'The browser did not let it play. The user must press play.' }))
    }
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup'])
      element.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, composed: true }))
    element.click()
    return { done: 'Clicked.' }
  }

  if (page.describe(element).secret)
    return { error: 'The user must fill this field.' }
  element.focus()
  if (element.isContentEditable) {
    document.getSelection()?.selectAllChildren(element)
    document.execCommand('insertText', false, text)
    return { done: 'Typed.' }
  }
  if (element.tagName === 'SELECT') {
    const option = [...element.options].find(option => option.text.trim().toLowerCase() === text.trim().toLowerCase())
    if (!option)
      return { error: `Choose one of: ${[...element.options].map(option => option.text.trim()).slice(0, 30).join(', ')}` }
    element.value = option.value
  }
  else if (element.matches('input, textarea')) {
    // Frameworks replace the setter of the element, and they miss a value that does not go through the original setter.
    const prototype = element.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, text)
  }
  else {
    return { error: 'This control takes no text.' }
  }
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
  return { done: 'Typed.' }
}

export function scrollPage(down) {
  window.scrollBy({ top: (down ? 0.8 : -0.8) * window.innerHeight })
}

/** Finds the audio and video files that the page shows or that it loaded before. */
export function findMedia() {
  const found = new Map()
  const add = (url, kind, seconds) => {
    if (/^(?:https?|blob):/.test(url) && !found.has(url))
      found.set(url, { url, kind, seconds: Number.isFinite(seconds) ? Math.round(seconds) : null })
  }
  for (const element of document.querySelectorAll('audio, video')) {
    for (const url of [element.currentSrc, element.src, ...[...element.querySelectorAll('source')].map(source => source.src)])
      add(url, element.tagName.toLowerCase(), element.duration)
  }
  const extension = /\.(?:mp3|m4a|aac|wav|ogg|oga|opus|flac|weba|webm|mp4|m4v|mov)$/i
  for (const link of document.querySelectorAll('a[href]')) {
    if (extension.test(link.pathname))
      add(link.href, 'link', null)
  }
  for (const entry of performance.getEntriesByType('resource')) {
    if (['audio', 'video'].includes(entry.initiatorType) || /^(?:audio|video)\//.test(entry.contentType ?? '') || extension.test(new URL(entry.name).pathname))
      add(entry.name, 'loaded file', null)
  }
  return [...found.values()].slice(0, 40)
}

/** Saves a file that exists only in the memory of the page. */
export async function saveBlob(url) {
  // A live stream also has a blob address, but it has no file behind it. The fetch fails then.
  const blob = await fetch(url).then(response => response.blob()).catch(() => null)
  if (!blob?.size)
    return { error: 'The page plays a stream, and there is no file to save.' }
  if (!/^(?:audio|video)\//.test(blob.type))
    return { error: 'This is not an audio or video file.' }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `recording.${blob.type.split('/')[1].split(';')[0].replace('mpeg', 'mp3').replace('x-wav', 'wav')}`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  return { started: true }
}
