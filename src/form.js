/*
 * Input forms built from a JSON Schema: tool arguments, prompt arguments, resource template variables and elicitation.
 *   form(schema, ui) → { el, fields, check(), values(), set(args), typed(), fill(texts), onRunKey(run) }
 * Up to four fields show at first (required and enum fields first), the rest fold under "More parameters".
 */
import { fold, h } from './dom.js'
import { kindOf, choicesOf, parseValue, missingRequired, fillWords } from './lib.js'

const TYPE_LABEL = { list: 'array', num: 'number', bool: 'boolean', json: 'json', enum: 'enum', text: 'string' }

/* Required fields carry a * right after the name (its tooltip says 'required'; the input says so with aria-required). When one is empty, Run does not send and points at it. A required select starts empty too (no first value filled in silently). */
/* Each form numbers its fields apart, so two forms on a page (a tool's and an elicitation's, or two inspectors) never share an id. */
let formCount = 0

const LINE_BREAK = /[\r\n]/

/* The same field with room for lines: an <input> drops the line breaks of whatever is put in it. */
function withLines(input, text) {
  const area = h('textarea', { rows: Math.min(12, Math.max(3, text.split('\n').length)) })
  for (const name of ['id', 'spellcheck', 'data-field', 'aria-required', 'aria-invalid', 'aria-describedby'])
    if (input.hasAttribute(name)) area.setAttribute(name, input.getAttribute(name))
  input.replaceWith(area)
  return area
}

function field(name, prop, required, ui, formNumber) {
  const kind = kindOf(prop)
  const id = 'mcpi-f' + formNumber + '-' + name
  let input
  const blank = h('option', { value: '', text: required ? ui.pick : '' })
  if (kind === 'enum')
    input = h(
      'select',
      { id },
      blank,
      choicesOf(prop).map((choice) => h('option', { value: String(choice), text: String(choice) })),
    )
  else if (kind === 'bool') input = h('select', { id }, blank, h('option', { value: 'true', text: 'true' }), h('option', { value: 'false', text: 'false' }))
  else if (kind === 'json') input = h('textarea', { id, rows: 3, spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off', placeholder: 'JSON' })
  else
    input = h('input', {
      id,
      type: 'text',
      inputmode: kind === 'num' ? 'decimal' : null,
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: kind === 'list' ? 'a, b, c' : kind === 'num' ? '0' : null,
    })
  input.dataset.field = name
  if (required) input.setAttribute('aria-required', 'true')
  const errorText = h('p', { class: 'mcpi-field-err', hidden: true })
  const put = (text) => {
    if (kind === 'text' && input.tagName === 'INPUT' && LINE_BREAK.test(text)) input = withLines(input, text)
    input.value = text
    flag('')
  }
  /* A value of another kind than the input is for (a list or an object where a text is) is written as JSON, not as "[object Object]". */
  const textOf = (value) => (value && typeof value === 'object' ? JSON.stringify(value) : String(value))
  const set = (value) => {
    if (value == null) put('')
    else if (kind === 'list') put([].concat(value).map(textOf).join(', '))
    else if (kind === 'json') put(JSON.stringify(value, null, 2))
    else put(textOf(value))
  }
  const flag = (text) => {
    errorText.textContent = text
    errorText.hidden = !text
    el.classList.toggle('is-bad', !!text)
    input.setAttribute('aria-invalid', text ? 'true' : 'false')
  }
  const el = h(
    'div',
    { class: 'mcpi-field' + (required ? ' is-req' : '') },
    h(
      'label',
      { for: id },
      h('span', null, name, required ? h('b', { class: 'mcpi-req', text: '*', title: ui.required, 'aria-hidden': 'true' }) : null),
      h('small', { text: TYPE_LABEL[kind] }),
    ),
    h('div', null, input, errorText, prop.description ? h('p', { class: 'mcpi-hint', text: prop.description }) : null),
  )
  /* Defaults go in after el exists (set touches el; doing it earlier left tools with defaults unrendered). */
  if (prop.default !== undefined) set(prop.default)
  const initial = input.value
  el.addEventListener('input', () => flag(''))
  el.addEventListener('change', () => flag(''))
  el.addEventListener('paste', (event) => {
    const pasted = event.clipboardData ? event.clipboardData.getData('text').trim() : ''
    if (kind !== 'text' || input.tagName !== 'INPUT' || !LINE_BREAK.test(pasted)) return
    event.preventDefault()
    const before = input.value.slice(0, input.selectionStart) + pasted
    put(before + input.value.slice(input.selectionEnd))
    input.focus()
    const caret = before.replace(/\r\n?/g, '\n').length
    input.setSelectionRange(caret, caret)
  })
  return {
    name,
    el,
    set,
    put,
    /* Read each time: a text with line breaks swaps the element. */
    get input() {
      return input
    },
    initial,
    required,
    flag,
    main: required || kind === 'enum',
    read: () => parseValue(kind, input.value, prop),
  }
}

export function form(schema, ui) {
  const props = (schema && schema.properties) || {}
  const requiredNames = new Set(missingRequired(schema, {}))
  const formNumber = ++formCount
  const fields = Object.entries(props).map(([name, prop]) => field(name, prop || {}, requiredNames.has(name), ui, formNumber))
  let shown = fields.filter((oneField) => oneField.main)
  for (const oneField of fields) if (shown.length < 4 && !shown.includes(oneField)) shown.push(oneField)
  shown = fields.filter((oneField) => shown.includes(oneField))
  const rest = fields.filter((oneField) => !shown.includes(oneField))
  const more = rest.length ? fold(fillWords(ui.moreParams, { v: rest.length }), { cls: 'mcpi-more' }) : null
  if (more) more.body.append(...rest.map((oneField) => oneField.el))
  return {
    fields,
    el: fields.length
      ? h(
          'div',
          { class: 'mcpi-form' },
          requiredNames.size ? h('p', { class: 'mcpi-req-note' }, h('b', { class: 'mcpi-req', text: '*' }), ' ' + ui.requiredNote) : null,
          shown.map((oneField) => oneField.el),
          more && more.el,
        )
      : null,
    /* Empty or malformed fields are flagged and null is returned. */
    check() {
      const values = {}
      const bad = []
      for (const oneField of fields) {
        const parsed = oneField.read()
        if (parsed.error) {
          oneField.flag(parsed.error === 'num' ? ui.badNum : parsed.error === 'bool' ? ui.badBool : ui.badJson)
          bad.push(oneField)
        } else if (parsed.value !== undefined) values[oneField.name] = parsed.value
      }
      for (const name of missingRequired(schema, values)) {
        const missingField = fields.find((oneField) => oneField.name === name)
        if (missingField && !bad.includes(missingField)) {
          missingField.flag(ui.missing)
          bad.push(missingField)
        }
      }
      if (!bad.length) return values
      if (more && bad.some((badField) => rest.includes(badField))) more.open(true)
      bad[0].input.focus()
      return null
    },
    /*
     * Cmd+Enter or Ctrl+Enter in a field. A held key does not repeat it (a destructive tool takes two presses), and neither does the
     * Enter that only ends an input method's composition: a Korean one sends that Enter and then the real one.
     */
    onRunKey(run) {
      if (this.el)
        this.el.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.repeat || event.isComposing) return
          event.preventDefault()
          run()
        })
    },
    values() {
      const values = this.check()
      if (!values) throw new Error('invalid')
      return values
    },
    set(args) {
      for (const oneField of fields) oneField.set(args ? args[oneField.name] : undefined)
      if (more) more.open(!!args && rest.some((oneField) => args[oneField.name] != null))
    },
    /* The text of each input that is not as the form started, and putting such texts back: what a tool link carries. */
    typed() {
      return Object.fromEntries(fields.filter((oneField) => oneField.input.value !== oneField.initial).map((oneField) => [oneField.name, oneField.input.value]))
    },
    fill(texts) {
      const filled = fields.filter((oneField) => Object.hasOwn(texts, oneField.name))
      for (const oneField of filled) oneField.put(texts[oneField.name])
      if (more && filled.some((oneField) => rest.includes(oneField))) more.open(true)
    },
  }
}
