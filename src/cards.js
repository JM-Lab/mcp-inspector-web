/*
 * Server cards. Pinned, added and recently connected servers, and registry results, all use the same card body.
 *   cardBody(server, { sub, ui, icons, onIcon })   icon, name, host (or sub), description, and marks for what else is known of it
 *                                               (icons: false draws the initials of its name, and asks for no picture;
 *                                               onIcon is told the address of the picture that shows, '' with the initials)
 *   cardOf(server, { ui, icons, onIcon, onOpen, onRemove, onShare, onAdd })   a pressable card, with × for servers kept in this browser
 *   cardTools({ ui, onShare, onAdd })           the small buttons on a card, which never open it:
 *                                               add it to an AI app of one's own (add-to-ai.js), and its inspector link, to share (share-popup.js)
 */
import { h, removeButton } from './dom.js'
import { hostOf, iconCandidates, countsText, serverLinks, repositoryIcon } from './lib.js'
import { initialsOf, hueOf } from './initials.js'
import { lineIcon } from './icons.js'

/*
 * Tries the candidates in order; when none loads (none anywhere, or no network), falls back to the name's initials.
 * pictures: false asks for none (options.icons).
 * onShown is told what the card ends up with: the address of the picture that loaded, or '' with the initials. A picture somebody
 * waits for like this is asked for at once, the card in view or not: the page that hosts the inspector may draw it somewhere else.
 */
function iconOf(server, pictures, onShown) {
  const box = h('span', { class: 'mcpi-ico', 'aria-hidden': 'true' })
  /* A link that waits for a press has made no request yet: its icon is not asked for either. */
  const list = server.held || pictures === false ? [] : server.custom === false && server.icon ? [server.icon] : iconCandidates(server)
  let i = 0
  const next = () => {
    if (i >= list.length) {
      const name = String(server.name || hostOf(server.url) || '?').trim()
      box.classList.add('is-none')
      box.style.background = `hsl(${hueOf(name)} 45% 32%)`
      box.replaceChildren(initialsOf(name))
      if (onShown) onShown('')
      return
    }
    const loading = onShown ? 'eager' : 'lazy'
    const img = h('img', { src: list[i++], alt: '', width: '28', height: '28', loading, decoding: 'async', referrerpolicy: 'no-referrer' })
    img.addEventListener('error', next)
    img.addEventListener('load', () => {
      if (img.naturalWidth < 8) next()
      else if (onShown) onShown(img.src)
    })
    box.replaceChildren(img)
  }
  next()
  return box
}

/*
 * What the registry gives for a server besides its address: a website, a repository, a header key it needs or takes.
 * Only marks with words, not links: the whole card opens the server, and its links are there once it is open.
 * No mark is not a promise of no sign-in, since the registry has no field for OAuth.
 */
function marksOf(server, ui) {
  if (!ui) return null
  const links = serverLinks(server)
  const marks = [
    links.web && { icon: 'globe', words: () => ui.website },
    links.repo && { icon: repositoryIcon(links.repo), words: () => ui.repo },
    keyMark(server, ui),
  ].filter(Boolean)
  if (!marks.length) return null
  return h(
    'span',
    { class: 'mcpi-card-marks' },
    marks.map((mark) => h('span', { class: 'mcpi-card-mark' + (mark.needed ? ' is-needed' : '') }, lineIcon(mark.icon, 13), h('span', { text: mark.words }))),
  )
}

/* A key it needs (any header the registry marks required) or takes. A server saved before the registry's list of headers has only its first. */
function keyMark(server, ui) {
  const needs = server.needs && server.needs.length ? server.needs : server.hint ? [{ required: false }] : []
  if (!needs.length) return null
  const needed = needs.some((need) => need.required)
  return { icon: 'key', words: () => (needed ? ui.keyNeeded : ui.keyOptional), needed }
}

/* whole: the line tells this card from another, so it wraps rather than being cut off. */
export function cardBody(server, { sub, ui, whole, icons, onIcon } = {}) {
  return [
    h(
      'span',
      { class: 'mcpi-card-head' },
      iconOf(server, icons, onIcon),
      h(
        'span',
        { class: 'mcpi-card-name' },
        h('b', { text: server.name }),
        h('span', { class: 'mcpi-card-host' + (whole ? ' is-whole' : ''), text: sub || hostOf(server.url) }),
      ),
    ),
    server.desc ? h('span', { class: 'mcpi-card-desc', text: server.desc }) : null,
    marksOf(server, ui),
  ]
}

/* A button on a card: the press is its own, and never opens the card's server. */
const cardButton = (icon, text, title, cls, onPress) =>
  h(
    'button',
    {
      type: 'button',
      class: cls,
      title,
      'aria-label': title,
      onclick: (event) => {
        event.stopPropagation()
        onPress()
      },
    },
    lineIcon(icon, 15),
    h('span', { text }),
  )

export function cardTools({ ui, onShare, onAdd }) {
  if (!onShare && !onAdd) return null
  return h(
    'span',
    { class: 'mcpi-card-tools' },
    onAdd
      ? cardButton(
          'ai',
          () => ui.addAiShort,
          () => ui.addAiTip,
          'mcpi-card-ai',
          onAdd,
        )
      : null,
    onShare
      ? cardButton(
          'flask',
          () => ui.inspectorLink,
          () => ui.shareTip,
          'mcpi-card-share',
          onShare,
        )
      : null,
  )
}

export function cardOf(server, { ui, sub, icons, onIcon, onOpen, onRemove, onShare, onAdd }) {
  const meta = countsText(server.counts)
  return h(
    'div',
    { class: 'mcpi-card-wrap', 'data-url': server.url },
    h(
      'button',
      { type: 'button', class: 'mcpi-server mcpi-card', 'data-key': server.key, 'aria-pressed': 'false', onclick: () => onOpen(server) },
      cardBody(server, { sub, ui, icons, onIcon, whole: !!sub && sub !== hostOf(server.url) }),
      meta ? h('span', { class: 'mcpi-card-meta', text: meta }) : null,
    ),
    cardTools({ ui, onShare: onShare && (() => onShare(server)), onAdd: onAdd && (() => onAdd(server)) }),
    server.custom ? removeButton(() => ui.remove, { onclick: () => onRemove(server) }) : null,
  )
}
