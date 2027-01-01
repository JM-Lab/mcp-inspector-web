/*
 * Text that shows its first lines, and all of it when unfolded by the arrow, with its addresses as links.
 *   foldView({ label, className }) → { el, show(text) }   show('') hides it; the same text again leaves it as it is, open or not
 *   instructionsView(ui)     what a server says about itself (its instructions), under its name
 * The same part shows a server's registry description (About) and what the registry says about its header.
 */
import { h, linkify } from './dom.js'

let views = 0

export function instructionsView(ui) {
  return foldView({ label: () => ui.instructions, className: 'mcpi-instructions' })
}

export function foldView({ label, className = '' }) {
  const text = h('pre', { id: 'mcpi-instr-' + ++views })
  const fold = h('button', {
    type: 'button',
    class: 'mcpi-instr-fold',
    text: label,
    'aria-controls': text.id,
    onclick: () => setOpen(!el.classList.contains('is-open')),
  })
  const el = h('section', { class: 'mcpi-instr' + (className ? ' ' + className : ''), hidden: true }, fold, text)
  let shown = ''

  function setOpen(open) {
    el.classList.toggle('is-open', open)
    fold.setAttribute('aria-expanded', String(open))
    if (!open) text.scrollTop = 0
    measure()
  }
  /*
   * No arrow, and nothing to press, when the first lines are all there is, with no line breaks folded away.
   * How much fits depends on the width, and is known only once it shows.
   */
  function measure() {
    if (!el.classList.contains('is-open')) fold.disabled = !shown.trim().includes('\n') && text.scrollHeight <= text.clientHeight + 1
  }
  new ResizeObserver(measure).observe(text)

  return {
    el,
    show(instructions) {
      el.hidden = !instructions
      if (instructions === shown) return
      shown = instructions
      text.replaceChildren()
      linkify(text, instructions)
      setOpen(false)
    },
  }
}
