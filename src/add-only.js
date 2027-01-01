/*
 * Adding a server to an AI app without trying it here: a browser opens only the servers that allow its page (CORS), and an AI app,
 * which is no browser, is not held by that. What the page needs to know and to draw for it.
 *   blockedByBrowser(connection) → boolean
 *     Connecting failed because the browser kept this page from the server's answer, though the server is there (the trace's reach
 *     'cors' on the request that failed). Not a server that asks for a sign-in or does not answer, and not an address on this computer,
 *     which an AI app elsewhere could not reach either.
 *   addOnlyNote(ui, url, onTry) → element
 *     What a link that only adds (&add) leaves at the top of the page: the address that was not connected, and the button that tries
 *     it here. Nothing is asked of the server before that press.
 */
import { judge } from './trace.js'
import { isLoopbackAddress } from './address.js'
import { h, iconButton } from './dom.js'
import { fillWords } from './lib.js'

export function blockedByBrowser(connection) {
  if (!connection || connection.state !== 'failed' || connection.needAuth || isLoopbackAddress(connection.server.url)) return false
  const { events } = connection.trace
  const { failure } = judge(events)
  const failed = failure && events.find((event) => event.seq === failure.seq)
  return !!failed && failed.kind === 'mcp' && failed.reach === 'cors'
}

export function addOnlyNote(ui, url, onTry) {
  return h(
    'p',
    { class: 'mcpi-auth-note mcpi-notice mcpi-hold is-caution', role: 'alert' },
    h('span', { text: () => fillWords(ui.addedOnly, { v: url }) + ' ' }),
    iconButton('plug', () => ui.tryHere, { class: 'mcpi-btn', onclick: onTry }),
  )
}
