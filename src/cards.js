/*
 * Server cards. Pinned, added and recently viewed servers, and registry results, all use the same card body.
 *   cardBody(server, sub)                       icon, name, host (or sub) and description
 *   cardOf(server, { ui, onOpen, onRemove, link, onAdd })   a pressable card, with × for servers kept in this browser
 *   cardTools(link, onAdd, ui)                  the small buttons on a card, which never open it:
 *                                               copy the link that opens it here, and add it to an AI client (add-to-ai.js)
 *   shareBox(link, ui, onAdd)                   what the open server's Share box holds: the link to copy (on a phone, to share), and the AI client button
 */
import { h, copyButton, iconButton } from './dom.js'
import { hostOf, iconCandidates, countsText } from './lib.js'
import { initialsOf, hueOf } from './initials.js'
import { lineIcon } from './icons.js'

/* Tries the candidates in order; when none loads (none anywhere, or no network), falls back to the name's initials. */
function iconOf(server) {
  const box = h('span', { class: 'mcpi-ico', 'aria-hidden': 'true' })
  const list = server.custom === false && server.icon ? [server.icon] : iconCandidates(server)
  let i = 0
  const next = () => {
    if (i >= list.length) {
      const name = String(server.name || hostOf(server.url) || '?').trim()
      box.classList.add('is-none')
      box.style.background = `hsl(${hueOf(name)} 62% 46%)`
      box.replaceChildren(initialsOf(name))
      return
    }
    const img = h('img', { src: list[i++], alt: '', width: '28', height: '28', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' })
    img.addEventListener('error', next)
    img.addEventListener('load', () => {
      if (img.naturalWidth < 8) next()
    })
    box.replaceChildren(img)
  }
  next()
  return box
}

export function cardBody(server, sub) {
  return [
    h(
      'span',
      { class: 'mcpi-card-head' },
      iconOf(server),
      h('span', { class: 'mcpi-card-name' }, h('b', { text: server.name }), h('span', { class: 'mcpi-card-host', text: sub || hostOf(server.url) })),
    ),
    server.desc ? h('span', { class: 'mcpi-card-desc', text: server.desc }) : null,
  ]
}

export function cardTools(link, onAdd, ui) {
  if (!link && !onAdd) return null
  return h(
    'span',
    { class: 'mcpi-card-tools' },
    onAdd
      ? h(
          'button',
          {
            type: 'button',
            class: 'mcpi-card-ai',
            title: ui.addAiTip,
            'aria-label': ui.addAiTip,
            onclick: (event) => {
              event.stopPropagation()
              onAdd()
            },
          },
          lineIcon('ai', 15),
          h('span', { text: ui.addAiShort }),
        )
      : null,
    /* The inspector link, named so on the button: an icon alone does not say that it copies a link to this inspector. */
    link
      ? copyButton(link, {
          label: () => h('span', { class: 'mcpi-card-share-in' }, lineIcon('flask', 14), h('span', { text: ui.testLink })),
          copied: () => h('span', { class: 'mcpi-card-share-in' }, lineIcon('check', 14), h('span', { text: ui.copied })),
          cls: 'mcpi-card-share',
          title: ui.copyLink,
          share: { title: ui.shareLinkTip },
        })
      : null,
  )
}

export function cardOf(server, { ui, onOpen, onRemove, link, onAdd }) {
  const meta = countsText(server.counts)
  return h(
    'div',
    { class: 'mcpi-card-wrap' },
    h(
      'button',
      { type: 'button', class: 'mcpi-server mcpi-card', 'data-key': server.key, 'aria-pressed': 'false', onclick: () => onOpen(server) },
      cardBody(server),
      meta ? h('span', { class: 'mcpi-card-meta', text: meta }) : null,
    ),
    cardTools(link, onAdd && (() => onAdd(server)), ui),
    server.custom
      ? h('button', { type: 'button', class: 'mcpi-remove', 'aria-label': ui.remove, title: ui.remove, onclick: () => onRemove(server) }, lineIcon('close', 14))
      : null,
  )
}

export function shareBox(link, ui, onAdd) {
  return [
    h('summary', { text: ui.share }),
    h('p', { class: 'mcpi-label mcpi-share-kind' }, lineIcon('flask', 14), h('span', { text: ui.shareLink })),
    h(
      'div',
      { class: 'mcpi-share-row' },
      h('input', {
        type: 'text',
        readonly: true,
        value: link,
        class: 'mcpi-share-link',
        'aria-label': ui.shareLink,
        onfocus: (event) => event.target.select(),
      }),
      copyButton(link, {
        label: () => lineIcon('copy'),
        copied: () => lineIcon('check'),
        cls: 'mcpi-btn mcpi-copy mcpi-icon-btn',
        title: ui.copy,
        share: { label: () => lineIcon('share'), title: ui.shareIt },
      }),
    ),
    h('p', { class: 'mcpi-hint is-shown', text: ui.shareNote }),
    /* The connect link goes on to an AI client, so it is copied under the client picked in the popup. */
    h('p', { class: 'mcpi-label mcpi-share-kind' }, lineIcon('plug', 14), h('span', { text: ui.addAi })),
    iconButton('ai', ui.addAiBtn, { class: 'mcpi-btn mcpi-add-ai', onclick: onAdd }),
    h('p', { class: 'mcpi-hint is-shown', text: ui.connectNote }),
  ]
}
