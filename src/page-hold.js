/*
 * Holds the page still behind a popup. A popup with nothing of its own to scroll hands the wheel and the finger on to the page,
 * which then moves behind it. Popups can open over one another (the share popup over Add to AI), so the page is let go with the last.
 *   holdPage(doc) → release()     call release once, when the popup closes
 *   closeByPressOutside(dialog)   a press on that page closes the popup
 */
let holds = 0
let kept = { overflow: '', gutter: '' }

export function holdPage(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || !doc.documentElement) return () => {}
  const root = doc.documentElement
  if (holds++ === 0) {
    kept = { overflow: root.style.overflow, gutter: root.style.scrollbarGutter }
    /* A scroll bar that takes room would leave with the scrolling and shift the page sideways: its room is kept. */
    const view = doc.defaultView
    if (view && view.innerWidth > root.clientWidth) root.style.scrollbarGutter = 'stable'
    root.style.overflow = 'hidden'
  }
  let released = false
  return () => {
    if (released) return
    released = true
    if (--holds > 0) return
    root.style.overflow = kept.overflow
    root.style.scrollbarGutter = kept.gutter
  }
}

/**
 * Closes a popup by a press on the page behind it. The room around what is in the popup is the dialog itself too, so it goes by where the
 * press is, and one that began in the popup (words being selected) and ends outside closes nothing.
 */
export function closeByPressOutside(dialog) {
  const isOutside = ({ target, clientX, clientY }) => {
    const box = dialog.getBoundingClientRect()
    return target === dialog && (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom)
  }
  let beganOutside = false
  dialog.addEventListener('pointerdown', (event) => (beganOutside = isOutside(event)))
  dialog.addEventListener('click', (event) => {
    if (beganOutside && isOutside(event)) dialog.close()
  })
}
