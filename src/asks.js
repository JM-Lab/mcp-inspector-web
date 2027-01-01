/*
 * What a server asks the person while it works, in boxes above the tabs: elicitation (a form, or an address to open) and
 * sampling (a model reply, written by hand).
 *   serverAsks({ ui, asks, pane, onCount }) → { elicit, elicitComplete, sample, count(connection), end(connection), forget(connection) }
 *     asks       the element the boxes go in. A press on Open or Accept counts once the box has been there for a moment (press-guard.js)
 *     pane()     the item pane, which gets the keyboard back when a box goes with it inside
 *     onCount()  called when a box goes up or goes: count(connection) says how many a connection has up
 *   sampleFacts(params, ui)   the limits and model preferences a sampling request sent, one line each
 *   sampleReply(text, model)  the reply that goes back to the server, or null when nothing was written
 *   addressLines(address, ui) an address to open (addressToOpen), written out with its host in bold, and what to know about that host
 *   showHost(box)             scrolls the address in a box on the page to its host
 */
import { CLIENT_INFO } from './conn.js'
import { focusedAt, h, iconButton, removeButton } from './dom.js'
import { lineIcon } from './icons.js'
import { form } from './form.js'
import { addressToOpen, looksLikeCredential, fillWords } from './lib.js'
import { guardPresses } from './press-guard.js'
import { say } from './words.js'

/* The sampling boxes of every inspector on the page, counted for their ids. */
let sampleCount = 0

export function sampleFacts(params, ui) {
  const facts = []
  const fact = (text) => facts.push(text)
  if (params.maxTokens != null) fact(fillWords(ui.sampleMaxTokens, { v: params.maxTokens }))
  if (params.temperature != null) fact(fillWords(ui.sampleTemperature, { v: params.temperature }))
  if (Array.isArray(params.stopSequences) && params.stopSequences.length)
    fact(fillWords(ui.sampleStop, { v: params.stopSequences.map((stop) => JSON.stringify(stop)).join(', ') }))
  const preferences = params.modelPreferences || {}
  const hints = (preferences.hints || []).map((hint) => hint && hint.name).filter(Boolean)
  if (hints.length) fact(fillWords(ui.sampleHints, { v: hints.join(', ') }))
  const priority = (name) => (preferences[name] == null ? '-' : preferences[name])
  if (['intelligencePriority', 'speedPriority', 'costPriority'].some((name) => preferences[name] != null))
    fact(fillWords(ui.samplePriorities, { i: priority('intelligencePriority'), s: priority('speedPriority'), c: priority('costPriority') }))
  if (params.includeContext && params.includeContext !== 'none') fact(fillWords(ui.sampleContext, { v: params.includeContext }))
  return facts
}

/* The text goes as written; only a reply that is all spaces counts as nothing. A model name left empty is this inspector's. */
export function sampleReply(text, model) {
  if (!String(text || '').trim()) return null
  return { role: 'assistant', content: { type: 'text', text: String(text) }, model: String(model || '').trim() || CLIENT_INFO.name, stopReason: 'endTurn' }
}

export function addressLines(address, ui) {
  const warning = (part, text) => h('p', { class: 'mcpi-hint is-shown is-warn mcpi-ask-' + part, text })
  return [
    h('p', { class: 'mcpi-ask-url' }, address.before, h('b', { text: address.host }), address.after),
    address.named ? warning('named', () => fillWords(ui.askUrlNamed, { v: address.host })) : null,
    address.punycode ? warning('punycode', () => ui.askUrlPunycode) : null,
  ].filter(Boolean)
}

/* An address longer than its block: what stands before the host (a long name and an @) does not keep it out of sight. */
export function showHost(box) {
  const block = box.querySelector('.mcpi-ask-url')
  const host = block.querySelector('b')
  const below = host.getBoundingClientRect().bottom - block.getBoundingClientRect().bottom
  if (host.textContent && below > 0) block.scrollTop = below + parseFloat(getComputedStyle(block).paddingBottom)
}

export function serverAsks({ ui, asks, pane, onCount }) {
  /* The questions a server is asking, per connection: answered with cancel when it reconnects or is removed, so no box answers a dead request. */
  const asking = new Map()
  const counted = () => onCount && onCount()
  const endAsks = (connection) => {
    for (const done of [...(asking.get(connection) || [])]) done({ action: 'cancel' })
  }
  /* The Open or Accept of each box. A new box may scroll the page, and so put that of an earlier one under a pointer. */
  const waiting = new Set()
  function putUp(box) {
    asks.append(box)
    for (const presses of waiting) presses.again()
  }
  /* A page scrolled by the person moves nothing. Beside a tool's screen it may be the screen that scrolls it, to bring Open under the next press. */
  const scrolled = () => (asks.getRootNode().querySelector('.mcpi-pane .mcpi-app-frame') ? { left: 0, top: 0 } : { left: window.scrollX, top: window.scrollY })
  function waitFor({ button, act }, box) {
    const presses = guardPresses(button, { box, act, gone: () => !box.isConnected, onGone: () => waiting.delete(presses), offset: scrolled })
    waiting.add(presses)
    presses.begin()
  }
  /* A box that goes with the keyboard in it hands it back to the item it was asked from, not to the top of the page. */
  const takeAway = (box) => {
    const hadFocus = box.contains(focusedAt(box))
    box.remove()
    const run = hadFocus && pane().querySelector('.mcpi-run')
    /* While the call still runs, Run is off and Cancel stands beside it. */
    if (run) (run.disabled ? run.nextElementSibling : run).focus({ preventScroll: true })
  }
  /* The server takes its request back, or the call it belongs to is cancelled. */
  const whenTakenBack = (signal, takenBack) => {
    if (!signal) return
    if (signal.aborted) queueMicrotask(takenBack)
    else signal.addEventListener('abort', takenBack, { once: true })
  }
  function elicit(connection, params, signal) {
    return new Promise((resolve) => {
      const openAsks = asking.get(connection) || asking.set(connection, new Set()).get(connection)
      let answered = false
      const answer = (result) => {
        answered = true
        resolve(result)
      }
      /* Takes the box away, answering with result when nothing was answered yet. */
      const done = (result) => {
        if (!openAsks.delete(done)) return
        counted()
        takeAway(box)
        answer(result)
      }
      const atAddress = params.mode === 'url'
      if (atAddress) done.elicitationId = params.elicitationId
      openAsks.add(done)
      counted()
      whenTakenBack(signal, () => !answered && done({ action: 'cancel' }))
      const title = h('p', { class: 'mcpi-label', text: () => fillWords(ui.askTitle, { v: connection.server.name }) })
      const head = h('div', { class: 'mcpi-ask-head' }, title)
      const question = atAddress ? addressQuestion(params, head, answer, done) : formQuestion(params, done)
      const box = h(
        'div',
        { class: 'mcpi-ask', role: 'group', 'aria-label': () => ui.labelAsk },
        head,
        h('p', { class: 'mcpi-ask-msg', text: params.message || (() => ui.elicit) }),
        question.parts,
      )
      putUp(box)
      if (atAddress) showHost(box)
      box.scrollIntoView({ block: 'nearest' })
      if (question.yes) waitFor(question.yes, box)
    })
  }

  /*
   * The server asks for a model's reply (sampling): the person reads what it sent and writes the reply in place of a model.
   * Declining, or the box going for any other reason, reaches the server as the error the specification gives for a refusal.
   */
  function sample(connection, params, signal) {
    return new Promise((resolve, reject) => {
      const openAsks = asking.get(connection) || asking.set(connection, new Set()).get(connection)
      const done = (result) => {
        if (!openAsks.delete(done)) return
        counted()
        takeAway(box)
        if (result.action === 'accept') resolve(result.reply)
        else reject(Object.assign(new Error('User rejected sampling request'), { code: -1 }))
      }
      openAsks.add(done)
      counted()
      whenTakenBack(signal, () => done({ action: 'cancel' }))
      /* Numbered apart, so two boxes (or two inspectors) on a page never share an id. */
      const number = ++sampleCount
      const reply = h('textarea', { id: 'mcpi-sample' + number + '-reply', rows: 4 })
      const model = h('input', { id: 'mcpi-sample' + number + '-model', type: 'text', value: CLIENT_INFO.name, spellcheck: 'false' })
      const empty = h('p', { id: reply.id + '-err', class: 'mcpi-field-err', role: 'alert', hidden: true, text: () => ui.sampleEmpty })
      reply.setAttribute('aria-describedby', empty.id)
      const send = () => {
        const written = sampleReply(reply.value, model.value)
        if (!written) {
          empty.hidden = false
          reply.focus()
          return
        }
        done({ action: 'accept', reply: written })
      }
      reply.addEventListener('input', () => (empty.hidden = true))
      reply.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) send()
      })
      const box = h(
        'div',
        { class: 'mcpi-ask mcpi-sample', role: 'group', 'aria-label': () => ui.labelSample },
        h('div', { class: 'mcpi-ask-head' }, h('p', { class: 'mcpi-label', text: () => fillWords(ui.sampleTitle, { v: connection.server.name }) })),
        h('p', { class: 'mcpi-ask-msg', text: () => ui.sample }),
        sampleMessages(params.messages),
        sampleDetails(params),
        h('label', { class: 'mcpi-lab mcpi-sample-reply' }, h('span', { text: () => ui.sampleReply }), reply),
        empty,
        h('label', { class: 'mcpi-lab mcpi-sample-model' }, h('span', { text: () => ui.sampleModel }), model),
        h(
          'div',
          { class: 'mcpi-actions' },
          iconButton('check', () => ui.btnSend, { class: 'mcpi-run', onclick: send }),
          iconButton('ban', () => ui.btnDecline, { class: 'mcpi-btn', onclick: () => done({ action: 'decline' }) }),
        ),
      )
      putUp(box)
      box.scrollIntoView({ block: 'nearest' })
    })
  }

  /* Each message with its role. A part that is not text (an image, audio, a tool's call) is named, not drawn. */
  function sampleMessages(messages) {
    const list = h('div', { class: 'mcpi-sample-msgs' })
    for (const message of Array.isArray(messages) ? messages : []) {
      const parts = [].concat(message.content || [])
      const said = h('div', { class: 'mcpi-sample-text' })
      for (const part of parts) {
        if (said.childNodes.length) said.append(' ')
        if (part && part.type === 'text') said.append(String(part.text))
        else
          said.append(h('span', { class: 'mcpi-sample-unseen', text: () => fillWords(ui.sampleUnseen, { v: (part && (part.mimeType || part.type)) || '?' }) }))
      }
      list.append(h('span', { class: 'mcpi-sample-role', text: String(message.role || '') }), said)
    }
    return list
  }

  /* What else the server sent: the system prompt folded, then the limits and preferences a model would be picked by. */
  function sampleDetails(params) {
    const facts = sampleFacts(params, ui).map((_, at) => h('li', { text: () => sampleFacts(params, ui)[at] }))
    const system = params.systemPrompt
      ? h('details', { class: 'mcpi-sample-system' }, h('summary', { text: () => ui.sampleSystem }), h('p', { text: params.systemPrompt }))
      : null
    return [system, facts.length ? h('ul', { class: 'mcpi-sample-facts' }, ...facts) : null].filter(Boolean)
  }

  /* The server says what it asked for at an address is finished: its box goes. One still waiting for an answer is cancelled, not accepted. */
  function elicitComplete(connection, elicitationId) {
    for (const done of [...(asking.get(connection) || [])]) if (done.elicitationId === elicitationId) done({ action: 'cancel' })
  }

  const refusals = (done) => [
    iconButton('ban', () => ui.btnDecline, { class: 'mcpi-btn', onclick: () => done({ action: 'decline' }) }),
    iconButton('close', () => ui.btnCancel, { class: 'mcpi-btn', onclick: () => done({ action: 'cancel' }) }),
  ]

  /* A question: { parts, yes }, what is drawn, and the button that agrees, if there is one: { button, act }. */
  function formQuestion(params, done) {
    const elicitForm = form(params.requestedSchema, ui)
    for (const formField of elicitForm.fields) {
      if (!looksLikeCredential(formField.name)) continue
      const warning = h('p', { id: formField.input.id + '-secret', class: 'mcpi-hint is-shown is-warn mcpi-ask-secret', text: () => ui.askSecret })
      formField.el.lastChild.append(warning)
      formField.input.setAttribute('aria-describedby', warning.id)
    }
    const button = iconButton('check', () => ui.btnAccept, { class: 'mcpi-run' })
    const act = () => {
      let content
      try {
        content = elicitForm.values()
      } catch (error) {
        return
      }
      done({ action: 'accept', content })
    }
    return { parts: [elicitForm.el, h('div', { class: 'mcpi-actions' }, button, refusals(done))], yes: { button, act } }
  }

  /* Nothing is loaded from the address before Open is pressed: it is only written out. */
  function addressQuestion(params, head, answer, done) {
    let answered = false
    const address = addressToOpen(params.url)
    const note = h('p', {
      class: 'mcpi-hint is-shown mcpi-ask-note' + (address.openable ? '' : ' is-warn'),
      role: 'status',
      text: () => (address.openable ? ui.askUrl : ui.askUrlNotHttps),
    })
    const actions = h('div', { class: 'mcpi-actions' })
    const opened = () => {
      if (answered) return
      answered = true
      answer({ action: 'accept' })
      /* A server of the 2026 revision gives no id, so it has no way to say it is finished. */
      say(note, () => (params.elicitationId ? ui.askUrlWaiting : ui.askUrlOpened))
      actions.remove()
      const close = removeButton(() => ui.close, { class: 'mcpi-ask-close' })
      close.addEventListener('click', () => done({ action: 'cancel' }))
      head.append(close)
      /* The pressed button is gone: the keyboard goes on from the one that closes the box. */
      close.focus()
    }
    /*
     * A link rather than window.open: a link the person presses is never held back as a pop-up, so "opened" is true when it is said,
     * and hovering it shows where it goes. A middle click opens it too.
     */
    const link = address.openable
      ? h(
          'a',
          { class: 'mcpi-run mcpi-ask-open', href: address.href, target: '_blank', rel: 'noopener noreferrer' },
          lineIcon('external', 15),
          h('span', { text: () => ui.btnOpen }),
        )
      : null
    actions.append(...[link, ...refusals(done)].filter(Boolean))
    return { parts: [...addressLines(address, ui), note, actions], yes: link && { button: link, act: opened } }
  }

  return {
    elicit,
    elicitComplete,
    sample,
    count: (connection) => (asking.get(connection) || []).size || 0,
    end: endAsks,
    /* A connection gone for good: its boxes are answered with cancel, and nothing more is kept for it. */
    forget(connection) {
      endAsks(connection)
      asking.delete(connection)
    },
  }
}
