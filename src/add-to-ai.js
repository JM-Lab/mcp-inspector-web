/*
 * Add an MCP server to an AI client: a UI component of its own. It knows nothing about the inspector and brings its own styles,
 * so any page that shows MCP servers can drop it in with one import.
 *
 *   import { addToAiButton } from 'mcp-inspector-web/add-to-ai'
 *   card.append(addToAiButton({ url: 'https://example.com/mcp', name: 'Example' }))
 *
 *   <script src="https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/dist/mcp-add-to-ai.js"></script>
 *   <mcp-add-to-ai registry="com.microsoft/microsoft-learn-mcp"></mcp-add-to-ai>      everything read from the MCP Registry
 *   <mcp-add-to-ai url="https://example.com/mcp" name="Example"></mcp-add-to-ai>     or given directly
 *
 *   addToAiButton(server, opts)    a button that opens the popup
 *   openAddToAi(server, opts)      the popup itself: pick a client, then add it in one click or follow the steps
 *                                  (a Promise when the server is given by registry name alone)
 *   fromRegistry(name, opts)       a server read from the MCP Registry by its name: { url, name, id, header, headerNames, headerExamples? }
 *   clientsFor(server)             per AI client, how to add this server (plain data, no DOM)
 *   defineAddToAi(tag)             registers the <mcp-add-to-ai> element (the script tag bundle does this on load)
 *     server   { url, name?, id?, header?, headerNames?, headerExamples?, headers?, oauth? }, or { id } alone to read the rest from the registry
 *              id is the MCP Registry name, header the name of a header token it needs (the first, when headerNames lists
 *              every one it needs), headerExamples what goes in one ({ name: 'Key <token>' }), headers the tokens themselves
 *              ({ name: value }, put in unless opts.secret is false), oauth that it signs in with OAuth
 *     opts     { lang: 'en' | 'ko', ui: { ...strings }, root: element to put the popup in (default document.body; in a shadow tree,
 *                the styles go to that tree), label,
 *                registryApi: the registry API (default the official one), icons: false or { clientId: url },
 *                mobile: true or false to override the phone or tablet check,
 *                shell: 'sh' or 'powershell', the shell the commands are written for at first (sh, on any computer, unless the person picked another),
 *                client: the client to open on, verified: say the server was checked and answers (and, with no client, to pick one),
 *                autoOpen: try that client's one-click link at once (the browser may ask, or need the button pressed),
 *                unlisted: the server came by a link and the page does not list it: a line says so, and autoOpen waits for the press,
 *                untried: the page did not connect to the server (a link that only adds): a line says so in place of verified's, and
 *                nothing is opened without a press,
 *                shareLink(client): a link of the page using this component, drawn as a copy button under each client
 *                a string, or a list of { url, label?, hint?, sheetHint?, icon? }: icon is one of plug, flask, copy; sheetHint is the tooltip
 *                where the button opens the share sheet,
 *                onShare(client): the page passes the server on its own way (the inspector's Share popup). A Share button then stands by the
 *                title, for whichever client the one who gets it picks (client is null), and by each client's name, for that client.
 *                No link of shareLink or install link is drawn then,
 *                shareOff: with onShare, why sharing is not possible yet; its buttons then stand turned off with this as their tooltip }
 *
 * The popup groups the clients (terminal agents, editors and IDEs, chat apps) under a search box.
 * On a phone or tablet only the chat apps (their websites) can be set up. The popup says so at the top, lists them first,
 * and marks the others Computer only: their one-click button is off, and their setup is still there to copy and send to a computer.
 *
 * Each client is added the most direct way it allows:
 *   link       one click: the client's own install link (VS Code, Cursor, Goose, Kiro, Visual Studio, LM Studio, Trae, Replit);
 *              these lead the list, and pressing the tile opens the link at once
 *   command    one command to run in a terminal (Claude Code, Codex, Gemini CLI, Copilot CLI, opencode, OpenClaw, Qwen Code, …)
 *   file       a config file to edit (Windsurf, Zed, Junie, Kilo Code, Continue, Crush, …)
 *   settings   steps in the app's settings, with what to paste (Claude, ChatGPT, Gemini, Le Chat, Perplexity, Warp, …)
 *
 * A token: a server set up with its own (headers: { name: value }, as in the inspector after you tested it) gets it put in,
 * so what you copy works as it is. A checkbox takes it out again, for passing the setup on to someone else.
 * A server given with only the header name gets <token> (or the client's own secret input) and a note to put yours in.
 * Styles are added to the page once, the first time the component is used. Colors follow --mcpi-* when the page sets them.
 */

import { STRINGS } from './add-to-ai-strings.js'
import {
  REGISTRY_API,
  fromRegistry,
  slugOf,
  ICONS,
  GROUPS,
  clientsFor,
  worksOnPhone,
  isMobileDevice,
  hasShareSheet,
  passOn,
  hostOf,
  withAddress,
  tokenHeadersOf,
  secretOf,
} from './add-to-ai-clients.js'
import { addStyle } from './add-to-ai-style.js'
import { closeByPressOutside, holdPage } from './page-hold.js'
import { initialsOf, hueOf } from './initials.js'
import { withParticles } from './particle.js'

export { STRINGS, REGISTRY_API, fromRegistry, slugOf, ICONS, GROUPS, clientsFor, worksOnPhone, isMobileDevice, hasShareSheet, passOn, initialsOf, hueOf }

function el(tag, attrs, ...children) {
  const element = document.createElement(tag)
  for (const [name, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue
    if (name === 'class') element.className = value
    else if (name === 'text') element.textContent = value
    else if (name.startsWith('on')) element.addEventListener(name.slice(2), value)
    else element.setAttribute(name, value === true ? '' : value)
  }
  for (const child of children.flat()) if (child != null && child !== false) element.append(child)
  return element
}

/* A client's icon. With none on the CDN, or when it cannot load, the tile shows one made from its name. */
function iconOf(id, opts, label) {
  if (opts.icons === false) return null
  const own = opts.icons && opts.icons[id]
  const icon = own ? { src: own } : ICONS[id]
  const box = el('span', { class: 'mcpi-addto-ico', 'aria-hidden': 'true', 'data-icon': icon ? icon.src : '' })
  const letter = () => {
    box.className = 'mcpi-addto-ico is-letter'
    box.style.cssText = `background:hsl(${hueOf(label || id)} 62% 46%)`
    box.replaceChildren(initialsOf(label || id))
  }
  if (!icon) {
    letter()
    return box
  }
  if (icon.mono) {
    /* Drawn in the text color through a mask. A mask that fails shows nothing, so load it once as an image to know. */
    box.classList.add('is-mono')
    box.style.cssText = `-webkit-mask:url("${icon.src}") center/contain no-repeat;mask:url("${icon.src}") center/contain no-repeat`
    const probe = new Image()
    probe.onerror = letter
    probe.src = icon.src
  } else {
    const img = el('img', { src: icon.src, alt: '', width: '22', height: '22', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' })
    img.addEventListener('error', letter)
    box.append(img)
  }
  return box
}

/*
 * Calls missed() when the page keeps focus for `ms` after an install link was pressed, which is what happens
 * when no app takes the link. Leaving the page (blur, or the tab hidden) means something opened.
 */
export function watchOpen(missed, ms = 2500, win = typeof window !== 'undefined' ? window : null) {
  if (!win) return
  let left = false
  const away = () => {
    left = true
  }
  const hidden = () => {
    if (win.document.visibilityState === 'hidden') left = true
  }
  win.addEventListener('blur', away)
  win.document.addEventListener('visibilitychange', hidden)
  win.setTimeout(() => {
    win.removeEventListener('blur', away)
    win.document.removeEventListener('visibilitychange', hidden)
    if (!left) missed()
  }, ms)
}

/* Line icons in the text color, drawn the same way as the inspector's own (close, copy, and the check after copying). */
const LINES = {
  /* Add to AI: a spark (the usual sign for AI) with a small plus, the same as the inspector's. */
  ai: ['M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z', 'M19 15v5', 'M16.5 17.5h5'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  copy: ['M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z', 'M16 5V4a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  share: ['M12 15V3', 'M8 7l4-4 4 4', 'M8 11H6a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-2'],
  retry: ['M20 12a8 8 0 1 1-2.34-5.66', 'M20 4v4h-4'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  /* A plug with a spark in it: the connect link. A flask: a link to a page where the server can be tried (the inspector's own). */
  plug: ['M9 2v5', 'M15 2v5', 'M6 7h12v4a6 6 0 0 1-12 0V7z', 'M12 17v5', 'M12.8 8.6l-2.2 2.9h2.8l-2.2 2.9'],
  flask: ['M9 3h6', 'M10 3v6l-5.2 9a2 2 0 0 0 1.7 3h11a2 2 0 0 0 1.7-3L14 9V3', 'M7.5 15h9'],
  /* A globe: a client's website, the same as the inspector's. */
  globe: [
    'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17',
    'M3.5 12h17',
    'M12 3.5c2.6 2.4 3.6 5.2 3.6 8.5s-1 6.1-3.6 8.5c-2.6-2.4-3.6-5.2-3.6-8.5s1-6.1 3.6-8.5',
  ],
}
const closeIcon = () => lineIcon('close', 18)
function lineIcon(name, size = 16) {
  const svgNamespace = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(svgNamespace, 'svg')
  for (const [attribute, value] of Object.entries({ viewBox: '0 0 24 24', width: String(size), height: String(size), 'aria-hidden': 'true' }))
    svg.setAttribute(attribute, value)
  for (const pathData of LINES[name]) {
    const path = document.createElementNS(svgNamespace, 'path')
    for (const [attribute, value] of Object.entries({ d: pathData, fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }))
      path.setAttribute(attribute, value)
    svg.append(path)
  }
  return svg
}

const LAST_CLIENT_KEY = 'mcpi:add-to-ai:last'
const remembered = () => {
  try {
    return localStorage.getItem(LAST_CLIENT_KEY)
  } catch (error) {
    return null
  }
}
const remember = (id) => {
  try {
    localStorage.setItem(LAST_CLIENT_KEY, id)
  } catch (error) {
    /* storage blocked */
  }
}

/* The shell picked over a command: kept, so the next popup writes for it too. bash and the like unless one was picked, on any computer. */
const SHELL_KEY = 'mcpi:add-to-ai:shell'
const SHELLS = ['sh', 'powershell']
const pickedShell = () => {
  try {
    return localStorage.getItem(SHELL_KEY)
  } catch (error) {
    return null
  }
}
const keepShell = (shell) => {
  try {
    localStorage.setItem(SHELL_KEY, shell)
  } catch (error) {
    /* storage blocked */
  }
}

const stringsOf = (opts) => Object.assign({}, STRINGS.en, STRINGS[opts.lang], opts.ui)

export function openAddToAi(server, opts = {}) {
  if (!server.url) return withAddress(server, opts).then((found) => openAddToAi(found, opts))
  addStyle(opts.root)
  const strings = stringsOf(opts)
  const fill = (template, values = {}) =>
    withParticles(template.replace(/\{(\w+)\}/g, (placeholder, name) => (values[name] != null ? values[name] : placeholder)))
  const mobile = opts.mobile != null ? !!opts.mobile : isMobileDevice()
  /* On a phone the links made here open the share sheet, to send them in a chat app; elsewhere they are copied. */
  const sheet = hasShareSheet(typeof navigator !== 'undefined' ? navigator : {}, mobile)
  const hasSecret = tokenHeadersOf(server).some((name) => secretOf(server, name))
  let withSecret = hasSecret && opts.secret !== false
  let shell = [pickedShell(), opts.shell].find((given) => SHELLS.includes(given)) || 'sh'
  let clients = clientsFor(server, { secret: withSecret, shell })
  const headerList = tokenHeadersOf(server).join(', ')
  const title = server.name || hostOf(server.url)
  const asked = opts.client ? clients.find((client) => client.id === opts.client) : null

  /* An icon; the word is its tooltip and its name for screen readers, and turns to "Copied" with a check for a moment. */
  const copyIcon = (text, label) => {
    const button = el('button', { type: 'button', class: 'mcpi-addto-copy is-icon', 'data-copy': text })
    const show = (icon, word) => {
      button.replaceChildren(lineIcon(icon))
      button.title = word
      button.setAttribute('aria-label', word)
      button.classList.toggle('is-done', icon === 'check')
    }
    show('copy', label)
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(text)
        show('check', strings.copied)
      } catch (error) {
        show('close', label)
      }
      setTimeout(() => show('copy', label), 1500)
    })
    return button
  }
  const copyable = (text) => el('div', { class: 'mcpi-addto-code' }, el('pre', { text }), copyIcon(text, strings.copy))

  const act = (tag, icon, text, attrs = {}) =>
    el(tag, Object.assign({}, attrs, { class: ('mcpi-addto-go is-quiet ' + (attrs.class || '')).trim() }), lineIcon(icon), el('span', { text }))
  const newTab = (href, cls) => ({ href, target: '_blank', rel: 'noopener', class: cls })
  /*
   * A button that passes a link on and explains in its tooltip what the link is: copied, saying Copied with a check for a moment,
   * or on a phone sent through the share sheet (sheetHint is then its tooltip).
   */
  const copyAct = (icon, text, value, hint, cls, sheetHint) => {
    const button = act('button', icon, text, {
      type: 'button',
      class: cls,
      'data-copy': value,
      'data-share': sheet ? '' : null,
      title: sheet ? sheetHint || hint : hint,
    })
    button.addEventListener('click', async () => {
      const word = button.querySelector('span')
      let outcome
      try {
        outcome = await passOn(value, sheet)
      } catch (error) {
        return
      }
      if (outcome !== 'copied') return
      button.replaceChildren(lineIcon('check'), el('span', { text: strings.copied }))
      button.classList.add('is-done')
      setTimeout(() => {
        button.replaceChildren(lineIcon(icon), word)
        button.classList.remove('is-done')
      }, 1500)
    })
    return button
  }
  /* It passes this screen on, so it has the screen's own sign and name. */
  const shareButton = (client, text) =>
    typeof opts.onShare === 'function'
      ? act('button', 'ai', client ? fill(strings.shareOne, { v: client.label }) : strings.shareAll, {
          type: 'button',
          class: 'mcpi-addto-pass',
          title: text,
          'aria-label': text,
          onclick: () => opts.onShare(client),
          ...(opts.shareOff ? { disabled: true, title: opts.shareOff, 'aria-label': opts.shareOff } : {}),
        })
      : null
  /* A client's title row, like the popup's: its name and its website, and passing it on at the end. What follows is only how to add it. */
  const clientHead = (client) => {
    const website = fill(strings.getIt, { v: client.label })
    return el(
      'div',
      { class: 'mcpi-addto-client' },
      el('b', { text: client.label }),
      client.get ? el('a', Object.assign(newTab(client.get, 'mcpi-addto-get'), { title: website, 'aria-label': website }), lineIcon('globe')) : null,
      shareButton(client, fill(strings.shareFor, { v: client.label })),
    )
  }
  /*
   * A link the page using this component makes (opts.shareLink(client)).
   * The component draws the button only; what the link is belongs to that page.
   */
  const shared = (client) => {
    const offered = typeof opts.shareLink === 'function' && !opts.onShare ? opts.shareLink(client) : null
    return []
      .concat(offered || [])
      .map((link) => (typeof link === 'string' ? { url: link } : link))
      .filter((link) => link && link.url)
      .map((link) =>
        copyAct(
          LINES[link.icon] ? link.icon : 'plug',
          link.label || fill(strings.shareThis, { v: client.label }),
          link.url,
          link.hint || fill(strings.shareThisHint, { v: client.label }),
          'mcpi-addto-share is-' + (LINES[link.icon] ? link.icon : 'plug'),
          link.sheetHint || fill(strings.shareThisSheet, { v: client.label }),
        ),
      )
  }

  function detail(client) {
    const parts = [clientHead(client)]
    let openLink = null
    const away = mobile && !worksOnPhone(client)
    /* On a phone, say first that this one is for a computer; what to copy still follows. */
    if (away) parts.push(el('p', { class: 'mcpi-addto-away', text: fill(strings.mobileNo, { v: client.label }) }))
    if (mobile && worksOnPhone(client)) parts.push(el('p', { class: 'mcpi-addto-hint', text: fill(strings.mobileWeb, { v: client.label }) }))
    if (client.kind === 'link') {
      /*
       * Pressing the tile already opened the link, so there is no second add button: what shows is what it did,
       * what to do when nothing opened, and the file to edit by hand.
       */
      const manual = el(
        'details',
        { class: 'mcpi-addto-manual', open: away },
        el('summary', { text: strings.manual }),
        el('p', { class: 'mcpi-addto-hint' }, el('code', { text: client.file })),
        copyable(client.code),
      )
      const missed = el('p', { class: 'mcpi-addto-away is-error', hidden: true, role: 'status', text: fill(strings.notOpened, { v: client.label }) })
      const web = /^https:/.test(client.link)
      if (!away) {
        const attrs = Object.assign(web ? newTab(client.link) : { href: client.link }, { class: 'mcpi-addto-open' })
        openLink = tried.has(client.id) ? act('a', 'retry', strings.tryAgain, attrs) : act('a', 'external', fill(strings.openApp, { v: client.label }), attrs)
        /*
         * An install link opens the app, or a browser prompt asking to. Either takes focus from the page.
         * When nothing does within a few seconds, the app is likely missing: say so and open the by-hand setup.
         * A web page link (Kiro, Visual Studio, Replit) opens a tab that hands on to the app, so there is nothing to watch.
         */
        /* Only the latest press may say that nothing opened: an earlier press's wait must not bring the notice back over a new try. */
        let tries = 0
        openLink.addEventListener('click', () => {
          linkTried = true
          if (!tried.has(client.id)) {
            tried.add(client.id)
            openLink.replaceChildren(lineIcon('retry'), el('span', { text: strings.tryAgain }))
          }
          const thisTry = ++tries
          missed.hidden = true
          if (!web)
            watchOpen(() => {
              if (thisTry === tries) {
                missed.hidden = false
                manual.open = true
              }
            })
        })
      }
      parts.push(
        away ? null : el('p', { class: 'mcpi-addto-hint', text: fill(strings.linkHint, { v: client.label }) }),
        openLink ? el('div', { class: 'mcpi-addto-row' }, openLink) : null,
        client.secretInLink && !away
          ? el('p', { class: 'mcpi-addto-note', 'data-warn': 'link-secret', text: fill(strings.linkSecret, { v: client.label }) })
          : null,
        missed,
        manual,
      )
    } else if (client.kind === 'command') {
      parts.push(el('div', { class: 'mcpi-addto-run' }, el('p', { text: strings.run }), shellPicker()), copyable(client.code))
    } else if (client.kind === 'file') {
      parts.push(el('p', null, strings.openFile + ' ', el('code', { text: client.file })), copyable(client.code))
    } else {
      const steps = strings[client.steps] || []
      parts.push(
        el(
          'ol',
          { class: 'mcpi-addto-steps' },
          steps.map((step) => el('li', { text: step })),
        ),
        copyable(client.code),
      )
    }
    /* An app that takes one header is told that one, not the ones the next note says it leaves out. */
    const taken = client.dropped
      ? tokenHeadersOf(server)
          .filter((name) => !client.dropped.includes(name))
          .join(', ')
      : headerList
    if (client.note) parts.push(el('p', { class: 'mcpi-addto-note', text: fill(strings[client.note], { v: client.label, h: taken, env: client.env }) }))
    if (client.dropped)
      parts.push(
        el('p', {
          class: 'mcpi-addto-note',
          'data-warn': 'one-header',
          text: fill(strings[client.droppedNote || 'oneHeader'], { v: client.label, list: client.dropped.join(', ') }),
        }),
      )
    /* Where to look, in the client, to see that the server is connected: a command to type, or a place in its settings. */
    if (client.check)
      parts.push(
        el(
          'p',
          { class: 'mcpi-addto-hint mcpi-addto-check' },
          strings.checkIt + ' ',
          strings[client.check] ? strings[client.check] : el('code', { text: client.check }),
        ),
      )
    /*
     * One row of buttons for every client: open its settings, and where the page has no Share of its own (onShare),
     * the link it offers or the install link to send (never when it holds your token).
     */
    const settings =
      client.kind === 'settings' && client.settings ? act('a', 'external', fill(strings.openSettings, { v: client.label }), newTab(client.settings)) : null
    /*
     * One link to pass on, never two: the page's own (shareLink, which opens the server, tests it and comes back here),
     * or else, with none given, the client's install link itself (never when it holds your token).
     */
    const share = shared(client)
    const install =
      !share.length && !opts.onShare && client.kind === 'link' && !client.secretInLink && !(mobile && !worksOnPhone(client))
        ? copyAct(
            'copy',
            strings.copyInstall,
            client.link,
            fill(strings.copyInstallHint, { v: client.label }),
            'mcpi-addto-install',
            fill(strings.shareInstallHint, { v: client.label }),
          )
        : null
    const row = [settings, ...share, install].filter(Boolean)
    if (row.length) parts.push(el('div', { class: 'mcpi-addto-row mcpi-addto-acts' }, row))
    return parts
  }

  /* Which shell the command is for: the commands are written again for the one pressed, and the pick is kept. */
  const shellPicker = () =>
    el(
      'div',
      { class: 'mcpi-addto-shell', role: 'group', 'aria-label': strings.shell },
      SHELLS.map((option) =>
        el('button', {
          type: 'button',
          'data-shell': option,
          'aria-pressed': String(option === shell),
          text: strings[option === 'sh' ? 'shellSh' : 'shellPowershell'],
          onclick: () => {
            if (option === shell) return
            shell = option
            keepShell(shell)
            clients = clientsFor(server, { secret: withSecret, shell })
            choose(pane.dataset.client)
            const pressed = pane.querySelector('.mcpi-addto-shell [data-shell="' + option + '"]')
            if (pressed) pressed.focus()
          },
        }),
      ),
    )

  const pane = el('div', { class: 'mcpi-addto-detail', 'aria-live': 'polite' })
  let linkTried = false
  /* The clients whose install link was opened in this popup: from then on its button says to try again, also when the pane is drawn anew. */
  const tried = new Set()
  const tiles = el('div', { class: 'mcpi-addto-groups', role: 'group', 'aria-label': strings.pick })
  const tileEls = () => [...tiles.querySelectorAll('.mcpi-addto-tile')]
  /* A server with its own token: put it in, or not (to pass the setup on to someone else). */
  const secretBox = hasSecret
    ? el(
        'label',
        { class: 'mcpi-addto-secret' },
        el('input', {
          type: 'checkbox',
          checked: withSecret,
          onchange: (event) => {
            withSecret = event.target.checked
            clients = clientsFor(server, { secret: withSecret, shell })
            if (pane.dataset.client) choose(pane.dataset.client)
          },
        }),
        el('span', null, el('b', { text: strings.withSecret }), el('small', { text: strings.withSecretHint })),
      )
    : null
  /*
   * The picked client's way to add it opens right under the row its tile is in, across the whole row.
   * Rows depend on the popup's width, so it is placed again when the window resizes or a search hides tiles.
   */
  function place() {
    const picked = tiles.querySelector('.mcpi-addto-tile.is-on')
    if (!picked || picked.hidden || picked.closest('[hidden]')) {
      none.after(pane)
      return
    }
    let last = picked
    for (const tile of picked.parentElement.querySelectorAll('.mcpi-addto-tile')) if (!tile.hidden && tile.offsetTop === picked.offsetTop) last = tile
    if (last.nextElementSibling !== pane) last.after(pane)
  }
  /*
   * A one-click client is added by the press on its tile itself: its link opens at once, and what shows under it is for when nothing opens
   * (Try again is there). The popup opens with a client already open, so the first press on that one adds it too.
   */
  function start() {
    const installLink = pane.querySelector('a.mcpi-addto-open')
    if (installLink) installLink.click()
  }
  function choose(id) {
    const client = clients.find((candidate) => candidate.id === id) || clients[0]
    for (const tile of tileEls()) {
      const isPicked = tile.dataset.client === client.id
      tile.classList.toggle('is-on', isPicked)
      tile.setAttribute('aria-expanded', isPicked ? 'true' : 'false')
      tile.tabIndex = isPicked ? 0 : -1
    }
    linkTried = false
    pane.hidden = false
    pane.dataset.client = client.id
    pane.replaceChildren(...detail(client).filter(Boolean))
    place()
    remember(client.id)
  }
  /* The tile stays the one Tab reaches, so the keyboard is where it was. */
  function foldUp() {
    const open = tiles.querySelector('.mcpi-addto-tile.is-on')
    open.classList.remove('is-on')
    open.setAttribute('aria-expanded', 'false')
    pane.hidden = true
    pane.dataset.client = ''
    pane.replaceChildren()
  }
  /* A closed tile opens; the open one folds up, except a one-click client not added yet: the press is to add it. */
  function press(client, adds) {
    const isOpen = pane.dataset.client === client.id
    if (isOpen && (!adds || linkTried)) return foldUp()
    if (!isOpen) choose(client.id)
    if (adds) start()
  }
  /*
   * The clients with a one-click link come first, in a group of their own (editors before agents); the rest follow in their groups.
   * On a phone the chat apps lead, since only they can be set up there.
   */
  const LINK_ORDER = ['editor', 'app', 'agent']
  const groupOf = (client) => (client.kind === 'link' ? 'link' : client.group)
  const all = ['link'].concat(GROUPS)
  const groups = mobile ? ['app'].concat(all.filter((group) => group !== 'app')) : all
  const inGroup = (group) =>
    clients
      .filter((client) => groupOf(client) === group)
      .sort((first, second) => (group === 'link' ? LINK_ORDER.indexOf(first.group) - LINK_ORDER.indexOf(second.group) : 0))
  const order = groups.flatMap(inGroup)
  tiles.append(
    ...groups.map((group) =>
      el(
        'section',
        { class: 'mcpi-addto-group', 'data-group': group },
        el('p', { class: 'mcpi-addto-group-name', text: strings['g_' + group] }),
        el(
          'div',
          { class: 'mcpi-addto-tiles' },
          inGroup(group).map((client) => {
            const away = mobile && !worksOnPhone(client)
            return el(
              'button',
              {
                type: 'button',
                class: 'mcpi-addto-tile' + (away ? ' is-away' : ''),
                'aria-expanded': 'false',
                'data-client': client.id,
                'data-find': (client.label + ' ' + client.id + ' ' + strings['g_' + group] + ' ' + strings['g_' + client.group]).toLowerCase(),
                onclick: () => press(client, client.kind === 'link' && !away),
              },
              iconOf(client.id, opts, client.label),
              el('b', { text: client.label }),
              el('span', { text: away ? strings.computerOnly : client.kind === 'link' ? strings.tapAdds : strings[client.kind] }),
            )
          }),
        ),
      ),
    ),
  )
  /*
   * Keys: Tab reaches one tile (the open one, or the last that was), arrows move through the tiles that show (in reading order),
   * Home and End go to the first and last. Moving opens.
   */
  tiles.addEventListener('keydown', (event) => {
    const shown = tileEls().filter((tile) => !tile.hidden && !tile.closest('[hidden]'))
    const at = shown.indexOf(tiles.getRootNode().activeElement)
    if (at < 0) return
    const target = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: shown.length - 1 }[event.key]
    if (target == null) return
    event.preventDefault()
    const tile = shown[(target + shown.length) % shown.length]
    choose(tile.dataset.client)
    tile.focus()
  })
  const none = el('p', { class: 'mcpi-addto-hint', hidden: true, text: strings.noMatch })
  /* Typing narrows the tiles (and empty groups hide); Enter picks the first one left. */
  const search = el('input', {
    type: 'search',
    class: 'mcpi-addto-search',
    placeholder: strings.search,
    'aria-label': strings.search,
    autocomplete: 'off',
    spellcheck: 'false',
  })
  search.addEventListener('input', () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
    for (const tile of tileEls()) tile.hidden = !words.every((word) => tile.dataset.find.includes(word))
    for (const section of tiles.children) section.hidden = ![...section.querySelectorAll('.mcpi-addto-tile')].some((tile) => !tile.hidden)
    none.hidden = tileEls().some((tile) => !tile.hidden)
    place()
  })
  search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    const first = tileEls().find((tile) => !tile.hidden)
    if (first) choose(first.dataset.client)
  })

  const authLine = headerList ? fill(strings.anyHeader, { h: headerList }) : server.oauth ? strings.anyOauth : ''
  /* The address stands once, under the title: which server this is, and what to copy for a client that is not listed. */
  const address = el(
    'div',
    { class: 'mcpi-addto-server' },
    el('div', { class: 'mcpi-addto-address' }, el('code', { text: server.url }), copyIcon(server.url, strings.copyAddress)),
    authLine ? el('p', { class: 'mcpi-addto-hint mcpi-addto-auth', text: authLine }) : null,
  )

  const unlisted = opts.unlisted ? el('p', { id: 'mcpi-addto-unlisted', class: 'mcpi-addto-away mcpi-addto-unlisted', text: strings.unlisted }) : null
  const untried = opts.untried
    ? el('p', { id: 'mcpi-addto-untried', class: 'mcpi-addto-away mcpi-addto-untried', text: fill(strings.addUntried, { s: title }) })
    : null
  const cautions = [untried, unlisted].filter(Boolean)
  const dialog = el(
    'dialog',
    { class: 'mcpi-addto', 'aria-label': fill(strings.title, { v: title }), 'aria-describedby': cautions.map((caution) => caution.id).join(' ') || null },
    el(
      'div',
      { class: 'mcpi-addto-head' },
      el('h2', { text: fill(strings.title, { v: title }) }),
      shareButton(null, strings.sharePick),
      el(
        'button',
        { type: 'button', class: 'mcpi-addto-close', 'aria-label': strings.close, title: strings.close, onclick: () => dialog.close() },
        closeIcon(),
      ),
      address,
    ),
    mobile ? el('p', { class: 'mcpi-addto-mobile', text: strings.mobileBanner }) : null,
    untried ||
      (opts.verified
        ? el('p', {
            class: 'mcpi-addto-ok',
            role: 'status',
            text: asked ? fill(strings.verified, { s: title, v: asked.label }) : fill(strings.verifiedPick, { s: title }),
          })
        : null),
    unlisted,
    el('p', { class: 'mcpi-addto-label', text: strings.pick }),
    search,
    tiles,
    none,
    secretBox,
  )
  closeByPressOutside(dialog)
  /* Focus goes back to what opened the popup (the button on a card), so the keyboard is where it was. */
  const opener = (opts.root || document.body).getRootNode().activeElement
  const onResize = () => place()
  window.addEventListener('resize', onResize)
  const releasePage = holdPage()
  dialog.addEventListener('close', () => {
    window.removeEventListener('resize', onResize)
    releasePage()
    dialog.remove()
    if (opener && opener.isConnected && opener.focus) opener.focus()
  })
  ;(opts.root || document.body).append(dialog)
  /* The client asked for (a link's &to=), else the one picked last, unless this is a phone and it needs a computer. */
  const last = clients.find((client) => client.id === remembered())
  choose(asked ? asked.id : last && !(mobile && !worksOnPhone(last)) ? last.id : order[0].id)
  dialog.showModal()
  search.focus()
  /* Rows are known only once it shows: place the way to add it under the picked tile's row, and bring the tile into view. */
  place()
  const pickedTile = tiles.querySelector('.mcpi-addto-tile.is-on')
  if (pickedTile && pickedTile.scrollIntoView) pickedTile.scrollIntoView({ block: 'nearest' })
  /*
   * Handing on: try the one-click link at once. The browser may open the app, ask first, or do nothing without a press;
   * the button stays there, and when nothing opens the popup says so and shows the setup to add by hand.
   * A web page link (Kiro, Visual Studio) would be a blocked pop-up, so it waits for the press.
   * So does a server only a link vouches for: whoever sent the link would be adding it, not the person.
   */
  if (asked && opts.autoOpen && !opts.unlisted && !opts.untried && asked.kind === 'link' && !mobile && !/^https:/.test(asked.link)) {
    const installLink = pane.querySelector('a.mcpi-addto-open')
    if (installLink) installLink.click()
  }
  return dialog
}

/** The trigger's look: the spark icon and its words, like every action button. */
const trigger = (text, attrs) => el('button', Object.assign({ type: 'button' }, attrs), lineIcon('ai', 15), el('span', { text }))

export function addToAiButton(server, opts = {}) {
  addStyle(opts.root)
  const strings = stringsOf(opts)
  const button = trigger(opts.label || strings.button, { class: opts.class || 'mcpi-addto-trigger', title: strings.button })
  const say = (text) => {
    button.querySelector('span').textContent = text
  }
  button.addEventListener('click', async (event) => {
    event.stopPropagation()
    if (server.url) {
      openAddToAi(server, opts)
      return
    }
    /* Given by registry name alone: look it up on the first press. */
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
    say(strings.loading)
    try {
      server = await withAddress(server, opts)
      button.disabled = false
      say(opts.label || strings.button)
      openAddToAi(server, opts)
    } catch (error) {
      /* Not there or retired stays so; a registry that did not answer can be asked again with the next press. */
      const final = !!(error.inactive || error.missing)
      button.disabled = final
      say(error.inactive ? strings.inactive : final ? strings.notFound : strings.retry)
    }
    button.removeAttribute('aria-busy')
  })
  return button
}

/*
 * <mcp-add-to-ai registry="io.github.x/y" lang="ko" label="…"></mcp-add-to-ai>
 * <mcp-add-to-ai url="…" name="…" header="X-API-Key"></mcp-add-to-ai>
 * Draws the same button in place (no shadow DOM, so the page can style it). Given a registry name alone, it reads the address,
 * title and needed header from the registry first (registry-api="…" points at another registry), and says so when it is not there.
 */
export function defineAddToAi(tag = 'mcp-add-to-ai') {
  if (typeof customElements === 'undefined' || customElements.get(tag)) return
  customElements.define(
    tag,
    class extends HTMLElement {
      static get observedAttributes() {
        return ['url', 'name', 'registry', 'header', 'lang', 'label', 'registry-api']
      }
      connectedCallback() {
        this.render()
      }
      attributeChangedCallback() {
        if (this.isConnected) this.render()
      }
      async render() {
        /* Every render is the newest: a registry answer still on its way for an earlier one is dropped. */
        const thisRender = (this.seq = (this.seq || 0) + 1)
        delete this.dataset.state
        const attribute = (name) => this.getAttribute(name) || undefined
        const opts = { lang: attribute('lang'), label: attribute('label'), registryApi: attribute('registry-api') }
        const given = { url: attribute('url'), name: attribute('name'), id: attribute('registry'), header: attribute('header') }
        if (!given.url && !given.id) {
          this.replaceChildren()
          return
        }
        /* The button is styled where this element is, which may be a shadow tree. The popup goes to the page, and is styled there. */
        addStyle(this)
        if (given.url) {
          this.replaceChildren(addToAiButton(given, opts))
          return
        }
        /* Registry name alone: a waiting button, then the real one (or why there is none). A newer render wins. */
        const strings = stringsOf(opts)
        this.dataset.state = 'loading'
        this.replaceChildren(trigger(strings.loading, { class: 'mcpi-addto-trigger', disabled: true, 'aria-busy': 'true' }))
        try {
          const found = await fromRegistry(given.id, opts)
          if (thisRender !== this.seq) return
          this.dataset.state = 'ready'
          this.replaceChildren(addToAiButton(Object.assign({}, found, { name: given.name || found.name, header: given.header || found.header }), opts))
        } catch (error) {
          if (thisRender !== this.seq) return
          /* Not there or retired: a button that says so. The registry not answering: a button that asks it again. */
          const final = !!(error.inactive || error.missing)
          this.dataset.state = final ? 'missing' : 'retry'
          this.replaceChildren(
            trigger(error.inactive ? strings.inactive : final ? strings.notFound : strings.retry, {
              class: 'mcpi-addto-trigger',
              disabled: final,
              title: String(error.message || error),
              onclick: final ? null : () => this.render(),
            }),
          )
        }
      }
    },
  )
}
