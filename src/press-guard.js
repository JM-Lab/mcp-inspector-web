/*
 * A press that was already on its way when a button came up under it does not count. A server, or a tool's screen, decides when it asks
 * something, and can guess where the button comes up.
 *   pressGuard({ wait, most, now }) → { ready(at), hold(), restart() }   whether a press counts yet, and starting the wait again
 *   guardPresses(button, { box, gone, onGone, act, offset }) → { begin(), again(), end() }   a link or a button that waits so
 *     box       what the button stands in: something else over it is out of sight
 *     gone      () → whether it can no longer be answered, looked at on each frame and at each press, and then onGone runs
 *     act       runs when a press counts. A press that does not is taken from the button, a link's too
 *     offset    () → { left, top } added to where the button is, for a move that is none (a page that is scrolled)
 *     begin()   once the box is on the page. again(): the wait from the beginning. end(): the box went away
 */

/* As long as browsers hold back the buttons of their own prompts, and as many times over (Firefox: 500 ms, 20 times). */
const WAIT = 500
const MOST_HELD = 20 * WAIT
/* The gap between Open and Decline: a box that shifts no farther than this puts Open under no pointer that was not beside it. */
const SMALL_MOVE = 8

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

export function guardPresses(button, { box, gone, onGone, act, offset = () => ({ left: 0, top: 0 }) }) {
  const guard = pressGuard()
  let pressedEarly = false
  let watching = 0
  /* When the button got the keyboard, when it was last looked at, where it was last held for, and where its last whole wait began. */
  let focusedAt = 0
  let seenAt = -Infinity
  let place = null
  let settled = null

  /*
   * On each frame, and at each press. The wait is for a person who sees the button where it is, so it begins again when it is somewhere
   * else, and when it was out of sight until now: not drawn (the tab in the background, the page busy), or under something else.
   * A small shift only holds it. It is measured from the last place held for, so a slow drift adds up.
   */
  const look = () => {
    const now = performance.now()
    const rect = button.getBoundingClientRect()
    const from = offset()
    const at = { left: rect.left + from.left, top: rect.top + from.top }
    const awayFrom = (other, most) => Math.abs(other.left - at.left) > most || Math.abs(other.top - at.top) > most
    const onTop = button.getRootNode().elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    const unseen = now - seenAt > WAIT || (onTop && !box.contains(onTop))
    seenAt = now
    if (unseen || awayFrom(settled, SMALL_MOVE)) {
      guard.restart()
      place = settled = at
    } else if (awayFrom(place, 1)) {
      guard.hold()
      place = at
    }
  }
  const watch = () => {
    if (gone()) return onGone()
    if (!button.isConnected) return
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
      return onGone()
    }
    look()
    if (pressedEarly || tooEarly(event)) {
      pressedEarly = false
      event.preventDefault()
      guard.hold()
      return
    }
    act()
  }
  button.addEventListener('pointerdown', pressed)
  button.addEventListener('focus', () => (focusedAt = performance.now()))
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    if (!event.repeat && performance.now() - focusedAt >= WAIT) return pressed(event)
    /* A key held down, or typed on from elsewhere (Tab, then Enter), is not meant for the button. */
    event.preventDefault()
    guard.hold()
  })
  /* A link, not window.open: the browser holds back no press on a link, and a middle click opens it too. */
  button.addEventListener('click', follow)
  if (button.href) button.addEventListener('auxclick', (event) => event.button === 1 && follow(event))

  return {
    /* The first look, and with it the wait, comes with the first frame that draws the box: in a tab in the background, once it is back. */
    begin() {
      if (gone()) onGone()
      else watching = requestAnimationFrame(watch)
    },
    again: guard.restart,
    end: () => cancelAnimationFrame(watching),
  }
}
