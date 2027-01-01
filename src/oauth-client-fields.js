/*
 * The fields of an OAuth client made beforehand: its client ID and scope, which may travel in a link, and its client secret,
 * which each person types in and which is kept for the tab only. Folded unless a client is set.
 *   oauthClientFields({ ui, redirectUrl, onChange }) → { el, set(client, secret), client(), secret(), missing(), open(), focusSecret() }
 *     set(client, secret, { anew })   shows them (client as oauthClientOf gives it, or null). anew: false for the same server as before,
 *                           whose fold stays as the person left it
 *     client()              { id, scope, secret } from the fields (secret: it needs one), or null without a client ID
 *     missing()             it needs a secret and none is typed
 */
import { fold, h, infoNote, labeled, markWrong, secretField, copyButton } from './dom.js'
import { lineIcon } from './icons.js'
import { oauthClientOf } from './lib.js'

export function oauthClientFields({ ui, redirectUrl, onChange = () => {} }) {
  const field = (label) => h('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', 'aria-label': label })
  const idInput = field(() => ui.clientId)
  const scopeInput = field(() => ui.clientScope)
  const secretInput = field(() => ui.clientSecret)
  const empty = h('p', { class: 'mcpi-header-empty', hidden: true, text: () => ui.headerEmpty })
  let needsSecret = false
  const copyRedirect = copyButton(redirectUrl, {
    label: () => lineIcon('copy'),
    copied: () => lineIcon('check'),
    cls: 'mcpi-btn mcpi-copy mcpi-icon-btn mcpi-client-copy',
    title: () => ui.copyRedirect,
  })
  const settings = fold(() => ui.clientSettings, { cls: 'mcpi-oauth-client' })
  /* When they are needed, beside the words that fold them. Pressing the i, or its words, does not fold anything. */
  const [info, infoWords] = infoNote(() => ui.clientSettingsNote, lineIcon)
  for (const part of [info, infoWords])
    part.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
  settings.summary.append(info, infoWords)
  settings.body.append(
    h(
      'div',
      { class: 'mcpi-oauth-client-fields' },
      labeled(() => ui.clientId, idInput),
      labeled(() => ui.clientScope, scopeInput),
      h(
        'label',
        { class: 'mcpi-lab mcpi-client-secret' },
        h('span', { text: () => ui.clientSecret }),
        secretField(secretInput, lineIcon, { show: () => ui.tokenShow, hide: () => ui.tokenHide }),
      ),
      empty,
      h('p', { class: 'mcpi-hint is-shown mcpi-client-note', text: () => ui.clientSecretNote }),
      h(
        'div',
        { class: 'mcpi-lab mcpi-client-redirect' },
        h('span', { text: () => ui.clientRedirect }),
        h('div', null, h('code', { text: redirectUrl }), copyRedirect),
      ),
    ),
  )
  const refresh = () => {
    const isEmpty = Boolean(idInput.value.trim()) && needsSecret && !secretInput.value.trim()
    empty.hidden = !isEmpty
    markWrong(secretInput, isEmpty, empty)
  }
  for (const input of [idInput, scopeInput, secretInput])
    input.addEventListener('input', () => {
      refresh()
      onChange()
    })

  const fields = {
    el: settings.el,
    set(client, secret, { anew = true } = {}) {
      const given = oauthClientOf(client)
      idInput.value = given ? given.id : ''
      scopeInput.value = given ? given.scope : ''
      secretInput.value = secret || ''
      needsSecret = Boolean(given && given.secret)
      settings.open(Boolean(given), { anew })
      if (anew && !infoWords.hidden) info.click()
      refresh()
    },
    /* Typing a secret is what says this client needs one, so a link made from here asks whoever opens it for theirs. */
    client: () => oauthClientOf({ id: idInput.value, scope: scopeInput.value, secret: needsSecret || Boolean(secretInput.value.trim()) }),
    secret: () => secretInput.value.trim(),
    missing: () => Boolean(fields.client() && fields.client().secret && !fields.secret()),
    open: () => {
      settings.open(true)
      idInput.focus()
    },
    focusSecret: () => {
      settings.open(true)
      secretInput.scrollIntoView({ block: 'center' })
      secretInput.focus()
    },
  }
  return fields
}
