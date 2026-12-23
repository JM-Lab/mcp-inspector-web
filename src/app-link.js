/*
 * A tool's screen that asks to open a link (MCP Apps, ui/open-link): the person is asked in a box above the screen, and only a press
 * on Open opens it. The screen decides when it asks, and can guess where the box comes up, so a press that was already on its way
 * when the box appeared, moved or came back into sight does not count.
 *   linkAsks(opts) → { ask(url) → Promise, end(forGood) }   the questions of one opening of a screen (see below)
 *   pressGuard({ wait, most, now }) → { ready(at), hold(), restart() }   whether a press counts yet, and starting the wait again
 *   shownAddress(url)   an address that is not opened, as it is written in a line: no name or password, no hidden characters, cut short
 *   inLine(text, most)  any text of a server's or a screen's, as it goes into a line: no hidden characters, cut short
 */
import { h, iconButton } from './dom.js'
import { lineIcon } from './icons.js'
import { addressLines, showHost } from './asks.js'
import { addressToOpen, fillWords } from './lib.js'

/* As long as browsers hold back the buttons of their own prompts, and as many times over (Firefox: 500 ms, 20 times). */
const WAIT = 500
const MOST_HELD = 20 * WAIT
/* The gap between Open and Decline: a box that shifts no farther than this puts Open under no pointer that was not beside it. */
const SMALL_MOVE = 8
/* Declined this many times in a row, the screen is not asked about again. */
export const MOST_DECLINED = 3
/* A blocked address is read out unless another came less than this before it, about as long as reading one takes: a screen can send them without end. */
const RIGHT_AFTER = 5000
const MOST_SHOWN = 200

/*
 * hold() starts the wait again, and what it adds is counted, so a box that shakes without end, or is pressed so, can still be answered.
 * restart() is a wait from the beginning, whatever was held before.
 */
export function pressGuard({ wait = WAIT, most = MOST_HELD, now = () => performance.now() } = {}) {
  let readyAt = 0
  let left = 0
  const guard = {
    ready: (at = now()) => at >= readyAt,
    hold() {
      const from = Math.max(readyAt, now())
      const more = Math.min(now() + wait - from, left)
      left -= more
      readyAt = from + more
    },
    restart() {
      readyAt = now() + wait
      left = most
    },
  }
  guard.restart()
  return guard
}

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
 * linkAsks({ ui, slot, holder, connected, tell })
 *   slot        where the question goes, above the screen (a live region, so it is read out)
 *   holder      what the screen's frame is in: dimmed and out of reach of pointer and keyboard while the question is open
 *   connected   () → what stands for the connection the screen runs on: another value means that one is gone
 *   tell        (lead, text, quiet) → a warning line under the screen; quiet: not read out
 * ask(url) resolves with 'opened', or with why not: 'declined', 'blocked' (an address that is not opened), 'asking' (another question
 * is open), 'stopped' (declined too often in a row) or 'gone' (the screen, its pane or its connection went away first).
 * end() takes an open question away: the screen started over. end(true): it is closing, and asks nothing more.
 */
export function linkAsks({ ui, slot, holder, connected, tell }) {
  let open = null
  let over = false
  let declined = 0
  let blockedAt = -Infinity
  const tellStopped = () => tell(ui.appLinkStopped, ui.appLinkStoppedWhy)
  const tellBlocked = (url) => {
    const now = performance.now()
    tell(ui.appLinkBlocked, fillWords(ui.appLinkOnlyHttps, { v: shownAddress(url) }), now - blockedAt < RIGHT_AFTER)
    blockedAt = now
  }

  function question(address) {
    return new Promise((resolve) => {
      const connection = connected()
      const frame = holder.querySelector('iframe')
      const guard = pressGuard()
      let pressedEarly = false
      let watching = 0
      /* When Open got the keyboard, when it was last looked at, where it was last held for, and where its last whole wait began. */
      let focusedAt = 0
      let seenAt = -Infinity
      let place = null
      let settled = null

      const done = (answer) => {
        if (open !== done) return
        open = null
        cancelAnimationFrame(watching)
        const hadFocus = box.contains(document.activeElement)
        box.remove()
        holder.inert = false
        holder.classList.remove('is-asked')
        /* The keyboard goes back to the screen that asked, not to the top of the page. */
        if (hadFocus && frame) frame.focus({ preventScroll: true })
        resolve(answer)
      }

      const link = h(
        'a',
        { class: 'mcpi-run mcpi-ask-open', href: address.href, target: '_blank', rel: 'noopener noreferrer' },
        lineIcon('external', 15),
        h('span', { text: ui.btnOpen }),
      )
      const decline = iconButton('ban', ui.btnDecline, {
        class: 'mcpi-btn',
        onclick: () => {
          declined++
          done('declined')
          if (declined >= MOST_DECLINED) tellStopped()
        },
      })
      const box = h(
        'div',
        { class: 'mcpi-ask', role: 'group', 'aria-label': ui.appAsk, tabindex: '-1' },
        h('div', { class: 'mcpi-ask-head' }, h('p', { class: 'mcpi-label', text: ui.appAsk })),
        h('p', { class: 'mcpi-ask-msg', text: ui.appAskLink }),
        addressLines(address, ui),
        h('p', { class: 'mcpi-hint is-shown mcpi-ask-note', text: ui.appAskLinkNote }),
        h('div', { class: 'mcpi-actions' }, link, decline),
      )

      /* Its pane was put away (another tool or tab), drawn again or removed, or the connection it would answer on is gone. */
      const gone = () => !link.getClientRects().length || connected() !== connection
      /*
       * On each frame, and at each press. The wait is for a person who sees Open where it is, so it begins again when Open is somewhere
       * else, and when it was out of sight until now: not drawn (the tab in the background, the page busy), or under something else.
       * A small shift only holds it. It is measured from the last place held for, so a slow drift adds up.
       */
      const look = () => {
        const now = performance.now()
        const { left, top, width, height } = link.getBoundingClientRect()
        const awayFrom = (from, most) => Math.abs(from.left - left) > most || Math.abs(from.top - top) > most
        const onTop = link.getRootNode().elementFromPoint(left + width / 2, top + height / 2)
        const unseen = now - seenAt > WAIT || (onTop && !box.contains(onTop))
        seenAt = now
        if (unseen || awayFrom(settled, SMALL_MOVE)) {
          guard.restart()
          place = settled = { left, top }
        } else if (awayFrom(place, 1)) {
          guard.hold()
          place = { left, top }
        }
      }
      const watch = () => {
        if (gone()) return done('gone')
        look()
        watching = requestAnimationFrame(watch)
      }
      /* A press that waited while the page was busy counts from when it was made. */
      const tooEarly = (event) => !guard.ready(Math.min(event.timeStamp, performance.now()))
      const pressed = (event) => {
        if (gone()) return
        look()
        pressedEarly = tooEarly(event)
      }
      const follow = (event) => {
        if (gone()) {
          event.preventDefault()
          return done('gone')
        }
        look()
        if (pressedEarly || tooEarly(event)) {
          pressedEarly = false
          event.preventDefault()
          guard.hold()
          return
        }
        declined = 0
        done('opened')
      }
      link.addEventListener('pointerdown', pressed)
      link.addEventListener('focus', () => (focusedAt = performance.now()))
      link.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return
        if (!event.repeat && performance.now() - focusedAt >= WAIT) return pressed(event)
        /* A key held down, or typed on from the screen (Tab, then Enter), is not meant for the link. */
        event.preventDefault()
        guard.hold()
      })
      /* A link, not window.open: the browser holds back no press on a link, and a middle click opens it too. */
      link.addEventListener('click', follow)
      link.addEventListener('auxclick', (event) => event.button === 1 && follow(event))

      open = done
      /* A frame out of reach loses the keyboard. The box takes it, not Open, where a key meant for the screen would open the link. */
      const screenHadFocus = frame && document.activeElement === frame
      holder.inert = true
      holder.classList.add('is-asked')
      slot.append(box)
      showHost(box)
      if (screenHadFocus) box.focus({ preventScroll: true })
      box.scrollIntoView({ block: 'nearest' })
      /* The first look, and with it the wait, comes with the first frame that draws the box: in a tab in the background, once it is back. */
      if (gone()) done('gone')
      else watching = requestAnimationFrame(watch)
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
