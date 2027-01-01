/*
 * One row of cards that scrolls sideways: swiped on a touch screen, with an arrow at each side on a computer while there is more there.
 * Opened up, it is rows of cards under each other, all in view at once.
 *   cardShelf({ words, class, onToggle }) -> { el, row, toggle, draw(nodes), show(wrap) }   words() gives the strings (ui.shelf)
 */
import { h } from './dom.js'
import { lineIcon } from './icons.js'
import { say } from './words.js'

/* Up to this width, in pixels, two cards do not fit side by side. */
const NARROW = 505
/* As wide as a scrollbar gets, in pixels. */
const SCROLLBAR = 20

export function cardShelf({ words, class: rowClass = '', onToggle, onMark = () => {} }) {
  const row = h('div', { class: ('mcpi-cards mcpi-shelf-row ' + rowClass).trim() })
  const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const most = () => row.scrollWidth - row.clientWidth
  /* Where the row stands with this card first in view, clear of the arrow. */
  const stopOf = (card) => Math.max(0, Math.min(most(), card.offsetLeft - parseFloat(getComputedStyle(row).scrollPaddingInlineStart)))
  let goal = null
  let frame = 0
  const rest = () => {
    cancelAnimationFrame(frame)
    goal = null
    row.style.scrollSnapType = ''
  }
  /* Moved by hand: a browser's own smooth scroll stops halfway when it meets a snap point or a change on the page. */
  const to = (left) => {
    rest()
    if (calm()) {
      row.scrollLeft = left
      return
    }
    const from = row.scrollLeft
    const since = performance.now()
    goal = left
    row.style.scrollSnapType = 'none'
    const move = (now) => {
      const part = Math.min(1, Math.max(0, now - since) / 280)
      row.scrollLeft = from + (left - from) * (1 - (1 - part) ** 3)
      if (part < 1) frame = requestAnimationFrame(move)
      else rest()
    }
    frame = requestAnimationFrame(move)
  }
  /* By as many whole cards as fit. Pressed again before it stands still, it goes on from where it was going. */
  const turn = (way) => {
    const cards = [...row.children]
    if (!cards.length) return
    const at = goal === null ? row.scrollLeft : goal
    const step = cards[0].offsetWidth + parseFloat(getComputedStyle(row).columnGap)
    const now = cards.findIndex((card) => stopOf(card) >= at - 4)
    const next = (now < 0 ? cards.length - 1 : now) + way * Math.max(1, Math.floor(row.clientWidth / step))
    to(stopOf(cards[Math.max(0, Math.min(cards.length - 1, next))]))
  }
  const arrow = (side, label, way) =>
    h(
      'button',
      { type: 'button', class: 'mcpi-shelf-arrow is-off is-' + side, title: label, 'aria-label': label, onclick: () => turn(way) },
      lineIcon('down', 26),
    )
  const left = arrow('left', () => words().before, -1)
  const right = arrow('right', () => words().after, 1)
  /*
   * Wide, the style lays the cards out in rows; narrow, in one that scrolls. The width is measured here and not asked with @container: as a
   * container, the shelf ended the tab in Chrome 159 on some pages. Hidden, it has no width and stays as it was.
   *
   * Rows are higher than one row, so they can bring the page a scrollbar that takes the room they need, and that goes again without them.
   * The width where that happened is kept as one row, or the two would change places at every frame.
   */
  let rowsAt = 0
  let crowdedAt = 0
  const measure = () => {
    const width = el.clientWidth
    if (!width) return
    if (width <= NARROW) crowdedAt = rowsAt - width <= SCROLLBAR ? rowsAt : 0
    else if (width !== crowdedAt) rowsAt = width
    el.classList.toggle('is-narrow', width <= NARROW || width === crowdedAt)
  }
  const slides = () => {
    measure()
    return getComputedStyle(row).gridAutoFlow === 'column'
  }
  const toggle = h('button', { type: 'button', class: 'mcpi-shelf-toggle', 'aria-expanded': 'false', hidden: true }, lineIcon('down', 20))
  const nameToggle = (isOpen) => ['title', 'aria-label'].forEach((name) => say(toggle, () => (isOpen ? words().less : words().all), name))
  nameToggle(false)
  const mark = () => {
    const isOpen = el.classList.contains('is-open')
    toggle.hidden = !isOpen && !(slides() && row.scrollWidth > row.clientWidth + 4)
    const isRow = !isOpen && slides()
    const before = isRow && row.scrollLeft >= 4
    const after = isRow && row.scrollLeft + row.clientWidth <= row.scrollWidth - 4
    /* Only unseen, never out of the layout: a box that comes or goes stops the row while it moves. */
    left.classList.toggle('is-off', !before)
    right.classList.toggle('is-off', !after)
    row.classList.toggle('has-before', before)
    row.classList.toggle('has-after', after)
    onMark(isOpen || slides())
  }
  const el = h('div', { class: 'mcpi-shelf' }, row, left, right)
  toggle.addEventListener('click', () => {
    const isOpen = el.classList.toggle('is-open')
    toggle.setAttribute('aria-expanded', String(isOpen))
    nameToggle(isOpen)
    mark()
    onToggle()
  })
  row.addEventListener('scroll', mark, { passive: true })
  for (const own of ['pointerdown', 'touchstart', 'wheel']) row.addEventListener(own, rest, { passive: true })
  /* In a frame of its own: a new arrangement changes heights, which an observer may not do while it is told of sizes. */
  let marking = 0
  new ResizeObserver(() => {
    cancelAnimationFrame(marking)
    marking = requestAnimationFrame(mark)
  }).observe(row)
  return {
    el,
    row,
    toggle,
    slides,
    draw(nodes) {
      const first = row.firstElementChild && row.firstElementChild.dataset.url
      const at = row.scrollLeft
      row.replaceChildren(...nodes)
      row.scrollLeft = at
      /* One that has just connected comes in first: shown. */
      if (first !== undefined && nodes[0] && nodes[0].dataset.url !== first) to(0)
      requestAnimationFrame(mark)
    },
    show(wrap) {
      if (!slides()) return
      const start = wrap.offsetLeft
      if (start < row.scrollLeft || start + wrap.offsetWidth > row.scrollLeft + row.clientWidth) to(stopOf(wrap))
    },
  }
}
