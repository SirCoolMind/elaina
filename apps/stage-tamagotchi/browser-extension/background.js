// The browser loads this file without a build, so the import needs the extension.
// eslint-disable-next-line no-restricted-syntax
import { describeControl, findMedia, hideBorder, readPage, saveBlob, scrollPage, showBorder, useControl } from './page.js'

/* global chrome */

/** The Elaina app listens here, only for this computer and only for the ID of this extension. */
const APP_URL = 'ws://127.0.0.1:6148'
/** True in the browser of Elaina, where the app writes this manifest. There she can use each tab. */
const own = chrome.runtime.getManifest().host_permissions !== undefined
const PAGE_TIMEOUT_MS = 15_000
/** A tab that comes to the front needs this long to draw. */
const DRAW_MS = 400
const DOWNLOAD_TIMEOUT_MS = 120_000
/** The border stays this long after a command, because the character thinks between two commands. */
const BORDER_MS = 8_000
const ALL_WEBSITES = { origins: ['<all_urls>'] }
const READING = 'Elaina is reading this page'
const USING = 'Elaina is using this page'
/** What the border says while a command runs. */
const borders = { page: READING, media: READING, scroll: USING, use: USING }

let socket

/**
 * True while the character can use each tab. In the browser of the user, the button turns it on and off, and the
 * browser itself asks for the permission one time.
 */
async function usesEverything() {
  return own || ((await chrome.storage.local.get('everything')).everything === true && await chrome.permissions.contains(ALL_WEBSITES))
}

// Without the permission for all websites, the user gives access to one tab with the button. The permission `activeTab` ends when the tab goes to another site.
async function readShares() {
  const { shares = {} } = await chrome.storage.session.get('shares')
  return shares
}

function isWebsite(url) {
  return /^https?:/.test(url ?? '')
}

async function writeShare(tabId, origin) {
  const shares = await readShares()
  if (origin)
    shares[tabId] = origin
  else
    delete shares[tabId]
  await chrome.storage.session.set({ shares })
  await showState(tabId, origin ? 'ON' : '')
  if (Object.keys(shares).length === 0 && !await usesEverything()) {
    await chrome.alarms.clear('connect')
    socket?.close()
  }
}

/** Turns the access to all tabs on or off, and shows it on the button of each tab. */
async function setEverything(everything) {
  await chrome.storage.local.set({ everything })
  await chrome.storage.session.remove('shares')
  if (everything) {
    // Connects again after a restart of the app.
    await chrome.alarms.create('connect', { periodInMinutes: 0.5 })
    await connect()
  }
  else {
    await chrome.alarms.clear('connect')
    socket?.close()
  }
  await showEverything()
}

async function showEverything() {
  if (own)
    return
  const everything = await usesEverything()
  await Promise.all([
    chrome.action.setBadgeText({ text: everything ? 'ON' : '' }),
    chrome.action.setBadgeBackgroundColor({ color: '#0891b2' }),
    chrome.action.setTitle({ title: everything ? 'Elaina can use all tabs of this browser. Click to stop.' : 'Let Elaina use this browser' }),
  ])
}

async function showState(tabId, text) {
  const title = { 'ON': 'Elaina can see this tab. Click to stop.', '!': 'Start the Elaina app, then click again.', 'NO': 'Elaina cannot use this page. Try a normal website.', '': 'Let Elaina use this browser' }[text]
  await Promise.all([
    chrome.action.setBadgeText({ tabId, text }),
    chrome.action.setBadgeBackgroundColor({ tabId, color: text === 'ON' ? '#0891b2' : '#dc2626' }),
    chrome.action.setTitle({ tabId, title }),
  ]).catch(() => {}) // The tab can be closed.
}

/** Returns a tab that the character can use now. */
async function sharedTab(tabId) {
  if (await usesEverything()) {
    const tab = await chrome.tabs.get(tabId).catch(() => undefined)
    if (!isWebsite(tab?.url))
      throw new Error('This tab has no website.')
    return tab
  }
  const origin = (await readShares())[tabId]
  const tab = origin && await chrome.tabs.get(tabId).catch(() => undefined)
  if (!tab?.url || new URL(tab.url).origin !== origin)
    throw new Error('The user does not share this tab.')
  return tab
}

async function runIn(tabId, func, args = [], frameId) {
  await sharedTab(tabId)
  const target = frameId === undefined ? { tabId, allFrames: true } : { tabId, frameIds: [frameId] }
  return (await chrome.scripting.executeScript({ target, func, args })).filter(({ result }) => result !== null && result !== undefined)
}

/** A page that takes no border, for example a PDF, is still usable. */
async function drawBorder(tabId, label) {
  await runIn(tabId, showBorder, [label, BORDER_MS], 0).catch(() => {})
}

/** Finds the frame and the place of a control from the last reading of the page. */
async function locate(tabId, control) {
  const key = `controls:${tabId}`
  const place = (await chrome.storage.session.get(key))[key]?.[control - 1]
  if (!place)
    throw new Error('There is no such control. Read the page first.')
  return place
}

const commands = {
  async tabs() {
    if (await usesEverything())
      return (await chrome.tabs.query({})).filter(({ url }) => isWebsite(url)).map(({ id, title, url, active }) => ({ id, title, url, front: active }))
    const tabs = await Promise.all(Object.keys(await readShares()).map(id => sharedTab(Number(id)).catch(() => undefined)))
    return tabs.filter(Boolean).map(({ id, title, url, active }) => ({ id, title, url, front: active }))
  },
  async open({ url }) {
    if (!await usesEverything())
      throw new Error('The user did not let you use all tabs of this browser. The user must click the Elaina button in the toolbar and allow it.')
    const [current] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    const tab = own && current && !isWebsite(current.url) ? await chrome.tabs.update(current.id, { url }) : await chrome.tabs.create({ url })
    const deadline = Date.now() + PAGE_TIMEOUT_MS
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 200))
      const { id, title, url, status } = await chrome.tabs.get(tab.id)
      if (status === 'complete' && isWebsite(url))
        return { id, title, url }
    }
    const { id, title, url: reached } = await chrome.tabs.get(tab.id)
    if (!isWebsite(reached))
      throw new Error('The page did not load.')
    return { id, title, url: reached }
  },
  async switch({ tab: tabId }) {
    const tab = await sharedTab(tabId)
    await chrome.tabs.update(tabId, { active: true })
    const { state } = await chrome.windows.get(tab.windowId)
    await chrome.windows.update(tab.windowId, state === 'minimized' ? { state: 'normal' } : { focused: true })
    return { done: 'The tab is in front.' }
  },
  async close({ tab: tabId }) {
    await sharedTab(tabId)
    // The browser of the character ends with its last tab, and then it cannot answer.
    if (own && (await chrome.tabs.query({})).length === 1)
      await chrome.tabs.create({ url: 'about:blank' })
    await chrome.tabs.remove(tabId)
    await new Promise(resolve => setTimeout(resolve, 300))
    // A page with unsaved work asks the user first, and the tab stays until the answer.
    if (await chrome.tabs.get(tabId).catch(() => undefined))
      throw new Error('The page asks the user before it closes.')
    return { done: 'The tab is closed.' }
  },
  async page({ tab }) {
    const frames = await runIn(tab, readPage)
    await chrome.storage.session.set({ [`controls:${tab}`]: frames.flatMap(({ frameId, result }) => result.controls.map((_, index) => ({ frameId, index }))) })
    return { text: frames.map(({ result }) => result.text).filter(Boolean).join('\n\n').slice(0, 16_000), controls: frames.flatMap(({ result }) => result.controls) }
  },
  /** Takes a picture of the visible part of a tab. The browser of the user never changes its tab for this. */
  async picture({ tab: tabId }) {
    const tab = await sharedTab(tabId)
    if (!tab.active && !own)
      throw new Error('The tab is not in front.')
    // A minimized window draws nothing, and the browser then never answers.
    if ((await chrome.windows.get(tab.windowId)).state === 'minimized')
      throw new Error('The window is minimized.')
    if (!tab.active)
      await chrome.tabs.update(tabId, { active: true })
    if (own)
      await new Promise(resolve => setTimeout(resolve, DRAW_MS))
    // The border is for the user at the browser. The picture shows the page without it.
    await runIn(tabId, hideBorder, [], 0).catch(() => {})
    const picture = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 }).finally(() => drawBorder(tabId, READING))
    // The user can change the tab at the same moment. Then the picture can show another page. A page can change its own
    // query, for example a search page.
    const pageOf = ({ url }) => new URL(url).origin + new URL(url).pathname
    const after = await sharedTab(tabId)
    if (!after.active || after.windowId !== tab.windowId || pageOf(after) !== pageOf(tab))
      throw new Error('The tab changed.')
    return { picture }
  },
  async describe({ tab, control }) {
    const { frameId, index } = await locate(tab, control)
    const [answer] = await runIn(tab, describeControl, [index], frameId)
    if (!answer)
      throw new Error('The page changed. Read the page again.')
    return answer.result
  },
  async use({ tab, control, label, text }) {
    const { frameId, index } = await locate(tab, control)
    const [answer] = await runIn(tab, useControl, [index, label, text], frameId)
    return answer?.result ?? { done: 'Clicked, and the page changed.' }
  },
  async scroll({ tab, down }) {
    await runIn(tab, scrollPage, [down], 0)
    return { done: 'Scrolled.' }
  },
  async media({ tab }) {
    return (await runIn(tab, findMedia)).flatMap(({ frameId, result }) => result.map(item => ({ ...item, frameId })))
  },
  async download({ tab, url, frameId }) {
    if (!url.startsWith('blob:')) {
      await sharedTab(tab)
      return await waitForFile(await chrome.downloads.download({ url, conflictAction: 'uniquify', saveAs: false }))
    }
    const startedAfter = new Date().toISOString()
    const answer = (await runIn(tab, saveBlob, [url], frameId))[0]?.result
    if (!answer?.started)
      return answer ?? { error: 'The page did not answer.' }
    for (let attempt = 0; attempt < 20; attempt++) {
      const item = (await chrome.downloads.search({ startedAfter })).find(({ url }) => url.startsWith('blob:'))
      if (item)
        return await waitForFile(item.id)
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    return { error: 'The browser did not start the download.' }
  },
}

async function waitForFile(id) {
  const deadline = Date.now() + DOWNLOAD_TIMEOUT_MS
  while (true) {
    const [item] = await chrome.downloads.search({ id })
    if (!item || item.state === 'interrupted')
      return { error: `The download stopped: ${item?.error ?? 'unknown reason'}.` }
    // The server decides what it sends. A sign-in page or a program is not a recording.
    const isMedia = /^(?:audio|video)\//.test(item.mime) || (/^(?:application\/octet-stream|binary\/octet-stream|application\/ogg|application\/mp4)?$/.test(item.mime) && /\.(?:mp3|m4a|aac|wav|ogg|oga|opus|flac|weba|webm|mp4|m4v|mov)$/i.test(item.filename))
    if (item.state === 'complete') {
      if (isMedia)
        return { file: item.filename, bytes: item.fileSize }
      await chrome.downloads.removeFile(id).catch(() => {})
      return { error: `The website sent ${item.mime || 'an unknown file'}, not audio or video. The file is removed.` }
    }
    if (Date.now() > deadline)
      return { error: 'The download takes long. It continues in the browser.' }
    await new Promise(resolve => setTimeout(resolve, 300))
  }
}

async function connect() {
  if (socket?.readyState === WebSocket.OPEN)
    return true
  const url = own ? (await (await fetch(chrome.runtime.getURL('own.json'))).json()).url : APP_URL
  return new Promise((resolve) => {
    const next = new WebSocket(url)
    next.onopen = () => {
      socket = next
      resolve(true)
    }
    next.onerror = () => resolve(false)
    next.onmessage = async ({ data }) => {
      const { id, command, ...input } = JSON.parse(data)
      // The app sends a message without an ID to keep this script awake.
      if (!id)
        return
      if (borders[command])
        await drawBorder(input.tab, borders[command])
      const answer = await Promise.resolve(input).then(commands[command] ?? (() => Promise.reject(new Error('This version of the extension does not know the command.')))).then(result => ({ id, result }), error => ({ id, error: error.message }))
      if (next.readyState === WebSocket.OPEN)
        next.send(JSON.stringify(answer))
    }
  })
}

chrome.action.onClicked.addListener(async ({ id }) => {
  if (own)
    return
  // The browser asks the user only during the click, so nothing can come before this line. It asks one time.
  if (await chrome.permissions.request(ALL_WEBSITES).catch(() => false))
    return await setEverything(!await usesEverything())
  // The user refused all websites. The click still gives access to this one tab.
  // The tab of the event can lack its address. The browser gives it after the click.
  const tab = await chrome.tabs.get(id)
  if ((await readShares())[tab.id])
    return await writeShare(tab.id)
  if (!isWebsite(tab.url))
    return await showState(tab.id, 'NO')
  if (!await connect())
    return await showState(tab.id, '!')
  await writeShare(tab.id, new URL(tab.url).origin)
  // Connects again after a restart of the app, while the user shares a tab.
  await chrome.alarms.create('connect', { periodInMinutes: 0.5 })
})

chrome.alarms.onAlarm.addListener(() => void connect())
// The user can also change the permission on the extensions page.
chrome.permissions.onRemoved.addListener(async () => {
  if (!own && !await usesEverything())
    await setEverything(false)
})
chrome.runtime.onStartup.addListener(() => void resume())
chrome.runtime.onInstalled.addListener(() => void resume())
chrome.tabs.onRemoved.addListener(async (tabId) => {
  await chrome.storage.session.remove(`controls:${tabId}`)
  if ((await readShares())[tabId])
    await writeShare(tabId)
})
chrome.tabs.onUpdated.addListener(async (tabId, { status }) => {
  if (own || status !== 'complete' || !(await readShares())[tabId])
    return
  // The browser removes the badge when a page loads.
  await sharedTab(tabId).then(() => showState(tabId, 'ON'), () => writeShare(tabId))
})

/** Connects again after a start of the browser or an update of the extension. */
async function resume() {
  if (!own && await usesEverything())
    await setEverything(true)
}

if (own) {
  void chrome.action.setTitle({ title: 'This is the browser of Elaina. She can use each tab here.' })
  void connect()
  void chrome.alarms.create('connect', { periodInMinutes: 0.5 })
}
