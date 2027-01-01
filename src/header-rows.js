/*
 * Header fields: a name and a value for each header a server is sent, with rows added and taken away.
 *   headerRows({ ui, tokenNote, onChange, onSecret }) → { el, set(rows), values(), plain(), missing(), editing() }
 *     set(rows)    rows: [{ name, value, isSecret, need, asked }]. need is what the registry says of that header ({ example, note }),
 *                  asked that a link or the registry named it, so an empty value is asked for. No rows gives one Authorization row.
 *     values()     { name: value } of the rows with both, an example left as it was never counted, or null
 *     plain()      the names whose Secret check is off (onSecret tells when one changes)
 *     missing()    the names asked for that have no value yet
 *     editing()    whether one of its fields has the focus (the page then leaves them as they are)
 *     tokenNote    [i, words] of infoNote, put after the first value's label: how long a token is kept
 */
import { focusedAt, h, labeled, markWrong, secretCheck, secretField, iconButton, removeButton } from './dom.js'
import { lineIcon } from './icons.js'
import { headerExample, withoutExample } from './header-value.js'
import { foldView } from './instructions.js'
import { HEADER_NAME } from './lib.js'

const SENDABLE_VALUE = /^[\t\x20-\x7E\x80-\xFF]*$/
let valuesMade = 0

export function headerRows({ ui, tokenNote = null, onChange = () => {}, onSecret = () => {} }) {
  const list = h('div', { class: 'mcpi-header-rows' })
  const add = iconButton('plus', () => ui.headerAdd, { type: 'button', class: 'mcpi-btn mcpi-header-add' })
  const el = h('div', { class: 'mcpi-header-fields' }, list, add)
  let rows = []

  function rowOf({ name = 'Authorization', value = '', isSecret = true, need = null, asked = false } = {}) {
    const nameInput = h('input', { type: 'text', value: name, spellcheck: 'false', autocomplete: 'off', 'aria-label': () => ui.hName })
    const valueInput = h('input', {
      type: 'text',
      id: 'mcpi-header-value-' + ++valuesMade,
      value,
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-label': () => ui.hValue,
    })
    const valueLabel = h('span', null, () => ui.hValue)
    const check = secretCheck(ui, () => ui.hValue, isSecret)
    const remove = removeButton(() => ui.headerRemove, { class: 'mcpi-header-remove' })
    const empty = h('p', { class: 'mcpi-header-empty', hidden: true, text: () => ui.headerEmpty })
    const help = foldView({ label: () => ui.headerHelp, className: 'mcpi-header-help' })
    const rowEl = h(
      'div',
      { class: 'mcpi-header-row' },
      labeled(() => ui.hName, nameInput),
      /* Named, or a label belongs to the first control in it, which is the i of tokenNote. */
      h(
        'div',
        { class: 'mcpi-lab' },
        h('label', { for: valueInput.id }, valueLabel),
        h(
          'div',
          { class: 'mcpi-checked' },
          secretField(valueInput, lineIcon, { show: () => ui.tokenShow, hide: () => ui.tokenHide, check: check.input }),
          check.el,
        ),
      ),
      remove,
      empty,
      help.el,
    )
    check.input.addEventListener('change', () => onSecret())
    const row = { el: rowEl, nameInput, valueInput, valueLabel, check: check.input, need, asked }
    /* The registry's example and words are for the header it names, so they go while another name is written in. */
    row.refresh = () => {
      const isNamed = need && nameInput.value.trim().toLowerCase() === need.name.toLowerCase()
      valueInput.placeholder = headerExample(nameInput.value, isNamed ? need.example : '')
      help.show(isNamed ? need.note || '' : '')
      const isEmpty = Boolean(row.asked && nameInput.value.trim() && !row.filled())
      empty.hidden = !isEmpty
      /* A name or value a request cannot carry is marked and left out, or sending it would fail and read as a network failure. */
      markWrong(nameInput, Boolean(nameInput.value.trim()) && !HEADER_NAME.test(nameInput.value.trim()))
      markWrong(valueInput, isEmpty || !SENDABLE_VALUE.test(row.filled()), isEmpty && empty)
    }
    row.filled = () => withoutExample(valueInput.value, valueInput.placeholder)
    for (const input of [nameInput, valueInput])
      input.addEventListener('input', () => {
        row.refresh()
        onChange()
      })
    valueInput.addEventListener('blur', () => {
      row.refresh()
      onChange()
    })
    remove.addEventListener('click', () => {
      rows = rows.filter((other) => other !== row)
      render()
      rows[rows.length - 1].nameInput.focus()
      onChange()
    })
    return row
  }

  function render() {
    list.replaceChildren(...rows.map((row) => row.el))
    for (const row of rows) {
      row.el.querySelector('.mcpi-header-remove').hidden = rows.length < 2
      row.refresh()
    }
    if (tokenNote) {
      const [info, words] = tokenNote
      rows[0].valueLabel.append(info)
      rows[0].valueLabel.closest('.mcpi-lab').append(words)
    }
  }

  add.addEventListener('click', () => {
    rows.push(rowOf({ name: '' }))
    render()
    rows[rows.length - 1].nameInput.focus()
    onChange()
  })

  return {
    el,
    set(given) {
      rows = (given && given.length ? given : [{}]).map(rowOf)
      render()
    },
    values() {
      const headers = {}
      for (const row of rows) {
        const name = row.nameInput.value.trim()
        const value = row.filled()
        if (HEADER_NAME.test(name) && value && SENDABLE_VALUE.test(value)) headers[name] = value
      }
      return Object.keys(headers).length ? headers : null
    },
    plain: () => rows.filter((row) => !row.check.checked && HEADER_NAME.test(row.nameInput.value.trim())).map((row) => row.nameInput.value.trim()),
    missing: () => rows.filter((row) => row.asked && row.nameInput.value.trim() && !row.filled()).map((row) => row.nameInput.value.trim()),
    editing: () => rows.some((row) => row.el.contains(focusedAt(row.el))),
  }
}
