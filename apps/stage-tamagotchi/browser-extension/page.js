/* eslint-disable unicorn/prefer-dom-node-text-content -- `innerText` leaves out the text that the page hides from the user. */
/**
 * Functions that run inside a shared page. The browser sends the source of each function to the page,
 * so a function cannot use anything from outside its own body.
 */

/** Reads the visible text and numbers the controls. The page keeps the controls for {@link describeControl} and {@link useControl}. */
export function readPage() {
  const native = 'a[href], button, input, select, textarea, summary, audio, video, [contenteditable="true"]'
  const roles = ['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'checkbox', 'radio', 'switch', 'option', 'treeitem', 'combobox', 'textbox', 'slider']
  const selector = [native, ...roles.map(role => `[role="${role}"]`), '[onclick]', '[tabindex]:not([tabindex^="-"])'].join(', ')
  const controls = []
  const limit = 300
  const isVisible = (element) => {
    const box = element.getBoundingClientRect()
    return box.width > 0 && box.height > 0 && element.checkVisibility({ visibilityProperty: true })
  }
  // Many websites build a button from a plain element, and only the hand cursor shows it. The children inherit that
  // cursor, so only the outer element counts. A hand over half of the window, or over a row of equal parts, is an area
  // with smaller controls. A click on a part also reaches the area, so the smaller controls are always safe.
  const looksClickable = (element) => {
    if (getComputedStyle(element).cursor !== 'pointer')
      return false
    const parts = new Map()
    for (const child of element.children) {
      const look = `${child.tagName} ${child.getAttribute('class') ?? ''}`
      parts.set(look, (parts.get(look) ?? 0) + 1)
    }
    if (Math.max(0, ...parts.values()) >= 3)
      return false
    const { width, height } = element.getBoundingClientRect()
    return width * height < innerWidth * innerHeight / 2 && isVisible(element)
  }
  const collect = (parent, inside) => {
    for (const element of parent.children) {
      if (controls.length >= limit)
        return
      const isControl = element.matches(selector)
        ? element.type !== 'hidden' && (element.matches('audio, video') || isVisible(element))
        : !inside && looksClickable(element)
      if (isControl)
        controls.push(element)
      if (element.shadowRoot)
        collect(element.shadowRoot, inside || isControl)
      collect(element, inside || isControl)
    }
  }
  collect(document, false)

  const describe = (element) => {
    const tag = element.tagName.toLowerCase()
    const type = (element.getAttribute('type') ?? '').toLowerCase()
    const names = [element.getAttribute('aria-label'), element.labels?.[0]?.innerText, tag === 'select' ? '' : element.innerText, element.getAttribute('title'), element.getAttribute('placeholder'), element.getAttribute('alt'), element.querySelector('img[alt]:not([alt=""])')?.alt, ['submit', 'button', 'reset'].includes(type) ? element.value : '', element.getAttribute('name')]
    const hints = `${element.getAttribute('autocomplete') ?? ''} ${element.getAttribute('name') ?? ''} ${element.id}`.toLowerCase()
    return {
      label: (names.find(name => name?.trim()) ?? '').trim().replaceAll(/\s+/g, ' ').slice(0, 100),
      kind: element.isContentEditable ? 'text box' : tag === 'input' ? `input ${type || 'text'}` : element.getAttribute('role') || (element.matches('a, button, select, textarea, summary, audio, video') ? tag : 'clickable'),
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
  element.scrollIntoView({ block: 'center', behavior: 'instant' })

  if (text === null) {
    if (element.matches('audio, video')) {
      if (!element.paused) {
        element.pause()
        return { done: 'It is paused now.' }
      }
      // A browser can refuse to play a sound before the user clicked something on the page.
      return await element.play().then(() => ({ done: 'It plays now.' }), () => ({ error: 'The browser did not let it play. The user must press play.' }))
    }
    // A plain element can listen on one of its parts, so the click goes to the part in its middle, as a real click does.
    const box = element.getBoundingClientRect()
    const place = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }
    const middle = page.describe(element).kind === 'clickable' ? element.getRootNode().elementFromPoint(place.clientX, place.clientY) : null
    const target = middle && element.contains(middle) ? middle : element
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup'])
      target.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, composed: true, ...place }))
    if (target instanceof HTMLElement)
      target.click()
    else
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, ...place }))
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

/**
 * Draws a border around the page, so the user sees which page the character uses. It ends after `ms`.
 *
 * The page cannot click it, and its closed shadow root keeps it out of the text of the page.
 */
export function showBorder(label, ms) {
  if (!(document.documentElement instanceof HTMLElement))
    return
  let border = globalThis.elainaBorder
  if (!border?.host.isConnected) {
    const host = document.createElement('elaina-border')
    host.setAttribute('aria-hidden', 'true')
    host.style.cssText = 'all: initial !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; pointer-events: none !important; opacity: 0; transition: opacity 250ms linear !important'
    const glow = document.createElement('div')
    glow.style.cssText = 'position: absolute; inset: 0; box-shadow: inset 0 0 0 3px #f97316, inset 0 0 28px 4px rgb(249 115 22 / 60%)'
    const text = document.createElement('div')
    text.style.cssText = 'position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%); padding: 6px 14px; border-radius: 999px; background: #f97316; color: #1c1917; font: 600 13px/1.4 system-ui, sans-serif; white-space: nowrap'
    host.attachShadow({ mode: 'closed' }).append(glow, text)
    document.documentElement.append(host)
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      glow.animate({ opacity: [1, 0.6, 1] }, { duration: 2400, iterations: Infinity, easing: 'ease-in-out' })
    border = globalThis.elainaBorder = { host, text }
    // The browser needs a first value to fade from.
    void getComputedStyle(host).opacity
  }
  border.text.textContent = label
  border.host.style.opacity = '1'
  clearTimeout(border.timer)
  border.timer = setTimeout(() => {
    border.host.style.opacity = '0'
    border.timer = setTimeout(() => border.host.remove(), 300)
  }, ms)
}

/** Removes the border, and waits until the page is drawn without it. */
export async function hideBorder() {
  const border = globalThis.elainaBorder
  if (!border?.host.isConnected)
    return
  clearTimeout(border.timer)
  border.host.remove()
  // A page in the background draws no frame, so the wait also has an end.
  await Promise.race([
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    new Promise(resolve => setTimeout(resolve, 200)),
  ])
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
