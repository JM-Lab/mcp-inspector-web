/*
 * The form for the time limits of one server (timeouts.js), in seconds. It keeps nothing itself: the page saves what read() gives (app.js).
 *   timeoutsForm({ ui, onSave, onDefaults }) → { el, show({ server, usual, isConnecting }), read(), focus(name) }
 *     show()    the limits the server has. What is typed stays, but where the server is another one, a limit was changed elsewhere, or
 *               "Back to defaults" was pressed.
 *               usual: what "Back to defaults" goes back to, which a limit shows while its field is empty.
 *               isConnecting: the button that saves says so
 *     read()    { timeouts }, what is typed as server.timeouts, null for none. { wrong } with the name of the first limit that cannot be
 *               used, each of those being marked, with the reason under them
 *     focus()   goes to a limit, by its name
 */
import { h, iconButton, labeled, markWrong } from './dom.js'
import { changedLimits, cleanTimeouts, limitProblem, timeoutsOf } from './timeouts.js'
import { say } from './words.js'

const LABEL = { connect: 'limitConnect', request: 'limitQuiet', total: 'limitTotal' }

/* The three stand in one row, with one line under it for what is wrong with any of them. */
function limitFields(ui) {
  const reason = h('p', { class: 'mcpi-field-err', hidden: true })
  /* The names of the limits that are wrong, each with the key of its reason. */
  const wrong = new Map()
  const labelOf = (name) => ui[LABEL[name]]
  /* With more than one wrong, each reason has the names of its fields before it, and a line of its own. */
  const reasonText = () => {
    const names = Object.keys(LABEL).filter((name) => wrong.has(name))
    const reasons = [...new Set(names.map((name) => wrong.get(name)))]
    if (names.length < 2) return reasons.map((key) => ui[key]).join('')
    const fieldsOf = (key) => names.filter((name) => wrong.get(name) === key)
    return reasons.map((key) => fieldsOf(key).map(labelOf).join(', ') + ': ' + ui[key]).join('\n')
  }
  const mark = (name, input, key) => {
    if (key) wrong.set(name, key)
    else wrong.delete(name)
    say(reason, reasonText)
    reason.hidden = !wrong.size
    markWrong(input, Boolean(key), reason)
  }
  const limitField = (name) => {
    const input = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', inputmode: 'decimal' })
    let usualLimit = 0
    input.addEventListener('input', () => mark(name, input, ''))
    return {
      el: labeled(() => labelOf(name), input),
      fill(limit, usual) {
        usualLimit = usual
        say(input, usual ? String(usual / 1000) : () => ui.none, 'placeholder')
        input.value = limit === usual ? '' : String(limit / 1000)
        mark(name, input, '')
      },
      read() {
        const text = input.value.trim()
        const limit = text ? Number(text) * 1000 : usualLimit
        const problem = limitProblem(name, limit)
        mark(name, input, problem && (problem === 'needed' ? 'limitNeeded' : 'limitBad'))
        return { limit, isWrong: Boolean(problem) }
      },
      focus: () => input.focus(),
    }
  }
  const fields = {
    connect: limitField('connect'),
    request: limitField('request'),
    total: limitField('total'),
  }
  return { fields, row: h('div', { class: 'mcpi-limits-row' }, fields.connect.el, fields.request.el, fields.total.el), reason }
}

export function timeoutsForm({ ui, onSave, onDefaults }) {
  const { fields, row, reason } = limitFields(ui)
  const save = iconButton('save', () => ui.btnSaveReconnect, { type: 'submit', class: 'mcpi-btn' })
  /* Pressed, it goes: the focus stays in the form. */
  const defaults = iconButton('refresh', () => ui.btnDefaults, {
    class: 'mcpi-btn',
    hidden: true,
    onclick: () => {
      save.focus({ preventScroll: true })
      /* All of them go back, what was typed and not saved too. */
      filled = {}
      onDefaults()
    },
  })
  const el = h(
    'form',
    { class: 'mcpi-limits' },
    h('div', null, row, reason, h('p', { class: 'mcpi-hint is-shown', text: () => ui.limitNote })),
    h('p', { class: 'mcpi-hint is-shown', text: () => ui.limitsOnlyHere }),
    h('div', { class: 'mcpi-limits-end' }, save, defaults),
  )

  let shown = null
  /* Each limit, with the usual one, as it was last put in its field. */
  let filled = {}

  el.addEventListener('submit', (event) => {
    event.preventDefault()
    /* On a phone the keyboard closes with it, over which the outcome would not be seen. */
    save.focus({ preventScroll: true })
    onSave()
  })

  return {
    el,
    show({ server, usual, isConnecting }) {
      if (server !== shown) filled = {}
      shown = server
      const [mine, theirs] = [timeoutsOf(server.timeouts), timeoutsOf(usual)]
      for (const [name, field] of Object.entries(fields)) {
        const next = mine[name] + ' ' + theirs[name]
        if (filled[name] === next) continue
        filled[name] = next
        field.fill(mine[name], theirs[name])
      }
      defaults.hidden = !changedLimits(server.timeouts, usual).length
      save.setAttribute('aria-busy', String(isConnecting))
    },
    read() {
      const typed = {}
      let wrong = ''
      for (const [name, field] of Object.entries(fields)) {
        const { limit, isWrong } = field.read()
        typed[name] = limit
        if (isWrong && !wrong) wrong = name
      }
      if (wrong) return { wrong }
      /* Saved, each is written as it is kept: 060 as 60, and the usual limit as an empty field. */
      filled = {}
      return { timeouts: cleanTimeouts(typed) }
    },
    focus(name) {
      fields[name].el.scrollIntoView({ block: 'center' })
      fields[name].focus()
    },
  }
}
