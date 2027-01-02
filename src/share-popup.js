/*
 * Passing a server on: one link, and the three forms it goes out in (a badge, a QR card, or the link itself), each finished in its own tab.
 * Which link it is comes from where Share was pressed, so nothing asks: a card shares the inspector link,
 * and the Add to AI popup shares its connect links.
 *   openSharePopup(share)
 *     share    { name, host, ui, link, icon, title, does, badge, notes, secret, network, folder, prefs, qrView, root }
 *                icon, title, does   the screen the link opens, with the icon its button has, and what whoever gets it sees
 *                badge        { target, alt } (badge.js)
 *                notes        what to know before copying a badge: [{ text, class }]
 *                secret       the server's address has a key in it and the link carries it: said first, and no badge
 *                network      who the link opens for, when only some can (a server on a private network): said first, for every form
 *                folder       where badges of the site's own are (options.badgeBase), shown from there
 *                prefs        sharePrefs(kept)
 *                qrView()     the QR card with all it does (qr-card.js): { el, close() }
 *                subject      what of the server the link is about (a tool's name), shown after the server's
 *                carries      { values, leftOut, marked }: the input texts a tool link holds, the names left out as
 *                             secrets and those marked Secret, shown first
 *                tooLong      why no link is made, said instead of the three forms
 *   sharePrefs(kept)   the badge's size and code picked last, kept in this browser
 *   badgeHtml(link, image, alt, size)   the badge as HTML, with its size, when given, so the page does not move while it loads
 *
 * The tabs stand in the same order everywhere; only the one open first differs. A computer is where pages are written, so there it is
 * the badge. A phone is in the hand and sends pictures, so there it is the QR card: shown to someone near, or sent with the link.
 */
import { focusedAt, h, copyButton } from './dom.js'
import { lineIcon } from './icons.js'
import { hasShareSheet, isMobileDevice } from './add-to-ai-clients.js'
import { badgeFile, badgeSvg } from './badge.js'
import { BADGE_BASE, badgeMarkdown, placeOf } from './share.js'
import { fillWords } from './lib.js'
import { closeByPressOutside, holdPage } from './page-hold.js'

const FORMS = ['badge', 'qr', 'link']
const TAB_ICONS = { badge: 'page', qr: 'qr', link: 'link' }

const CHOICES = { size: ['large', 'small'], code: ['markdown', 'html'] }
export function sharePrefs({ badgeSize, badgeCode }) {
  const slots = { size: badgeSize, code: badgeCode }
  return {
    get(name) {
      const picked = slots[name].get()
      return CHOICES[name].includes(picked) ? picked : CHOICES[name][0]
    },
    set: (name, value) => slots[name].set(value),
  }
}

const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export function badgeHtml(link, image, alt, size) {
  const words = escapeHtml(String(alt).replace(/\s+/g, ' ').trim())
  const address = (url) => escapeHtml(String(url).replace(/ /g, '%20'))
  const sides = size ? ` width="${size.width}" height="${size.height}"` : ''
  return `<a href="${address(link)}"><img src="${address(image)}" alt="${words}"${sides}></a>`
}

const hint = (text, cls = '') => h('p', { class: ('mcpi-hint is-shown ' + cls).trim(), text })

const addressField = (value, name, cls) =>
  h('input', { type: 'text', readonly: true, value, class: cls, 'aria-label': name, onfocus: (event) => event.target.select() })
const copyField = (value, name, title, cls) =>
  h(
    'div',
    { class: 'mcpi-share-row' },
    addressField(value, name, cls),
    copyButton(value, { label: () => lineIcon('copy'), copied: () => lineIcon('check'), cls: 'mcpi-btn mcpi-copy mcpi-icon-btn', title }),
  )

/* An icon and its words, for a button whose label changes for a moment (copyButton). */
const labeled = (icon, text) => h('span', { class: 'mcpi-share-main-in' }, lineIcon(icon, 18), h('span', { text }))

const pair = (name, label, choices, current, onPick) =>
  h(
    'div',
    { class: 'mcpi-share-pair', role: 'group', 'aria-label': label },
    choices.map(([value, text]) =>
      h('button', {
        type: 'button',
        class: 'mcpi-share-' + name + '-' + value,
        text,
        'aria-pressed': String(value === current),
        onclick: () => onPick(value),
      }),
    ),
  )

/* A link stays where it passes, so what a tool link holds is read before it goes. */
function carried(ui, { values, leftOut, marked }) {
  const entries = Object.entries(values)
  return h(
    'div',
    { class: 'mcpi-share-values' },
    h('p', { text: entries.length ? ui.shareValues : ui.shareNoValues }),
    entries.length
      ? h(
          'ul',
          null,
          entries.map(([input, text]) => h('li', null, h('code', { text: input + ' = ' + text }))),
        )
      : null,
    leftOut.length ? hint(fillWords(ui.shareLeftOut, { list: leftOut.join(', ') }), 'is-warn mcpi-share-left') : null,
    marked.length ? hint(fillWords(ui.shareMarked, { list: marked.join(', ') }), 'mcpi-share-marked') : null,
  )
}

let panels = 0

function sharePanel(share) {
  const { ui, link } = share
  const does = h('p', { class: 'mcpi-share-does', text: share.does })
  const values = share.carries ? carried(ui, share.carries) : null
  if (share.tooLong) {
    const why = h('p', { class: 'mcpi-hint is-shown is-warn mcpi-share-long', role: 'alert', text: share.tooLong })
    return { el: h('div', { class: 'mcpi-share-panel' }, does, values, why), close() {} }
  }
  const sheet = hasShareSheet()
  const order = FORMS.filter((name) => name !== 'badge' || !share.secret)
  const id = 'mcpi-share-' + ++panels
  /* By the device, not the share menu: some browsers on a phone (those inside other apps) have none. */
  let tab = isMobileDevice() ? 'qr' : order[0]
  let qr = null

  const body = h('div', { class: 'mcpi-share-form', role: 'tabpanel', id })
  const tabs = order.map((name) =>
    h(
      'button',
      {
        type: 'button',
        role: 'tab',
        class: 'mcpi-share-tab',
        'data-tab': name,
        'aria-controls': id,
        onclick: () => {
          tab = name
          update()
        },
      },
      lineIcon(TAB_ICONS[name], 15),
      h('span', { text: { badge: ui.shareBadge, qr: ui.shareQr, link: ui.shareLink }[name] }),
    ),
  )
  const tabList = h('div', { class: 'mcpi-share-tabs', role: 'tablist' }, tabs)
  /* Keys, as in any row of tabs: Tab reaches the open one, arrows move between them. */
  tabList.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const next = tabs[(order.indexOf(tab) + step + order.length) % order.length]
    next.click()
    next.focus()
  })

  function badgeForm() {
    const { target, alt } = share.badge
    const size = share.prefs.get('size')
    const code = share.prefs.get('code')
    const svg = badgeSvg(target, size)
    /* Badges of the site's own may be any size. */
    const sides = share.folder ? null : /width="(?<width>\d+)" height="(?<height>\d+)"/.exec(svg).groups
    const image = String(share.folder || BADGE_BASE).replace(/\/?$/, '/') + badgeFile(target, size)
    const pick = (name) => (value) => {
      share.prefs.set(name, value)
      update(`.mcpi-share-${name}-${value}`)
    }
    return [
      h('img', { class: 'mcpi-share-badge', alt, src: share.folder ? image : 'data:image/svg+xml,' + encodeURIComponent(svg) }),
      h(
        'div',
        { class: 'mcpi-share-pairs' },
        pair(
          'size',
          ui.badgeSize,
          [
            ['large', ui.badgeLarge],
            ['small', ui.badgeSmall],
          ],
          size,
          pick('size'),
        ),
        pair(
          'code',
          ui.badgeCode,
          [
            ['markdown', 'Markdown'],
            ['html', 'HTML'],
          ],
          code,
          pick('code'),
        ),
      ),
      hint(ui.badgePaste),
      copyField(code === 'html' ? badgeHtml(link, image, alt, sides) : badgeMarkdown(link, image, alt), ui.shareBadge, ui.badgeCopy, 'mcpi-share-code'),
      ...share.notes.map((note) => hint(note.text, 'is-warn ' + note.class)),
    ]
  }

  /* The QR card brings its own buttons (share, or download and copy), so nothing else needs opening. */
  function qrForm() {
    qr = share.qrView()
    return [qr.el]
  }

  /* One main button: the share menu on a phone that has one, else a copy. Where it shares, the address can be copied beside it too. */
  function linkForm() {
    return [
      copyButton(link, {
        label: () => labeled('copy', ui.linkCopy),
        copied: () => labeled('check', ui.copied),
        cls: 'mcpi-share-main',
        title: ui.linkCopy,
        share: { label: () => labeled('share', ui.linkShare), title: ui.linkShare },
      }),
      hint(sheet ? ui.linkShareNote : ui.linkCopyNote),
      sheet ? copyField(link, ui.shareLink, ui.linkCopy, 'mcpi-share-link') : addressField(link, ui.shareLink, 'mcpi-share-link'),
      hint(ui.shareNote),
    ]
  }

  function closeQr() {
    if (qr) qr.close()
    qr = null
  }

  const forms = { badge: badgeForm, qr: qrForm, link: linkForm }
  /* focus: what to focus once drawn again, where the pressed button was one of those drawn. */
  function update(focus) {
    closeQr()
    for (const button of tabs) {
      const open = button.dataset.tab === tab
      button.setAttribute('aria-selected', String(open))
      button.tabIndex = open ? 0 : -1
    }
    body.setAttribute('aria-label', tabs[order.indexOf(tab)].textContent)
    body.dataset.tab = tab
    body.replaceChildren(h('div', null, forms[tab]()))
    if (focus) body.querySelector(focus).focus()
  }
  update()

  const el = h(
    'div',
    { class: 'mcpi-share-panel' },
    does,
    h('p', { class: 'mcpi-share-opens', text: fillWords(ui.shareOpens, { v: placeOf(link) }) }),
    values,
    share.secret ? h('p', { class: 'mcpi-hint is-shown is-warn mcpi-share-secret', role: 'note', text: ui.shareSecret }) : null,
    share.network ? h('p', { class: 'mcpi-hint is-shown is-warn mcpi-share-network', role: 'note', text: share.network }) : null,
    tabList,
    body,
  )
  return { el, close: closeQr }
}

export function openSharePopup(share) {
  const { ui } = share
  const serverName = share.name === share.host ? share.host : `${share.name} (${share.host})`
  const hostLine = share.subject ? `${serverName} | ${share.subject}` : serverName
  const panel = sharePanel(share)
  const close = h(
    'button',
    { type: 'button', class: 'mcpi-popup-close', title: ui.close, 'aria-label': ui.close, onclick: () => dialog.close() },
    lineIcon('close', 18),
  )
  const dialog = h(
    'dialog',
    { class: 'mcpi-popup', 'aria-label': `${share.title}: ${share.name}` },
    h(
      'div',
      { class: 'mcpi-popup-head' },
      h(
        'div',
        null,
        h('h2', { class: 'mcpi-share-title' }, lineIcon(share.icon, 18), h('span', { text: share.title })),
        h('span', { class: 'mcpi-popup-host', text: hostLine }),
      ),
      close,
    ),
    panel.el,
  )
  closeByPressOutside(dialog)
  /* Focus goes back to the button that opened it, so the keyboard is where it was. */
  const opener = focusedAt(share.root)
  const releasePage = holdPage()
  dialog.addEventListener('close', () => {
    panel.close()
    releasePage()
    dialog.remove()
    if (opener && opener.isConnected && opener.focus) opener.focus()
  })
  share.root.append(dialog)
  dialog.showModal()
  return dialog
}
