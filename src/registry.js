/*
 * The MCP Registry panel: search, and the "Well known", "No auth needed" and "Recently updated" filters.
 *   registryPanel({ cfg, ui, onPick, onShare, onAdd, onClear, onRender }) → { el, head, search(), first(), listed(url) }
 *     first()        the first well-known server ({ card, wrap }, wrap when the list shows it), opened when nothing else is
 *     listed(url)    the featured list's server at that address, if there is one (a list that cannot be read has none)
 *     named(name)    the same by its registry name
 *     onPick(card, wrap)  a result was pressed; the page opens it under that card's row, and keeps it once it connects
 *     onClear()      the list is about to be drawn again (the page takes out what it had placed in it)
 *     onRender()     the list was drawn again (the page puts it back)
 *     onShare(card)   its Share button
 *     onAdd(card)    the card's AI button was pressed; the page opens the add-to-AI-client popup
 *
 * The registry has no popularity order (its query parameters are only search, updated_since, cursor, limit and version).
 * So 'Well known' and 'No auth needed' come from a prepared list: options.featured, or else the one built in (src/featured-list.js,
 * made by scripts/featured.js). 'Recently updated' and search ask the registry live, when pressed.
 * options.filters picks the chips and their order, and adds chips of the page's own (see filtersOf); the first is pressed at the start.
 */
import { h, iconButton } from './dom.js'
import { cardBody, cardTools } from './cards.js'
import { REG_FIRST, REGISTRY, registryCards, featuredFor, featuredServers, filtersOf, chipLabel, serverUrl } from './lib.js'
import { cardShelf } from './card-shelf.js'
import BUILT_IN_FEATURED from './featured-list.js'

/* An answer that is not a success is a failure, even with a JSON body (a 500 with {} must not read as "nothing found"). */
async function getJson(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('HTTP ' + response.status)
  return response.json()
}

export function registryPanel({ cfg, ui, onPick, onShare, onAdd, onToggle = () => {}, onClear = () => {}, onRender = () => {} }) {
  const input = h('input', { type: 'search', placeholder: () => ui.regSearch, spellcheck: 'false', autocomplete: 'off', 'aria-label': 'MCP Registry' })
  const shelf = cardShelf({
    words: () => ui.shelf,
    class: 'mcpi-reg-list',
    onToggle,
    onMark: (showsAll) => (more.hidden = showsAll || !list.querySelector('.is-later')),
  })
  const list = shelf.row
  const draw = (...rows) => {
    onClear()
    list.scrollLeft = 0
    shelf.draw(rows)
    onRender()
  }
  const more = iconButton('down', () => ui.regMore, { class: 'mcpi-btn mcpi-reg-more', hidden: true })
  more.addEventListener('click', () => {
    for (const later of list.querySelectorAll('.is-later')) later.classList.remove('is-later')
    more.hidden = true
    onToggle()
  })
  /* How many the chip or the search found. The registry is asked for one part, so a count that may go on says so. */
  const count = h('span', { class: 'mcpi-list-count' })
  let goesOn = false
  const MOST = 30
  const firstOnes = (all, hasMore) => {
    goesOn = Boolean(hasMore) || all.length > MOST
    return all.slice(0, MOST)
  }
  let timer = 0
  let seq = 0
  /* false turns the featured list off; nothing given means the built-in one. */
  const featuredSource = cfg.featured === false ? null : cfg.featured == null ? BUILT_IN_FEATURED : cfg.featured
  const shownFilters = filtersOf(cfg.filters, { featured: Boolean(featuredSource) })
  let filter = shownFilters.length ? shownFilters[0] : null
  let firstKnown = null

  /* Asked for once: whoever comes while it is on its way waits for the same answer. One that failed is asked for again. */
  let featured = null
  function featuredList() {
    if (!featured) {
      featured = typeof featuredSource === 'string' ? getJson(featuredSource) : Promise.resolve(featuredSource)
      featured.catch(() => (featured = null))
    }
    return featured
  }
  let recent = null
  let recentGoesOn = false
  async function recentServers() {
    if (recent) {
      goesOn = recentGoesOn
      return recent
    }
    const since = new Date(Date.now() - 2 * 86400000).toISOString()
    const all = []
    let cursor = ''
    for (let i = 0; i < 3; i++) {
      const json = await getJson(
        cfg.registry + '?version=latest&limit=100&updated_since=' + encodeURIComponent(since) + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
      )
      all.push(...(json.servers || []))
      cursor = json.metadata && json.metadata.nextCursor
      if (!cursor) break
    }
    const updatedAt = (server) => ((server._meta || {})['io.modelcontextprotocol.registry/official'] || {}).updatedAt || ''
    recent = firstOnes(
      registryCards(
        all.sort((first, second) => (updatedAt(first) < updatedAt(second) ? 1 : -1)),
        MOST + 1,
      ),
      cursor,
    )
    recentGoesOn = goesOn
    return recent
  }

  const chips = h(
    'div',
    { class: 'mcpi-filters', role: 'group', 'aria-label': 'MCP Registry' },
    shownFilters.map((chip) =>
      h('button', {
        type: 'button',
        class: 'mcpi-chip',
        'data-filter': chip.key,
        'aria-pressed': 'false',
        text: () => chipLabel(chip.label, cfg.lang, { known: ui.fKnown, open: ui.fOpen, recent: ui.fRecent }[chip.key] || chip.key),
        onclick: () => {
          filter = chip
          input.value = ''
          search()
        },
      }),
    ),
  )

  async function search() {
    const query = input.value.trim()
    /* The registry refuses a search under three characters (422), so shorter text keeps the list as it is. */
    const searching = query.length >= 3
    const mine = ++seq
    for (const chip of chips.children) {
      const pressed = !searching && Boolean(filter) && chip.dataset.filter === filter.key
      chip.classList.toggle('is-on', pressed)
      chip.setAttribute('aria-pressed', pressed ? 'true' : 'false')
    }
    more.hidden = true
    count.textContent = ''
    goesOn = false
    /* With no chips there is nothing to list until a search. */
    if (!searching && !filter) return draw()
    draw(h('p', { class: 'mcpi-hint is-shown mcpi-busy', text: () => ui.asking }))
    let cards
    try {
      if (searching) {
        const found = await getJson(cfg.registry + '?version=latest&limit=40&search=' + encodeURIComponent(query))
        if (mine !== seq) return
        cards = firstOnes(registryCards(found.servers, MOST + 1), found.metadata && found.metadata.nextCursor)
      } else if (filter.key === 'recent') cards = await recentServers()
      else cards = featuredFor(filter, await featuredList())
    } catch (error) {
      if (mine === seq) draw(h('p', { class: 'mcpi-hint is-shown', text: () => ui.fail }))
      return
    }
    if (mine !== seq) return
    /* The server opened when nothing else is: the first of the first chip, when that chip lists the featured servers. */
    if (!searching && filter === shownFilters[0] && filter.key !== 'recent' && cards.length) firstKnown = cards[0]
    /* A button cannot hold another button, so the card and its link button sit side by side in a wrapper. */
    more.hidden = cards.length <= REG_FIRST
    count.textContent = cards.length + (goesOn ? '+' : '')
    const rows = cards.map((card, i) =>
      h(
        'div',
        { class: 'mcpi-card-wrap' + (i >= REG_FIRST ? ' is-later' : ''), 'data-url': card.url },
        h(
          'button',
          { type: 'button', class: 'mcpi-card mcpi-reg', onclick: (event) => onPick(card, event.currentTarget.parentElement) },
          cardBody(card, { sub: card.id, ui, icons: cfg.icons }),
          card.open ? h('span', { class: 'mcpi-card-tag', text: () => ui.openTag }) : null,
        ),
        cardTools({ ui, onShare: onShare && (() => onShare(card)), onAdd: onAdd && (() => onAdd(card)) }),
      ),
    )
    draw(...(rows.length ? rows : [h('p', { class: 'mcpi-hint is-shown', text: () => ui.regEmpty })]))
  }
  input.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(search, 300)
  })

  /* Says whose list this is: the official registry, linked, unless the page set another one. */
  const head = h(
    'div',
    { class: 'mcpi-list-head' },
    h(
      'p',
      { class: 'mcpi-label' },
      cfg.registry === REGISTRY
        ? h('a', { href: 'https://registry.modelcontextprotocol.io', target: '_blank', rel: 'noopener', class: 'mcpi-reg-source', text: () => ui.regOfficial })
        : 'MCP Registry',
      ' ',
      h('span', { class: 'mcpi-list-end' }, count, shelf.toggle),
    ),
  )
  const el = h('section', { class: 'mcpi-registry' }, head, h('div', { class: 'mcpi-reg-bar' }, input, chips), shelf.el, more)
  function first() {
    if (!firstKnown) return null
    const i = [...list.children].findIndex((wrap) => wrap.dataset && wrap.dataset.url === firstKnown.url)
    return { card: firstKnown, wrap: i >= 0 ? list.children[i] : null }
  }
  async function listed(url) {
    const given = await featuredList().catch(() => null)
    return featuredServers(given).find((server) => serverUrl(server.url) === serverUrl(url))
  }
  async function named(name) {
    const given = await featuredList().catch(() => null)
    return featuredServers(given).find((server) => server.id === name)
  }
  return { el, head, shelf, search, first, listed, named }
}
