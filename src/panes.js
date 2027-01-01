/*
 * What the right side shows for one item: a tool, a prompt, a resource or template. (The Debug tab is debug.js.)
 *   panes(ctx) → { tools(tool, linkTexts, given), prompts(prompt), resources(resource) }
 * Each returns { pane }, a resource also refresh(), which shows its subscription as the connection has it now, and a tool also
 * typed(), the texts in its form.
 * ctx is the page's view of the open server:
 *   ctx.cfg, ctx.ui                 options and strings
 *   ctx.current()                   the open server
 *   ctx.conn(), ctx.snap(server)    its connection (conn.js) and the lists last read from it (or from another server)
 *   ctx.connect(server, signal)     waits for or makes the connection before a request, and throws (restarted, words) when it is not there.
 *                                   signal: that request was cancelled meanwhile, and nothing connects for it any more
 *   ctx.renderHead()                redraws the server heading (status, timings)
 *   ctx.explain(error)              the error sentence shown to a person
 *   ctx.history                     the calls kept in this browser (history.js), or null when options.history is false
 *   ctx.inputs(kind, item)          what was typed for one item before: { kept, keep(entries) } (kept.js)
 *   ctx.shareTool(tool, texts, secretNames)   opens the share popup for a tool link, less the inputs marked Secret. null where the page
 *                                   shares nothing: no button then
 *   ctx.openLimit(name)             unfolds the server's time limits at one of them (connection-fold.js)
 *   ctx.signInFor(answer, conn, typed)   for an answer that says the sign-in ended or is not enough: the button to sign in with, or
 *                                   null. It adds to answer.failure what the panel says of it. typed: { tool, values } of the open tool
 */
import { focusedAt, fold, h, iconButton, said, secretCheck, setLabel, timeText } from './dom.js'
import { lineIcon } from './icons.js'
import { form } from './form.js'
import { output } from './output.js'
import { openScreen, screenOf as toolScreen } from './app-screen.js'
import { historyEntry, valuesToRestore } from './history.js'
import { fillWords } from './lib.js'
import { failureOf } from './failure.js'
import { invisibleNote, itemFields } from './invisible-note.js'
import { outputCheck } from './output-check.js'
import { HIDE, maskedMessage } from './trace.js'
import { typedParts } from './uri-template.js'
import { live, say } from './words.js'

export function panes(ctx) {
  const { cfg, ui } = ctx
  const capsOf = () => (ctx.snap() && ctx.snap().info && ctx.snap().info.capabilities) || {}

  /*
   * A value typed for a part of a template's address with a credential's name ({api_key}) goes out in that address, or beside its name:
   * nothing there says that it is one. Debug hides it from here on, wherever it turns up.
   */
  const learnTyped = (conn, values) => {
    const shown = maskedMessage(values)
    for (const [name, value] of Object.entries(values)) if (shown[name] === HIDE) for (const text of [].concat(value)) conn.trace.learn(String(text))
  }

  /* For a request that a time limit of this page ended: goes to that limit. One that was cancelled has the same code from the SDK, and no limit. */
  const limitButton = (error) => {
    const limit = error && error.code === 'REQUEST_TIMEOUT' && error.data && error.data.limit
    return limit ? iconButton('pencil', () => ui.changeLimit, { class: 'mcpi-btn', onclick: () => ctx.openLimit(limit) }) : null
  }

  /* Whether the person has ended the connection since, or had it made again: what was under way on it is cancelled, and has not failed. */
  const leftSince = (conn) => {
    const { run } = conn
    return () => conn.run !== run
  }

  /* While a request runs, Cancel stands next to the button. It makes the SDK send notifications/cancelled. */
  /*
   * beside(answer, conn): what goes with the answer in its box, such as a tool's screen (screen and check of output.js), or nothing.
   * typed(): the texts in the tool's form.
   */
  async function call(out, button, method, params, itemHistory, formValues, beside, typed) {
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
    out.busy()
    const isForTab = !!itemHistory && itemHistory.isForTab()
    const server = ctx.current()
    const conn = ctx.conn()
    const abortController = new AbortController()
    const stop = iconButton('stop', () => ui.btnCancel, { class: 'mcpi-btn', onclick: () => abortController.abort() }, { compact: true })
    button.after(stop)
    let answer
    let toLimit = null
    let wasLeft = () => false
    try {
      if (conn.state !== 'connected') {
        const cancelled = new Promise((resolve, reject) => abortController.signal.addEventListener('abort', () => reject(new Error('Cancelled'))))
        await Promise.race([ctx.connect(server, abortController.signal), cancelled])
      }
      wasLeft = leftSince(conn)
      const result = await conn.send(method, params, {
        signal: abortController.signal,
        onprogress: (progress) => out.progress(progress),
        resetTimeoutOnProgress: true,
      })
      answer = { result, ms: conn.lastMs }
    } catch (error) {
      if (abortController.signal.aborted || wasLeft()) answer = { error: () => ui.cancelled }
      else if (error && error.restarted) answer = { error: error.words }
      else if (conn.state === 'failed') answer = { error: conn.explained, failure: { kind: 'way' } }
      else answer = { error: () => ctx.explain(error), failure: failureOf(error, conn.trace.events) }
      if (conn.state !== 'failed') toLimit = limitButton(error) || ctx.signInFor(answer, conn, typed ? { tool: params.name, values: typed() } : null)
    }
    try {
      out.show(Object.assign({ reveal: true, button: toLimit }, answer, beside && beside(answer, conn)))
    } catch (error) {
      /* An answer that cannot be drawn says so, and Run can be pressed again. */
      out.show({ reveal: true, error: () => ctx.explain(error) })
    }
    const stopHadFocus = focusedAt(stop) === stop
    stop.remove()
    button.disabled = false
    button.removeAttribute('aria-busy')
    if (stopHadFocus) button.focus({ preventScroll: true })
    ctx.renderHead()
    if (itemHistory) {
      const error = answer.error && answer.error()
      itemHistory.keep(Object.assign({ server: server.url, kind: method, params, fill: formValues, isForTab }, answer, { error }), conn.trace)
    }
  }

  const timeOf = (at) => timeText(at, cfg.lang)
  const preview = (value) => {
    const text = value == null || (typeof value === 'object' && !Object.keys(value).length) ? '' : JSON.stringify(value)
    return text.length > 90 ? text.slice(0, 89) + '…' : text
  }

  /*
   * The earlier calls of one tool, prompt or resource on the open server, under its answer. Pressing one puts its values back
   * in the form and shows the answer it got then, marked as from history (nothing is sent). isForTab: whether a value in the form is
   * marked Secret, so that the call goes with the tab as the value does.
   */
  function pastCalls(kind, item, out, restore, isForTab = () => false, onSecret = () => {}) {
    if (!ctx.history) return null
    const store = ctx.history
    const server = ctx.current().url
    onSecret((name) => store.moveToTab(server, kind, item, name))
    const past = fold('', { cls: 'mcpi-more mcpi-past' })
    const note = h('p', { class: 'mcpi-hint is-shown' })
    const list = h('ol', { class: 'mcpi-past-list' })
    const clear = h(
      'button',
      { type: 'button', class: 'mcpi-btn mcpi-icon-btn', title: () => ui.pastClear, 'aria-label': () => ui.pastClear },
      lineIcon('close'),
    )
    past.el.hidden = true
    past.body.append(note, list, h('div', { class: 'mcpi-past-end' }, clear))
    let seq = 0
    const showPastCall = (record) => {
      restore(valuesToRestore(record.fill))
      const answer = record.tooBig ? { instead: () => ui.pastTooBig } : { result: record.result, error: record.error, failure: record.failure }
      out.show(Object.assign(answer, { ms: record.ms, note: () => fillWords(ui.pastFrom, { v: timeOf(record.at) }), reveal: true }))
    }
    const row = (record) => {
      const failed = record.error != null || !!(record.result && record.result.isError)
      return h(
        'li',
        null,
        h(
          'button',
          { type: 'button', class: 'mcpi-past-row' + (failed ? ' is-err' : ''), onclick: () => showPastCall(record) },
          h('time', { datetime: new Date(record.at).toISOString(), text: () => timeOf(record.at) }),
          failed ? h('b', { text: () => ui.pastError }) : null,
          record.ms != null ? h('small', { text: record.ms + ' ms' }) : null,
          h('code', { text: preview(record.fill === undefined || record.fill === null ? record.params : record.fill) }),
        ),
      )
    }
    async function refresh() {
      const mine = ++seq
      const [records, persistent] = await Promise.all([store.list(server, kind, item), store.persistent()])
      if (mine !== seq) return
      past.setWords(() => fillWords(ui.past, { v: records.length }))
      say(note, () => (persistent ? ui.pastNote : ui.pastNoteMemory))
      list.replaceChildren(...records.map(row))
      past.el.hidden = !records.length
    }
    clear.addEventListener('click', async () => {
      await store.clear(server, kind, item)
      refresh()
    })
    refresh()
    return {
      el: past.el,
      isForTab,
      async keep(call, trace) {
        await store.add(historyEntry(Object.assign({}, call, { server, item }), trace.scrub, trace))
        refresh()
      },
    }
  }

  /*
   * What was typed in the form of an item comes back, and is kept from here on. linkTexts takes its place, and is kept at once: the address
   * does not have it any more.
   */
  function keepsInputs(kind, item, itemForm, linkTexts) {
    const inputs = ctx.inputs(kind, item)
    const keep = () => inputs.keep(itemForm.entries())
    itemForm.restore(inputs.kept, { onlyChecks: !!linkTexts })
    itemForm.onChange(keep)
    if (!linkTexts) return
    itemForm.fill(linkTexts)
    keep()
  }

  /* When the server declares completions, inputs get suggestions (prompt arguments, resource template variables). */
  function completer(formField, ref) {
    const conn = ctx.conn()
    if (!capsOf().completions || formField.input.tagName !== 'INPUT') return
    const list = h('datalist', { id: formField.input.id + '-list' })
    formField.input.setAttribute('list', list.id)
    formField.input.after(list)
    let timer = 0
    let seq = 0
    formField.input.addEventListener('input', () => {
      clearTimeout(timer)
      timer = setTimeout(async () => {
        const mine = ++seq
        try {
          const response = await conn.send('completion/complete', { ref, argument: { name: formField.name, value: formField.input.value } })
          if (mine === seq) list.replaceChildren(...((response.completion && response.completion.values) || []).map((value) => h('option', { value })))
        } catch (error) {
          /* no suggestions */
        }
      }, 250)
    })
  }

  function intro(name, title, text, item) {
    const description = text ? h('p', { class: 'mcpi-desc is-clamped', text, title: () => ui.more }) : null
    if (description) description.addEventListener('click', () => description.classList.remove('is-clamped'))
    const unseen = invisibleNote(ui)
    live(unseen.el, 'fields', () => unseen.show(itemFields(ui, item)))
    return [
      h('h3', null, h('code', { text: name }), title && title !== name ? h('span', { text: title }) : null),
      description,
      unseen.el.hidden ? null : unseen.el,
    ]
  }

  /* linkTexts: what a tool link carries, the text of each input. given: the values a page that hosts the inspector hands the form. */
  function tools(tool, linkTexts, given) {
    /*
     * A tool with a screen (MCP Apps) opens it under an answer that came (not an error before one), on the connection it ran on.
     * Without options.appFrame the page opens none, and says the tool has one.
     */
    const screenUri = toolScreen(tool)
    const screenOf = (answer, conn, args) => {
      if (!answer.result) return null
      if (!cfg.appFrame) return { off: screenUri }
      const server = ctx.current()
      /* The list as it is when the screen calls: it can change while the screen is open, and another server can be the open one. */
      const toolsNow = () => (ctx.snap(server) || {}).tools
      return {
        open: () => openScreen({ frameUrl: cfg.appFrame, conn: () => conn, tools: toolsNow, tool, args, result: answer.result, ui, lang: () => cfg.lang }),
      }
    }
    /* What a page hands over is its own, and goes into no storage. */
    const toolForm = form(tool.inputSchema, ui, { isKept: !given })
    if (given) toolForm.set(given)
    else keepsInputs('tools', tool.name, toolForm, linkTexts)
    const out = output(ui)
    const itemHistory = pastCalls('tools/call', tool.name, out, (args) => toolForm.set(args), toolForm.hasSecret, toolForm.onSecret)
    const run = iconButton('play', () => ui.btnRun, { class: 'mcpi-run' })
    /* A tool its server marks destructive runs on the second press: the first one says what it may do. */
    const risky = !!(tool.annotations && tool.annotations.destructiveHint === true)
    let armed = 0
    const disarm = () => {
      clearTimeout(armed)
      armed = 0
      setLabel(run, () => ui.btnRun, 'play')
      run.classList.remove('is-sure')
    }
    run.addEventListener('click', () => {
      const args = toolForm.check()
      if (!args) return
      if (risky && !armed) {
        setLabel(run, () => ui.runSure, 'warn')
        run.classList.add('is-sure')
        armed = setTimeout(disarm, 6000)
        return
      }
      if (risky) disarm()
      const beside = (answer, conn) => ({ screen: screenUri && screenOf(answer, conn, args), check: outputCheck(tool, answer.result, ui) })
      call(out, run, 'tools/call', { name: tool.name, arguments: args }, itemHistory, args, beside, () => toolForm.typed())
    })
    toolForm.onRunKey(() => run.click())
    const share = ctx.shareTool
      ? iconButton(
          'share',
          () => ui.btnShare,
          { class: 'mcpi-btn mcpi-tool-share', onclick: () => ctx.shareTool(tool, toolForm.typed(), toolForm.secretNames()) },
          { compact: true },
        )
      : null
    /* Examples only fill in values. The answer comes from the server on Run (no stored answers are shown). */
    /* Example chips come with a pinned server, from the list or from the file options.servers names. */
    const shown = ctx.current()
    const examples = (shown && !shown.custom && shown.examples) || []
    const toolExamples = examples
      .filter((example) => example.tool === tool.name)
      .map((example) =>
        h('button', {
          type: 'button',
          class: 'mcpi-chip',
          text: () => (typeof example.label === 'string' ? example.label : example.label[cfg.lang] || example.label.en),
          title: JSON.stringify(example.args),
          onclick: (event) => {
            for (const chip of event.currentTarget.parentNode.querySelectorAll('.mcpi-chip')) chip.classList.toggle('is-on', chip === event.currentTarget)
            toolForm.set(example.args)
          },
        }),
      )
    const hints = tool.annotations || {}
    const tags = [hints.readOnlyHint && 'read-only', hints.destructiveHint && 'destructive', hints.openWorldHint && 'open-world'].filter(Boolean)
    return {
      pane: h(
        'div',
        { class: 'mcpi-item' },
        intro(tool.name, tool.title || hints.title, tool.description, tool),
        tags.length
          ? h(
              'p',
              { class: 'mcpi-tags' },
              tags.map((tag) => h('span', { text: tag })),
            )
          : null,
        toolExamples.length ? h('div', { class: 'mcpi-examples' }, h('span', { class: 'mcpi-examples-label', text: () => ui.examples }), toolExamples) : null,
        toolForm.el,
        h('div', { class: 'mcpi-actions' }, run, share),
        toolForm.note,
        out.el,
        itemHistory && itemHistory.el,
      ),
      typed: () => toolForm.typed(),
    }
  }

  function prompts(prompt) {
    const schema = { properties: {}, required: [] }
    for (const argument of prompt.arguments || []) {
      schema.properties[argument.name] = { type: 'string', description: argument.description }
      if (argument.required) schema.required.push(argument.name)
    }
    const promptForm = form(schema, ui, { isKept: true })
    keepsInputs('prompts', prompt.name, promptForm)
    for (const formField of promptForm.fields) completer(formField, { type: 'ref/prompt', name: prompt.name })
    const out = output(ui)
    const itemHistory = pastCalls('prompts/get', prompt.name, out, (args) => promptForm.set(args), promptForm.hasSecret, promptForm.onSecret)
    const run = iconButton('play', () => ui.btnGet, { class: 'mcpi-run' })
    run.addEventListener('click', () => {
      const args = promptForm.check()
      if (args) call(out, run, 'prompts/get', { name: prompt.name, arguments: args }, itemHistory, args)
    })
    promptForm.onRunKey(() => run.click())
    return {
      pane: h(
        'div',
        { class: 'mcpi-item' },
        intro(prompt.name, prompt.title, prompt.description, prompt),
        promptForm.el,
        h('div', { class: 'mcpi-actions' }, run),
        promptForm.note,
        out.el,
        itemHistory && itemHistory.el,
      ),
    }
  }

  function resources(resource) {
    const out = output(ui)
    const run = iconButton('book', () => ui.btnRead, { class: 'mcpi-run' })
    const conn = ctx.conn()
    const caps = capsOf()
    let formEl = null
    let subscribeButton = null
    const endedNote = h('div', { class: 'mcpi-ended' })
    /* Says whether this resource is subscribed now: a reconnect ends every subscription, and one can end by itself. */
    const markSubscribed = () => {
      if (!subscribeButton) return
      const on = conn.subs.has(resource.uri)
      setLabel(subscribeButton, () => (on ? ui.btnUnsubscribe : ui.btnSubscribe), on ? 'bellOff' : 'bell')
      subscribeButton.setAttribute('aria-pressed', on ? 'true' : 'false')
      const isEnded = conn.endedSubs.has(resource.uri)
      subscribeButton.hidden = isEnded
      if (isEnded === Boolean(endedNote.firstChild)) return
      const again = { icon: 'bell', words: () => ui.btnSubscribeAgain, press: subscribeAgain }
      endedNote.replaceChildren(...(isEnded ? [said(() => ui.subscriptionEnded, { warn: true, button: again })] : []))
    }
    async function toggleSubscribed() {
      subscribeButton.disabled = true
      subscribeButton.setAttribute('aria-busy', 'true')
      let wasLeft = () => false
      try {
        if (conn.state !== 'connected') await ctx.connect(ctx.current())
        wasLeft = leftSince(conn)
        await conn.send(conn.subs.has(resource.uri) ? 'resources/unsubscribe' : 'resources/subscribe', { uri: resource.uri })
      } catch (error) {
        out.show(
          wasLeft() || (error && error.restarted)
            ? { error: wasLeft() ? () => ui.cancelled : error.words }
            : { error: () => ctx.explain(error), failure: failureOf(error, conn.trace.events), button: limitButton(error) },
        )
      }
      subscribeButton.disabled = false
      subscribeButton.removeAttribute('aria-busy')
      markSubscribed()
    }
    /* Nothing has the keyboard where the pane is: in a document its body is named then, in a shadow tree nothing is. */
    const isKeyboardLeft = () => !focusedAt(subscribeButton) || focusedAt(subscribeButton) === document.body
    async function subscribeAgain({ currentTarget: button }) {
      button.disabled = true
      await toggleSubscribed()
      button.disabled = false
      /* The button pressed is gone, or was off for a while: whoever is still there goes on from the one in its place. */
      if (isKeyboardLeft()) (subscribeButton.hidden ? button : subscribeButton).focus()
    }
    /* What a call from history puts back: the template's values, or the address typed in. Set below, by the kind of resource. */
    let restore = () => {}
    let hasSecret = () => false
    let secretNote = null
    let markedSecret = () => {}
    const itemHistory = pastCalls(
      'resources/read',
      resource.uri || resource.uriTemplate,
      out,
      (formValues) => restore(formValues),
      () => hasSecret(),
      (told) => (markedSecret = told),
    )
    if (resource.uriTemplate) {
      const vars = [...resource.uriTemplate.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1])
      const simple = vars.length && vars.every((variable) => /^[\w.-]+$/.test(variable))
      if (simple) {
        const templateForm = form({ properties: Object.fromEntries(vars.map((variable) => [variable, { type: 'string' }])), required: vars }, ui, {
          isKept: true,
        })
        for (const formField of templateForm.fields) completer(formField, { type: 'ref/resource', uri: resource.uriTemplate })
        formEl = templateForm.el
        keepsInputs('resources', resource.uriTemplate, templateForm)
        hasSecret = templateForm.hasSecret
        secretNote = templateForm.note
        templateForm.onSecret((name) => markedSecret(name))
        restore = (values) => templateForm.set(values)
        run.addEventListener('click', () => {
          const values = templateForm.check()
          if (!values) return
          const params = {
            uri: resource.uriTemplate.replace(/\{([^{}]+)\}/g, (_, variable) => encodeURIComponent(values[variable] == null ? '' : values[variable])),
          }
          learnTyped(ctx.conn(), values)
          call(out, run, 'resources/read', params, itemHistory, values)
        })
      } else {
        const uri = h('input', { type: 'text', value: resource.uriTemplate, spellcheck: 'false', autocomplete: 'off', 'aria-label': 'URI' })
        const inputs = ctx.inputs('resources', resource.uriTemplate)
        const secret = secretCheck(ui, 'uri', !inputs.kept.plain.length)
        if (inputs.kept.texts.uri) uri.value = inputs.kept.texts.uri
        secretNote = h('p', { class: 'mcpi-secret-note', text: () => ui.secretHint })
        const isTyped = () => uri.value !== resource.uriTemplate
        hasSecret = () => secret.input.checked && isTyped()
        formEl = h(
          'div',
          { class: 'mcpi-form' },
          h('div', { class: 'mcpi-field' }, h('label', { text: 'uri' }), h('div', { class: 'mcpi-checked' }, uri, secret.el)),
        )
        const keepUri = () => {
          const { checked: isSecret } = secret.input
          inputs.keep(isTyped() || !isSecret ? [{ name: 'uri', text: uri.value, isSecret }] : [])
        }
        for (const typing of ['input', 'change']) formEl.addEventListener(typing, keepUri)
        secret.input.addEventListener('change', () => secret.input.checked && markedSecret('uri'))
        restore = (formValues) => {
          if (formValues && typeof formValues.uri === 'string') uri.value = formValues.uri
          keepUri()
        }
        run.addEventListener('click', () => {
          const address = uri.value.trim()
          learnTyped(ctx.conn(), typedParts(resource.uriTemplate, address))
          call(out, run, 'resources/read', { uri: address }, itemHistory, { uri: address })
        })
      }
    } else {
      run.addEventListener('click', () => call(out, run, 'resources/read', { uri: resource.uri }, itemHistory, null))
      if (caps.resources && caps.resources.subscribe) {
        subscribeButton = iconButton('bell', () => ui.btnSubscribe, { class: 'mcpi-btn' }, { compact: true })
        markSubscribed()
        subscribeButton.addEventListener('click', toggleSubscribed)
      }
    }
    return {
      pane: h(
        'div',
        { class: 'mcpi-item' },
        intro(resource.uri || resource.uriTemplate, resource.title || resource.name, resource.description, resource),
        resource.mimeType ? h('p', { class: 'mcpi-tags' }, h('span', { text: resource.mimeType })) : null,
        formEl,
        h('div', { class: 'mcpi-actions' }, run, subscribeButton),
        secretNote,
        endedNote,
        out.el,
        itemHistory && itemHistory.el,
      ),
      refresh: markSubscribed,
    }
  }

  return { tools, prompts, resources }
}
