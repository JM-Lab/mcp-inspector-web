/*
 * A button that shows a hidden value only while it is held, by a mouse, a finger or a key.
 *   holdToShow(button, { show(), hide() })
 *     show()   puts the value on the page. hide() takes it off again, once for each show(), however the hold ends
 * The value may push the button away: a pointer holds it for as long as it stays where the button was pressed. Whatever is copied
 * meanwhile is HIDE, as in everything copied. Draw the button only where there is a value to show. It has no words and no classes of its own, so debug.js, which
 * stands alone, can use it too.
 */
import { HIDE } from './trace.js'

/* What stands on the page for a value that the button shows. */
export const DOTS = '•••'

/* How far from that place a pointer may stray, in pixels. A finger is never still, and Chrome presses a button for one that lands up to 16px beside it. */
const SLACK = 16

export function holdToShow(button, { show, hide }) {
  let held = null

  function letGo() {
    if (!held) return
    held.abort()
    held = null
    hide()
  }

  /* Shows the value, unless it is held in another way already. Returns the signal of the hold, for the listeners that go with it. */
  function press() {
    if (held) return held.signal
    held = new AbortController()
    const { signal } = held
    const removal = new MutationObserver(() => button.isConnected || letGo())
    signal.addEventListener('abort', () => removal.disconnect())
    /* Each root on the way up: a page may have the inspector in a shadow tree, and take away the element that holds it. */
    for (let root = button.getRootNode(); root; root = root.host && root.host.getRootNode()) removal.observe(root, { childList: true, subtree: true })
    /* Ahead of the page's own listeners and instead of them: a site that adds a line to what is copied takes the words from the selection. */
    const hiddenOnly = (event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      event.clipboardData.clearData()
      event.clipboardData.setData('text/plain', HIDE)
    }
    window.addEventListener('copy', hiddenOnly, { capture: true, signal })
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && letGo(), { signal })
    /* Safari does not focus a button that is pressed, so only the window hears that another one came to the front. */
    window.addEventListener('blur', letGo, { signal })
    button.addEventListener('blur', letGo, { signal })
    show()
    return signal
  }

  /* A long press on a phone would select the words around the button, or open a menu over the value. */
  for (const [property, value] of [
    ['-webkit-user-select', 'none'],
    ['user-select', 'none'],
    ['touch-action', 'manipulation'],
    ['-webkit-touch-callout', 'none'],
  ])
    button.style.setProperty(property, value)
  button.addEventListener('contextmenu', (event) => event.preventDefault())

  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    const { left, right, top, bottom } = button.getBoundingClientRect()
    const isOff = ({ clientX, clientY }) => clientX < left - SLACK || clientX > right + SLACK || clientY < top - SLACK || clientY > bottom + SLACK
    /* Else the pointer would leave the button when the button leaves it. A press made by a script has no pointer to keep. */
    if (event.isTrusted) button.setPointerCapture(event.pointerId)
    const signal = press()
    /* A move with nothing pressed: it was let go where the page did not hear it, over a dialog of the browser for one. */
    button.addEventListener('pointermove', (move) => (isOff(move) || !(move.buttons & 1)) && letGo(), { signal })
    for (const eventName of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(eventName, letGo, { signal })
  })
  button.addEventListener('keydown', (event) => {
    if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) button.addEventListener('keyup', letGo, { signal: press() })
  })
}
