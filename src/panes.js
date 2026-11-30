/*
 * What the right side shows for one item: a tool, a prompt, a resource or template. (The Debug tab is debug.js.)
 *   panes(ctx) → { tools(tool), prompts(prompt), resources(resource) }
 * The first three return { pane }. ctx is the page's view of the open server:
 *   ctx.cfg, ctx.ui                 options and strings
 *   ctx.current()                   the open server
 *   ctx.conn(), ctx.snap()          its connection (conn.js) and the lists last read from it
 *   ctx.connect(server, quiet)      connects again when the connection dropped
 *   ctx.renderHead()                redraws the server heading (status, timings)
 *   ctx.explain(error)              the error sentence shown to a person
 */
import { h, iconButton, setLabel } from './dom.js'
import { form } from './form.js'
import { output } from './output.js'

export function panes(ctx) {
  const { cfg, ui } = ctx
  const capsOf = () => (ctx.snap() && ctx.snap().info && ctx.snap().info.capabilities) || {}

  /* While a request runs, Cancel stands next to the button. It makes the SDK send notifications/cancelled. */
  async function call(out, button, method, params) {
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
    out.busy()
    const conn = ctx.conn()
    const abortController = new AbortController()
    const stop = iconButton('stop', 'Cancel', { class: 'mcpi-btn', onclick: () => abortController.abort() }, { compact: true })
    button.after(stop)
    try {
      if (conn.state !== 'connected') await ctx.connect(ctx.current(), true)
      const result = await conn.send(method, params, {
        signal: abortController.signal,
        onprogress: (progress) => out.progress(progress),
        resetTimeoutOnProgress: true,
      })
      out.show({ result, ms: conn.lastMs, reveal: true })
    } catch (error) {
      out.show({ error: abortController.signal.aborted ? 'Cancelled' : conn.state === 'failed' ? conn.error : ctx.explain(error), reveal: true })
    }
    stop.remove()
    button.disabled = false
    button.removeAttribute('aria-busy')
    ctx.renderHead()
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

  function intro(name, title, text) {
    const description = text ? h('p', { class: 'mcpi-desc is-clamped', text, title: ui.more }) : null
    if (description) description.addEventListener('click', () => description.classList.remove('is-clamped'))
    return [h('h3', null, h('code', { text: name }), title && title !== name ? h('span', { text: title }) : null), description]
  }

  function tools(tool) {
    const toolForm = form(tool.inputSchema, ui)
    const out = output(ui)
    const run = iconButton('play', 'Run', { class: 'mcpi-run' })
    /* A tool its server marks destructive runs on the second press: the first one says what it may do. */
    const risky = !!(tool.annotations && tool.annotations.destructiveHint === true)
    let armed = 0
    const disarm = () => {
      clearTimeout(armed)
      armed = 0
      setLabel(run, 'Run', 'play')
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
      call(out, run, 'tools/call', { name: tool.name, arguments: args })
    })
    /* Examples only fill in values. The answer comes from the server on Run (no stored answers are shown). */
    const examples = (cfg.servers.find((server) => server.key === ctx.current().key) || {}).examples || []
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
        intro(tool.name, tool.title || hints.title, tool.description),
        tags.length
          ? h(
              'p',
              { class: 'mcpi-tags' },
              tags.map((tag) => h('span', { text: tag })),
            )
          : null,
        toolExamples.length ? h('div', { class: 'mcpi-examples' }, h('span', { class: 'mcpi-examples-label', text: ui.examples }), toolExamples) : null,
        toolForm.el,
        h('div', { class: 'mcpi-actions' }, run),
        out.el,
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
    const run = iconButton('play', 'Get', { class: 'mcpi-run' })
    run.addEventListener('click', () => {
      const args = promptForm.check()
      if (args) call(out, run, 'prompts/get', { name: prompt.name, arguments: args })
    })
    return {
      pane: h(
        'div',
        { class: 'mcpi-item' },
        intro(prompt.name, prompt.title, prompt.description),
        promptForm.el,
        h('div', { class: 'mcpi-actions' }, run),
        out.el,
      ),
    }
  }

  function resources(resource) {
    const out = output(ui)
    const run = iconButton('book', 'Read', { class: 'mcpi-run' })
    const conn = ctx.conn()
    const caps = capsOf()
    let formEl = null
    let subscribeButton = null
    if (resource.uriTemplate) {
      const vars = [...resource.uriTemplate.matchAll(/\{([^}]+)\}/g)].map((match) => match[1])
      const simple = vars.length && vars.every((variable) => /^[\w.-]+$/.test(variable))
      if (simple) {
        const templateForm = form({ properties: Object.fromEntries(vars.map((variable) => [variable, { type: 'string' }])), required: vars }, ui)
        for (const formField of templateForm.fields) completer(formField, { type: 'ref/resource', uri: resource.uriTemplate })
        formEl = templateForm.el
        run.addEventListener('click', () => {
          const values = templateForm.check()
          if (!values) return
          call(out, run, 'resources/read', {
            uri: resource.uriTemplate.replace(/\{([^}]+)\}/g, (_, variable) => encodeURIComponent(values[variable] == null ? '' : values[variable])),
          })
        })
      } else {
        const uri = h('input', { type: 'text', value: resource.uriTemplate, spellcheck: 'false', autocomplete: 'off', 'aria-label': 'URI' })
        formEl = h('div', { class: 'mcpi-form' }, h('div', { class: 'mcpi-field' }, h('label', { text: 'uri' }), h('div', null, uri)))
        run.addEventListener('click', () => call(out, run, 'resources/read', { uri: uri.value.trim() }))
      }
    } else {
      run.addEventListener('click', () => call(out, run, 'resources/read', { uri: resource.uri }))
      if (caps.resources && caps.resources.subscribe) {
        subscribeButton = iconButton(
          conn.subs.has(resource.uri) ? 'bellOff' : 'bell',
          conn.subs.has(resource.uri) ? 'Unsubscribe' : 'Subscribe',
          { class: 'mcpi-btn', 'aria-pressed': conn.subs.has(resource.uri) ? 'true' : 'false' },
          { compact: true },
        )
        subscribeButton.addEventListener('click', async () => {
          subscribeButton.disabled = true
          subscribeButton.setAttribute('aria-busy', 'true')
          try {
            if (conn.state !== 'connected') await ctx.connect(ctx.current(), true)
            await conn.send(conn.subs.has(resource.uri) ? 'resources/unsubscribe' : 'resources/subscribe', { uri: resource.uri })
          } catch (error) {
            out.show({ error: ctx.explain(error) })
          }
          subscribeButton.disabled = false
          subscribeButton.removeAttribute('aria-busy')
          setLabel(subscribeButton, conn.subs.has(resource.uri) ? 'Unsubscribe' : 'Subscribe', conn.subs.has(resource.uri) ? 'bellOff' : 'bell')
          subscribeButton.setAttribute('aria-pressed', conn.subs.has(resource.uri) ? 'true' : 'false')
        })
      }
    }
    return {
      pane: h(
        'div',
        { class: 'mcpi-item' },
        intro(resource.uri || resource.uriTemplate, resource.title || resource.name, resource.description),
        resource.mimeType ? h('p', { class: 'mcpi-tags' }, h('span', { text: resource.mimeType })) : null,
        formEl,
        h('div', { class: 'mcpi-actions' }, run, subscribeButton),
        out.el,
      ),
    }
  }

  return { tools, prompts, resources }
}
