/*
 * What the right side shows for one item: a tool, a prompt, a resource or template. (The Debug tab is debug.js.)
 *   panes(ctx) → { tools(tool), prompts(prompt), resources(resource) }
 * Each returns { pane }, and a resource also refresh(), which shows its subscription as the connection has it now.
 * ctx is the page's view of the open server:
 *   ctx.cfg, ctx.ui                 options and strings
 *   ctx.current()                   the open server
 *   ctx.conn(), ctx.snap(server)    its connection (conn.js) and the lists last read from it (or from another server)
 *   ctx.connect(server)             waits for or makes the connection before a request, and throws (restarted) when it is not there
 *   ctx.renderHead()                redraws the server heading (status, timings)
 *   ctx.explain(error)              the error sentence shown to a person
 *   ctx.history                     the calls kept in this browser (history.js), or null when options.history is false
 *   ctx.shareTool(tool, texts)      opens the share popup for a tool link
 */
import { fold, h, iconButton, setLabel } from './dom.js'
import { lineIcon } from './icons.js'
import { form } from './form.js'
import { output } from './output.js'
import { openScreen, screenOf as toolScreen } from './app-screen.js'
import { historyEntry, valuesToRestore } from './history.js'
import { fillWords } from './lib.js'
import { failureOf } from './failure.js'
import { invisibleNote, itemFields } from './invisible-note.js'

export function panes(ctx) {
  const { cfg, ui } = ctx
  const capsOf = () => (ctx.snap() && ctx.snap().info && ctx.snap().info.capabilities) || {}

  /* While a request runs, Cancel stands next to the button. It makes the SDK send notifications/cancelled. */
  /* screenFor(answer, conn): a tool's screen to show under the answer (MCP Apps), or nothing. */
  async function call(out, button, method, params, itemHistory, formValues, screenFor) {
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
    out.busy()
    const server = ctx.current()
    const conn = ctx.conn()
    const abortController = new AbortController()
    const stop = iconButton('stop', ui.btnCancel, { class: 'mcpi-btn', onclick: () => abortController.abort() }, { compact: true })
    button.after(stop)
    let answer
    try {
      if (conn.state !== 'connected') await ctx.connect(server, true)
      const result = await conn.send(method, params, {
        signal: abortController.signal,
        onprogress: (progress) => out.progress(progress),
        resetTimeoutOnProgress: true,
      })
      answer = { result, ms: conn.lastMs }
    } catch (error) {
      if (abortController.signal.aborted) answer = { error: ui.cancelled }
      else if (error && error.restarted) answer = { error: error.message }
      else if (conn.state === 'failed') answer = { error: conn.error, failure: { kind: 'way' } }
      else answer = { error: ctx.explain(error), failure: failureOf(error, conn.trace.events) }
    }
    out.show(Object.assign({ reveal: true }, answer, screenFor ? { screen: screenFor(answer, conn) } : null))
    const stopHadFocus = document.activeElement === stop
    stop.remove()
    button.disabled = false
    button.removeAttribute('aria-busy')
    if (stopHadFocus) button.focus({ preventScroll: true })
    ctx.renderHead()
    if (itemHistory) itemHistory.keep(Object.assign({ server: server.url, kind: method, params, fill: formValues }, answer), conn.trace.scrub)
  }

  const timeOf = (at) => {
    const date = new Date(at)
    return date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString(cfg.lang) : date.toLocaleString(cfg.lang)
  }
  const preview = (value) => {
    const text = value == null || (typeof value === 'object' && !Object.keys(value).length) ? '' : JSON.stringify(value)
    return text.length > 90 ? text.slice(0, 89) + '…' : text
  }

  /*
   * The earlier calls of one tool, prompt or resource on the open server, under its answer. Pressing one puts its values back
   * in the form and shows the answer it got then, marked as from history (nothing is sent).
   */
  function pastCalls(kind, item, out, restore) {
    if (!ctx.history) return null
    const store = ctx.history
    const server = ctx.current().url
    const past = fold('', { cls: 'mcpi-more mcpi-past' })
    const note = h('p', { class: 'mcpi-hint is-shown' })
    const list = h('ol', { class: 'mcpi-past-list' })
    const clear = h('button', { type: 'button', class: 'mcpi-btn mcpi-icon-btn', title: ui.pastClear, 'aria-label': ui.pastClear }, lineIcon('close'))
    past.el.hidden = true
    past.body.append(note, list, h('div', { class: 'mcpi-past-end' }, clear))
    let seq = 0
    const showPastCall = (record) => {
      restore(valuesToRestore(record.fill))
      const answer = record.tooBig
        ? { result: { content: [{ type: 'text', text: ui.pastTooBig }] } }
        : { result: record.result, error: record.error, failure: record.failure }
      out.show(Object.assign(answer, { ms: record.ms, note: fillWords(ui.pastFrom, { v: timeOf(record.at) }), reveal: true }))
    }
    const row = (record) => {
      const failed = record.error != null || !!(record.result && record.result.isError)
      return h(
        'li',
        null,
        h(
          'button',
          { type: 'button', class: 'mcpi-past-row' + (failed ? ' is-err' : ''), onclick: () => showPastCall(record) },
          h('time', { datetime: new Date(record.at).toISOString(), text: timeOf(record.at) }),
          failed ? h('b', { text: ui.pastError }) : null,
          record.ms != null ? h('small', { text: record.ms + ' ms' }) : null,
          h('code', { text: preview(record.fill === undefined || record.fill === null ? record.params : record.fill) }),
        ),
      )
    }
    async function refresh() {
      const mine = ++seq
      const [records, persistent] = await Promise.all([store.list(server, kind, item), store.persistent()])
      if (mine !== seq) return
      past.setWords(fillWords(ui.past, { v: records.length }))
      note.textContent = persistent ? ui.pastNote : ui.pastNoteMemory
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
      async keep(call, scrub) {
        await store.add(historyEntry(Object.assign({}, call, { server, item }), scrub))
        refresh()
      },
    }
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
    const description = text ? h('p', { class: 'mcpi-desc is-clamped', text, title: ui.more }) : null
    if (description) description.addEventListener('click', () => description.classList.remove('is-clamped'))
    const unseen = invisibleNote(ui)
    unseen.show(itemFields(ui, item))
    return [
      h('h3', null, h('code', { text: name }), title && title !== name ? h('span', { text: title }) : null),
      description,
      unseen.el.hidden ? null : unseen.el,
    ]
  }

  function tools(tool, linkTexts) {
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
        open: () => openScreen({ frameUrl: cfg.appFrame, conn: () => conn, tools: toolsNow, tool, args, result: answer.result, ui, lang: cfg.lang }),
      }
    }
    const toolForm = form(tool.inputSchema, ui)
    if (linkTexts) toolForm.fill(linkTexts)
    const out = output(ui)
    const itemHistory = pastCalls('tools/call', tool.name, out, (args) => toolForm.set(args))
    const run = iconButton('play', ui.btnRun, { class: 'mcpi-run' })
    /* A tool its server marks destructive runs on the second press: the first one says what it may do. */
    const risky = !!(tool.annotations && tool.annotations.destructiveHint === true)
    let armed = 0
    const disarm = () => {
      clearTimeout(armed)
      armed = 0
      setLabel(run, ui.btnRun, 'play')
      run.classList.remove('is-sure')
    }
    run.addEventListener('click', () => {
      const args = toolForm.check()
      if (!args) return
      if (risky && !armed) {
        setLabel(run, ui.runSure, 'warn')
        run.classList.add('is-sure')
        armed = setTimeout(disarm, 6000)
        return
      }
      if (risky) disarm()
      call(out, run, 'tools/call', { name: tool.name, arguments: args }, itemHistory, args, screenUri ? (answer, conn) => screenOf(answer, conn, args) : null)
    })
    toolForm.onRunKey(() => run.click())
    const share = iconButton(
      'share',
      ui.btnShare,
      { class: 'mcpi-btn mcpi-tool-share', onclick: () => ctx.shareTool(tool, toolForm.typed()) },
      { compact: true },
    )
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
          text: typeof example.label === 'string' ? example.label : example.label[cfg.lang] || example.label.en,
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
        toolExamples.length ? h('div', { class: 'mcpi-examples' }, h('span', { class: 'mcpi-examples-label', text: ui.examples }), toolExamples) : null,
        toolForm.el,
        h('div', { class: 'mcpi-actions' }, run, share),
        out.el,
        itemHistory && itemHistory.el,
      ),
    }
  }

  function prompts(prompt) {
    const schema = { properties: {}, required: [] }
    for (const argument of prompt.arguments || []) {
      schema.properties[argument.name] = { type: 'string', description: argument.description }
      if (argument.required) schema.required.push(argument.name)
    }
    const promptForm = form(schema, ui)
    for (const formField of promptForm.fields) completer(formField, { type: 'ref/prompt', name: prompt.name })
    const out = output(ui)
    const itemHistory = pastCalls('prompts/get', prompt.name, out, (args) => promptForm.set(args))
    const run = iconButton('play', ui.btnGet, { class: 'mcpi-run' })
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
        out.el,
        itemHistory && itemHistory.el,
      ),
    }
  }

  function resources(resource) {
    const out = output(ui)
    const run = iconButton('book', ui.btnRead, { class: 'mcpi-run' })
    const conn = ctx.conn()
    const caps = capsOf()
    let formEl = null
    let subscribeButton = null
    /* Says whether this resource is subscribed now: a reconnect ends every subscription. */
    const markSubscribed = () => {
      if (!subscribeButton) return
      const on = conn.subs.has(resource.uri)
      setLabel(subscribeButton, on ? ui.btnUnsubscribe : ui.btnSubscribe, on ? 'bellOff' : 'bell')
      subscribeButton.setAttribute('aria-pressed', on ? 'true' : 'false')
    }
    /* What a call from history puts back: the template's values, or the address typed in. Set below, by the kind of resource. */
    let restore = () => {}
    const itemHistory = pastCalls('resources/read', resource.uri || resource.uriTemplate, out, (formValues) => restore(formValues))
    if (resource.uriTemplate) {
      const vars = [...resource.uriTemplate.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1])
      const simple = vars.length && vars.every((variable) => /^[\w.-]+$/.test(variable))
      if (simple) {
        const templateForm = form({ properties: Object.fromEntries(vars.map((variable) => [variable, { type: 'string' }])), required: vars }, ui)
        for (const formField of templateForm.fields) completer(formField, { type: 'ref/resource', uri: resource.uriTemplate })
        formEl = templateForm.el
        restore = (values) => templateForm.set(values)
        run.addEventListener('click', () => {
          const values = templateForm.check()
          if (!values) return
          const params = {
            uri: resource.uriTemplate.replace(/\{([^{}]+)\}/g, (_, variable) => encodeURIComponent(values[variable] == null ? '' : values[variable])),
          }
          call(out, run, 'resources/read', params, itemHistory, values)
        })
      } else {
        const uri = h('input', { type: 'text', value: resource.uriTemplate, spellcheck: 'false', autocomplete: 'off', 'aria-label': 'URI' })
        formEl = h('div', { class: 'mcpi-form' }, h('div', { class: 'mcpi-field' }, h('label', { text: 'uri' }), h('div', null, uri)))
        restore = (formValues) => {
          if (formValues && typeof formValues.uri === 'string') uri.value = formValues.uri
        }
        run.addEventListener('click', () => {
          const typed = uri.value.trim()
          call(out, run, 'resources/read', { uri: typed }, itemHistory, { uri: typed })
        })
      }
    } else {
      run.addEventListener('click', () => call(out, run, 'resources/read', { uri: resource.uri }, itemHistory, null))
      if (caps.resources && caps.resources.subscribe) {
        subscribeButton = iconButton('bell', ui.btnSubscribe, { class: 'mcpi-btn' }, { compact: true })
        markSubscribed()
        subscribeButton.addEventListener('click', async () => {
          subscribeButton.disabled = true
          subscribeButton.setAttribute('aria-busy', 'true')
          try {
            if (conn.state !== 'connected') await ctx.connect(ctx.current(), true)
            await conn.send(conn.subs.has(resource.uri) ? 'resources/unsubscribe' : 'resources/subscribe', { uri: resource.uri })
          } catch (error) {
            out.show(error && error.restarted ? { error: error.message } : { error: ctx.explain(error), failure: failureOf(error, conn.trace.events) })
          }
          subscribeButton.disabled = false
          subscribeButton.removeAttribute('aria-busy')
          markSubscribed()
        })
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
        out.el,
        itemHistory && itemHistory.el,
      ),
      refresh: markSubscribed,
    }
  }

  return { tools, prompts, resources }
}
