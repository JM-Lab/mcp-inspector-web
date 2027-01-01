/*
 * A tool's screen that asks to open a link (MCP Apps, ui/open-link): the person is asked in a box above the screen, and only a press
 * on Open opens it. The screen decides when it asks, and can guess where the box comes up, so a press that was already on its way
 * when the box appeared, moved or came back into sight does not count.
 *   linkAsks(opts) → { ask(url) → Promise, end(forGood) }   the questions of one opening of a screen (see below)
 *   shownAddress(url)   an address that is not opened, as it is written in a line: no name or password, no hidden characters, cut short
 *   inLine(text, most)  any text of a server's or a screen's, as it goes into a line: no hidden characters, cut short
 */
import { focusedAt, h, iconButton, onKeyboardTaken } from './dom.js'
import { lineIcon } from './icons.js'
import { addressLines, showHost } from './asks.js'
import { addressToOpen, fillWords } from './lib.js'
import { guardPresses } from './press-guard.js'

/* Declined this many times in a row, the screen is not asked about again. */
export const MOST_DECLINED = 3
/* A blocked address is read out unless another came less than this before it, about as long as reading one takes: a screen can send them without end. */
const RIGHT_AFTER = 5000
const MOST_SHOWN = 200

/* What shows nothing or turns the text after it around: control characters, line breaks, all that Unicode says to ignore, and two blank symbols. */
const UNSEEN = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\u{1d159}]/gu
const cut = (text, most) => (text.length > most ? text.slice(0, most) + '…' : text)
/* A text that shows nothing at all is written by its codes, so that it is seen to be there. */
const byCodes = (text) => '"' + [...text].map((char) => '\\u{' + char.codePointAt(0).toString(16) + '}').join('') + '"'

export function inLine(text, most) {
  const given = String(text)
  const shown = given.replace(UNSEEN, '')
  return cut(shown.trim() ? shown : byCodes(given.slice(0, most)), most)
}

export function shownAddress(url) {
  let text = String(url)
  try {
    const parsed = new URL(text)
    parsed.username = ''
    parsed.password = ''
    text = parsed.href
    if (parsed.host) return inLine(text, MOST_SHOWN)
  } catch (error) {
    text = text.replace(UNSEEN, '').trim()
  }
  /* No address, or another one inside it (blob:, view-source:): a name and password are what stands before an @. */
  return inLine(text.replace(/(\/\/|\\\\)[^/\\?#]*@/g, '$1').replace(/^((?:https?|wss?|ftp):[/\\]*)[^/\\?#]*@/i, '$1'), MOST_SHOWN)
}

/*
 * linkAsks({ ui, slot, holder, connected, tell, focus })
 *   slot        where the question goes, above the screen (a live region, so it is read out)
 *   holder      what the screen's frame is in: dimmed and out of reach of pointer and keyboard while the question is open
 *   connected   () → what stands for the connection the screen runs on: another value means that one is gone
 *   tell        (lead, text, quiet) → a warning line under the screen; quiet: not read out
 *   focus       () → gives the screen the keyboard
 * ask(url) resolves with 'opened', or with why not: 'declined', 'blocked' (an address that is not opened), 'asking' (another question
 * is open), 'stopped' (declined too often in a row) or 'gone' (the screen, its pane or its connection went away first).
 * end() takes an open question away: the screen started over. end(true): it is closing, and asks nothing more.
 */
export function linkAsks({ ui, slot, holder, connected, tell, focus }) {
  let open = null
  let over = false
  let declined = 0
  let blockedAt = -Infinity
  const tellStopped = () =>
    tell(
      () => ui.appLinkStopped,
      () => ui.appLinkStoppedWhy,
    )
  const tellBlocked = (url) => {
    const now = performance.now()
    tell(
      () => ui.appLinkBlocked,
      () => fillWords(ui.appLinkOnlyHttps, { v: shownAddress(url) }),
      now - blockedAt < RIGHT_AFTER,
    )
    blockedAt = now
  }

  function question(address) {
    return new Promise((resolve) => {
      const connection = connected()
      const frame = holder.querySelector('iframe')
      const done = (answer) => {
        if (open !== done) return
        open = null
        presses.end()
        leaveKeyboard()
        const hadFocus = box.contains(focusedAt(box))
        box.remove()
        holder.inert = false
        holder.classList.remove('is-asked')
        /* The keyboard goes back to the screen that asked, not to the top of the page. */
        if (hadFocus && frame && frame.isConnected) focus()
        resolve(answer)
      }

      const link = h(
        'a',
        { class: 'mcpi-run mcpi-ask-open', href: address.href, target: '_blank', rel: 'noopener noreferrer' },
        lineIcon('external', 15),
        h('span', { text: () => ui.btnOpen }),
      )
      const decline = iconButton('ban', () => ui.btnDecline, {
        class: 'mcpi-btn',
        onclick: () => {
          declined++
          done('declined')
          if (declined >= MOST_DECLINED) tellStopped()
        },
      })
      const box = h(
        'div',
        { class: 'mcpi-ask', role: 'group', 'aria-label': () => ui.appAsk, tabindex: '-1' },
        h('div', { class: 'mcpi-ask-head' }, h('p', { class: 'mcpi-label', text: () => ui.appAsk })),
        h('p', { class: 'mcpi-ask-msg', text: () => ui.appAskLink }),
        addressLines(address, ui),
        h('p', { class: 'mcpi-hint is-shown mcpi-ask-note', text: () => ui.appAskLinkNote }),
        h('div', { class: 'mcpi-actions' }, link, decline),
      )

      /*
       * inert keeps the pointer from the frame, not the keyboard: a screen that was pressed once can still take it with a focus() of its
       * own. It goes back to where the person was, or Decline could not be reached by keys while a screen takes it again and again, and to
       * the box when that was nowhere.
       */
      const leaveKeyboard = onKeyboardTaken((from) => {
        if (open === done && frame && focusedAt(frame) === frame) (from || box).focus({ preventScroll: true })
      })

      /* Its pane was put away (another tool or tab), drawn again or removed, or the connection it would answer on is gone. */
      const presses = guardPresses(link, {
        box,
        gone: () => !link.getClientRects().length || connected() !== connection,
        onGone: () => done('gone'),
        act() {
          declined = 0
          done('opened')
        },
      })

      open = done
      /* A frame out of reach loses the keyboard. The box takes it, not Open, where a key meant for the screen would open the link. */
      const screenHadFocus = frame && focusedAt(frame) === frame
      holder.inert = true
      holder.classList.add('is-asked')
      slot.append(box)
      showHost(box)
      if (screenHadFocus) box.focus({ preventScroll: true })
      box.scrollIntoView({ block: 'nearest' })
      presses.begin()
    })
  }

  return {
    async ask(url) {
      if (over) return 'gone'
      if (open) return 'asking'
      if (declined >= MOST_DECLINED) {
        tellStopped()
        return 'stopped'
      }
      const address = addressToOpen(url)
      if (address.openable) return question(address)
      tellBlocked(url)
      return 'blocked'
    },
    end(forGood = false) {
      over = over || forGood
      if (open) open('gone')
    },
  }
}
