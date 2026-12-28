/*
 * Logic with no UI. The page and the tests use the same code.
 * Nothing here touches the DOM or localStorage directly: storage is passed in.
 */

import { cleanTimeouts } from './timeouts.js'
import { revisionLevel, maskedUrl } from './trace.js'
import { isThisComputer, isPrivateFromPublic } from './address.js'
import { canParse } from './can-parse.js'
import { withBlanks } from './header-value.js'
import { withParticles } from './particle.js'
import { withoutEndSlashes } from './end-slashes.js'

export { isPrivateAddress, isLoopbackAddress } from './address.js'

/*
 * What this inspector uses that came with a later revision of the protocol, by the revision that brought it.
 * Each is something the code here does: the elicitation form (conn.js), display titles and tool hints with the
 * two-press guard for destructive tools (panes.js), argument suggestions (panes.js). Nothing else is listed.
 */
const SINCE = {
  '2025-03-26': ['annotations', 'completions'],
  '2025-06-18': ['elicitation', 'titles'],
}

/**
 * What to say about the revision a connection settled on: { level, missing }.
 *   level     'current' (2026-07-28 or later), 'info' (2025-11-25, the earlier way, still allowed by the specification),
 *             'warn' (older), or null when the revision is not known
 *   missing   for 'warn': what this inspector uses that the revision does not have yet (may be empty)
 */
export function revisionNote(version) {
  const level = revisionLevel(version)
  const missing =
    level === 'warn'
      ? Object.keys(SINCE)
          .filter((since) => version < since)
          .sort()
          .reverse()
          .flatMap((since) => SINCE[since])
      : []
  return { level, missing }
}

export const STORE_PREFIX = 'mcpi'
/** Storage keys for a prefix. v1 was a plain array of added servers. */
export const storeKeys = (prefix = STORE_PREFIX) => ({
  v2: prefix + ':v2',
  v1: prefix + ':v1',
  tokens: prefix + ':header-tokens',
  secrets: prefix + ':client-secrets',
  opened: prefix + ':opened',
})

/* What a scope may not hold (RFC 6749: printable ASCII but " and a backslash), so one from a link is always a header a request can carry. */
const SCOPE_OTHER = /[^\x21\x23-\x5B\x5D-\x7E]+/g

/**
 * An OAuth client made beforehand: its client ID and the scope to ask for, and whether it needs a client secret.
 * None of them is a secret. The secret itself is never here: it is server.clientSecret, kept for the tab only. null when there is no client ID.
 */
export function oauthClientOf(client) {
  const id = String((client && client.id) || '').trim()
  if (!id || id.length > 256 || /\s/.test(id)) return null
  const scope = String((client && client.scope) || '')
    .replace(SCOPE_OTHER, ' ')
    .trim()
    .replace(/ +/g, ' ')
    .slice(0, 512)
  return { id, scope, secret: Boolean(client && client.secret) }
}
/** How many added servers and recently connected servers each are kept in the browser. */
export const CAP = 10
/** How many registry cards are shown before "Show more". */
export const REG_FIRST = 6
export const REGISTRY = 'https://registry.modelcontextprotocol.io/v0.1/servers'

export const hostOf = (url) => {
  try {
    return new URL(url).host
  } catch (error) {
    return String(url)
  }
}

export function cleanUrl(text) {
  try {
    const parsed = new URL(String(text).trim())
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null
  } catch (error) {
    return null
  }
}

/** A server's address: cleanUrl without what follows #, which is never sent, so it names no other server. */
export function serverUrl(text) {
  const url = cleanUrl(text)
  return url && url.replace(/#.*$/, '')
}

/**
 * The address line of each card, for the addresses of all the cards: the host, and where cards share a host, the path too
 * (and the scheme, when that still tells two apart no better). Secrets in an address are hidden.
 */
export function hostLines(urls) {
  const tally = (lines) => lines.reduce((counts, line) => counts.set(line, (counts.get(line) || 0) + 1), new Map())
  const hosts = urls.map(hostOf)
  const hostCounts = tally(hosts)
  const paths = urls.map((url) => maskedUrl(url).replace(/^[a-z][a-z0-9+.-]*:\/\//i, ''))
  const pathCounts = tally(paths)
  return urls.map((url, index) => (hostCounts.get(hosts[index]) === 1 ? hosts[index] : pathCounts.get(paths[index]) === 1 ? paths[index] : maskedUrl(url)))
}

/**
 * The one remote of a registry entry a browser can use: streamable-http, https, no template variables.
 * opts.http also takes http:// remotes, for a page that is itself on http (a local run), where the browser allows them.
 * opts.listed is the same server in the page's own featured list: of several remotes, the one at its address comes first.
 */
export function pickRemote(entry, opts) {
  const allowedScheme = opts && opts.http ? /^https?:\/\// : /^https:\/\//
  const usable = ((entry && entry.remotes) || []).filter(
    (remote) => remote && remote.type === 'streamable-http' && allowedScheme.test(remote.url || '') && !/[{}]/.test(remote.url),
  )
  return usable.find((remote) => isListedAt(remote.url, opts)) || usable[0] || null
}

const isListedAt = (url, opts) => Boolean(opts && opts.listed && serverUrl(opts.listed.url) === serverUrl(url))

/*
 * Whether a registry entry is still active. /versions/latest and version=latest can return a deprecated (or deleted) server,
 * so the official API docs say to check status for a list of active servers. An entry with no status is taken as active.
 */
export function isActive(entry) {
  const meta = (entry && entry._meta && entry._meta['io.modelcontextprotocol.registry/official']) || {}
  return !meta.status || meta.status === 'active'
}

/*
 * Only an https address is shown as a link. Anything else in the registry (http, javascript:, a typo) is left out, and so is one with a
 * name before its host: "github.com" and signs that look like slashes, before an @, read as an address of GitHub.
 */
function httpsOnly(url) {
  if (!/^https:\/\/[^\s]+$/.test(String(url || '')) || !canParse(url)) return ''
  const { username, password } = new URL(url)
  return username || password ? '' : String(url)
}

/** A header name as HTTP allows it (RFC 9110 token characters). */
export const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/

/*
 * The headers a remote names as required or secret, each with what goes in it and what the registry says about it.
 * The registry may say what goes in a header, like "Bearer {API_KEY}": it becomes "Bearer <API_KEY>", the placeholder of its value field.
 */
function needsOf(remote) {
  const seen = new Set()
  return (remote.headers || [])
    .filter((header) => header && HEADER_NAME.test(header.name || '') && (header.isRequired || header.isSecret))
    .filter((header) => !seen.has(header.name.toLowerCase()) && seen.add(header.name.toLowerCase()))
    .map((header) => ({
      name: header.name,
      example: withBlanks(header.value),
      note: header.description || '',
      required: Boolean(header.isRequired),
    }))
}

/**
 * Every header a server is to send, by name, in order and once each: those it has values for, those a link or a save named,
 * and those the registry names.
 */
export function headerNamesOf(server) {
  const names = []
  const add = (name) => {
    if (typeof name === 'string' && HEADER_NAME.test(name) && !names.some((known) => known.toLowerCase() === name.toLowerCase())) names.push(name)
  }
  Object.keys((server && server.headers) || {}).forEach(add)
  ;((server && server.authHeaders) || []).forEach(add)
  add(server && server.authHeader)
  ;((server && server.needs) || []).forEach((need) => add(need && need.name))
  add(server && server.hint)
  return names
}

/** What the registry says about one header of a server: { name, example, note, required }, or null. */
export function needOf(server, name) {
  const wanted = String(name || '').toLowerCase()
  const need = ((server && server.needs) || []).find((candidate) => candidate && String(candidate.name).toLowerCase() === wanted)
  if (need) return need
  return server && server.hint && server.hint.toLowerCase() === wanted
    ? { name: server.hint, example: server.hintValue || '', note: '', required: false }
    : null
}

/** A registry entry as one card. null when it has no usable remote. */
export function registryCard(entry, opts) {
  const remote = pickRemote(entry, opts)
  if (!remote) return null
  /* A server the page's own list marks as open needs no header, whatever the registry offers beside it. */
  const needs = isListedAt(remote.url, opts) && opts.listed.open ? [] : needsOf(remote)
  const icon = ((entry.icons || []).find((candidate) => candidate && /^https:\/\//.test(candidate.src || '')) || {}).src || ''
  return {
    id: entry.name,
    name: entry.title || entry.name,
    desc: entry.description || '',
    url: remote.url,
    hint: needs.length ? needs[0].name : '',
    hintValue: needs.length ? needs[0].example : '',
    needs,
    icon,
    web: entry.websiteUrl || '',
    repo: repositoryOf(entry.repository),
  }
}

const SOURCE_HOSTS = /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/
/* Where a folder of a repository is shown, on the hosts that have one way to show it. */
const FOLDER_PATHS = { 'github.com': '/tree/HEAD/', 'gitlab.com': '/-/tree/HEAD/', 'codeberg.org': '/src/branch/HEAD/' }

/**
 * The repository of a registry entry, https only. A server kept in a folder of a larger repository (registry subfolder) is linked
 * to that folder, where its own readme is, on a host that shows folders by address.
 */
export function repositoryOf(repository) {
  const url = withoutEndSlashes(httpsOnly(repository && repository.url)).replace(/\.git$/, '')
  const folder = String((repository && repository.subfolder) || '')
    .split('/')
    .filter((part) => part && part !== '.')
  const folderPath = FOLDER_PATHS[hostOf(url).toLowerCase()]
  if (!url || !folder.length || !folderPath || folder.includes('..') || /[?#]|\/(tree|blob|src)\//.test(url)) return url
  return url + folderPath + folder.map(encodeURIComponent).join('/')
}

/** The icon of a repository link: the mark of its code host, when it has one here, else the plain code sign. */
export function repositoryIcon(url) {
  const host = hostOf(url).toLowerCase()
  return host === 'github.com' ? 'github' : host === 'gitlab.com' ? 'gitlab' : 'code'
}

/**
 * The website and repository links of a server, https only, the repository left out when it is the same address.
 * Many servers give their repository as their website, so a website on a code host is shown as the repository.
 * The website is kept as given (it also picks the icon), so it is checked here, where it becomes a link.
 */
export function serverLinks(server) {
  let web = httpsOnly(server && server.web)
  let repo = httpsOnly(server && server.repo)
  const same = (first, second) => withoutEndSlashes(first).toLowerCase() === withoutEndSlashes(second).toLowerCase()
  if (web && repo && same(web, repo)) repo = ''
  /* A website on a code host is a repository page: with a repository given too, that one (perhaps its folder) is the better link. */
  if (web && SOURCE_HOSTS.test(hostOf(web))) [web, repo] = ['', repo || web]
  return { web, repo }
}

export function registryCards(list, max = 30) {
  const cards = []
  const seenUrls = new Set()
  for (const entry of list || []) {
    if (!isActive(entry)) continue
    const card = registryCard(entry && entry.server ? entry.server : entry)
    if (!card || seenUrls.has(card.url)) continue
    seenUrls.add(card.url)
    cards.push(card)
    if (cards.length >= max) break
  }
  return cards
}

/*
 * Icon candidates in order. When one fails to load the next is tried (when all fail the UI draws the initials of the name).
 * Registry icon, then the website favicon, then the server host favicon, then the parent domain favicon.
 * Many servers put their source repository in the website field. That favicon belongs to the code host, not the server, so it is skipped.
 * So is one on a private network when the page is not: a registry entry is anyone's words, and an image is a request to that address.
 */
const CODE_HOSTS = /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|npmjs\.com|pypi\.org)$/
export function iconCandidates(server, pageHref) {
  const candidates = []
  const add = (iconUrl) => {
    if (iconUrl && /^https:\/\//.test(iconUrl) && !isPrivateFromPublic(iconUrl, pageHref) && !candidates.includes(iconUrl)) candidates.push(iconUrl)
  }
  add(server.icon)
  const faviconOf = (url) => {
    try {
      return new URL(url).origin + '/favicon.ico'
    } catch (error) {
      return ''
    }
  }
  if (!CODE_HOSTS.test(hostOf(server.web || ''))) add(faviconOf(server.web))
  add(faviconOf(server.url))
  const host = hostOf(server.url).split(':')[0]
  const labels = host.split('.')
  if (labels.length > 2 && !/^\d+$/.test(labels[labels.length - 1])) add('https://' + labels.slice(1).join('.') + '/favicon.ico')
  return candidates
}

const slimNeed = (need) => ({ name: need.name, example: String(need.example || ''), note: String(need.note || ''), required: Boolean(need.required) })

const slim = (server) => ({
  url: server.url,
  id: server.id || '',
  authHeader: server.authHeader || '',
  name: server.name || hostOf(server.url),
  desc: server.desc || '',
  icon: server.icon || '',
  web: server.web || '',
  hint: server.hint || '',
  hintValue: server.hintValue || '',
  needs: Array.isArray(server.needs) ? server.needs.filter((need) => need && HEADER_NAME.test(need.name || '')).map(slimNeed) : [],
  oauthClient: oauthClientOf(server.oauthClient),
  authHeaders: Array.isArray(server.authHeaders) ? server.authHeaders.filter((name) => typeof name === 'string' && HEADER_NAME.test(name)) : [],
  repo: server.repo || '',
  headers: server.headers || null,
  /* The time limits set for it (timeouts.js), when there are any. */
  ...(cleanTimeouts(server.timeouts) ? { timeouts: cleanTimeouts(server.timeouts) } : {}),
  /* A private address a link named, not yet connected by a press (app.js arrive). */
  ...(server.held ? { held: true } : {}),
})

/** Puts an item first. An item with the same address is replaced, and past cap the oldest (last) drop off. */
export function pushFront(list, item, cap = CAP) {
  return [item].concat((list || []).filter((entry) => entry.url !== item.url)).slice(0, cap)
}

/** A copy without empty values (null, undefined, ''), so an empty value never overwrites a real one. */
export function filled(obj) {
  const copy = {}
  for (const [key, value] of Object.entries(obj || {})) if (value != null && value !== '') copy[key] = value
  return copy
}

export const without = (list, url) => (list || []).filter((entry) => entry.url !== url)

/** The blocks of the inspector, in the order they show when options.layout is not given. */
export const LAYOUT = ['servers', 'add', 'mine', 'recent', 'registry']

/**
 * The blocks to show, in order: an array, or a string of names split by spaces or commas (the element's attribute).
 * Unknown names and repeats are dropped. Nothing given is LAYOUT. registry: false leaves out the registry, as it always has.
 */
export function layoutOf(value, { registry = true } = {}) {
  const names = value == null ? LAYOUT : Array.isArray(value) ? value : String(value).split(/[\s,]+/)
  const picked = [...new Set(names.map((name) => String(name).trim()))].filter((name) => LAYOUT.includes(name))
  return registry ? picked : picked.filter((name) => name !== 'registry')
}

/** The pinned servers of options.servers, or of the JSON at its address: an array, or { servers: [...] }. Each needs an http(s) address. */
export function pinnedServers(json) {
  const list = Array.isArray(json) ? json : json && Array.isArray(json.servers) ? json.servers : []
  return list
    .filter((server) => server && typeof server === 'object' && cleanUrl(server.url))
    .map((server) => Object.assign({}, server, { url: cleanUrl(server.url), key: server.key || cleanUrl(server.url), name: server.name || hostOf(server.url) }))
}

/*
 * A header token is a secret, so its value is kept apart from the list of servers: in `session` (sessionStorage), which goes
 * when the tab closes, like the OAuth tokens. The list in `storage` (localStorage) keeps only the headers' names (authHeaders,
 * and authHeader, the first, as earlier versions read it), so the fields are there, empty, the next time. With no `session` given, a token is not kept at all.
 */
const headerName = (server) => Object.keys(server.headers || {})[0] || server.authHeader || ''
const namedHeaders = (server) => (Object.keys(server.headers || {}).length ? Object.keys(server.headers) : server.authHeaders || [])
const withoutToken = (server) => Object.assign(slim(server), { authHeader: headerName(server), authHeaders: namedHeaders(server), headers: null })

/* A client secret, like a header token, is kept for the tab only. */
const keepForTab = (session, storageKey, values) => {
  try {
    if (Object.keys(values).length) session.setItem(storageKey, JSON.stringify(values))
    else if (session.removeItem) session.removeItem(storageKey)
  } catch (error) {
    /* storage blocked */
  }
}

/**
 * Reads what was saved. v1 (an array) becomes the added servers. Broken values read as empty lists.
 * A token found in `storage` (saved there by an earlier version) is used this once and reported as `moved`, for the page to save again and so take it out.
 */
export function loadStore(storage, prefix = STORE_PREFIX, session) {
  const keys = storeKeys(prefix)
  const read = (from, storageKey) => {
    try {
      return JSON.parse(from.getItem(storageKey))
    } catch (error) {
      return null
    }
  }
  const tokens = (session && read(session, keys.tokens)) || {}
  const secrets = (session && read(session, keys.secrets)) || {}
  let moved = false
  const validServers = (list) =>
    (Array.isArray(list) ? list : [])
      .filter((server) => server && cleanUrl(server.url))
      .map((server) => {
        const loaded = slim(server)
        if (loaded.headers) moved = true
        const sessionHeaders = tokens[loaded.url]
        if (sessionHeaders && typeof sessionHeaders === 'object' && Object.keys(sessionHeaders).length) loaded.headers = sessionHeaders
        if (loaded.headers && !loaded.authHeader) loaded.authHeader = headerName(loaded)
        if (loaded.headers && !loaded.authHeaders.length) loaded.authHeaders = Object.keys(loaded.headers)
        if (loaded.oauthClient && typeof secrets[loaded.url] === 'string' && secrets[loaded.url]) loaded.clientSecret = secrets[loaded.url]
        return loaded
      })
      .slice(0, CAP)
  const v2 = read(storage, keys.v2)
  const lists =
    v2 && typeof v2 === 'object' && !Array.isArray(v2)
      ? { mine: validServers(v2.mine), recent: validServers(v2.recent) }
      : { mine: validServers(read(storage, keys.v1)), recent: [] }
  const opened = validServers(session && read(session, keys.opened))
  if (opened.length) Object.assign(lists, { opened })
  return moved ? Object.assign(lists, { moved }) : lists
}

/** Saves the lists. `opened`, the servers that have not connected yet, goes to `session` only, so it is there after a sign-in and gone with the tab. */
export function saveStore(storage, state, prefix = STORE_PREFIX, session) {
  const keys = storeKeys(prefix)
  const lists = { mine: (state.mine || []).slice(0, CAP), recent: (state.recent || []).slice(0, CAP), opened: (state.opened || []).slice(0, CAP) }
  try {
    storage.setItem(keys.v2, JSON.stringify({ mine: lists.mine.map(withoutToken), recent: lists.recent.map(withoutToken) }))
  } catch (error) {
    /* storage blocked */
  }
  if (!session) return
  const tokens = {}
  const secrets = {}
  for (const server of lists.mine.concat(lists.recent, lists.opened)) {
    if (server.headers && Object.keys(server.headers).length) tokens[server.url] = server.headers
    if (server.clientSecret && oauthClientOf(server.oauthClient)) secrets[server.url] = server.clientSecret
  }
  keepForTab(session, keys.opened, lists.opened.map(withoutToken))
  keepForTab(session, keys.tokens, tokens)
  keepForTab(session, keys.secrets, secrets)
}

export function countsText(counts) {
  if (!counts) return ''
  return [counts.tools + ' tools', counts.prompts ? counts.prompts + ' prompts' : '', counts.resources ? counts.resources + ' resources' : '']
    .filter(Boolean)
    .join(', ')
}

/** Registry filters. known and open come from the featured list, recent asks the registry live. */
export const FILTERS = ['known', 'open', 'recent']

/**
 * The filter chips the page asked for, in its order: names from FILTERS, or chips of its own ({ key, label, tag } or { key, label, ids })
 * that show the featured servers with that tag or those registry names. A built-in name given as an object takes its label.
 * Without a featured list only recent is left. Unknown names, chips that pick nothing and repeated keys are left out.
 */
export function filtersOf(value, { featured = true } = {}) {
  const given = value == null ? FILTERS : Array.isArray(value) ? value : String(value).split(/[\s,]+/)
  const chips = []
  for (const item of given) {
    const chip = typeof item === 'string' ? { key: item } : item && typeof item === 'object' && typeof item.key === 'string' ? item : null
    if (!chip || !chip.key || chips.some((taken) => taken.key === chip.key)) continue
    const own = !FILTERS.includes(chip.key)
    if (own && !(typeof chip.tag === 'string' && chip.tag) && !Array.isArray(chip.ids)) continue
    if (!featured && chip.key !== 'recent') continue
    chips.push(own ? { key: chip.key, label: chip.label, tag: chip.tag, ids: chip.ids } : { key: chip.key, label: chip.label })
  }
  return chips
}

/** A chip's label: its own text, or the text for the page language from { en, ko, ... }, else the fallback. */
export function chipLabel(label, lang, fallback) {
  if (typeof label === 'string' && label) return label
  if (label && typeof label === 'object') return label[lang] || label.en || Object.values(label).find((text) => typeof text === 'string' && text) || fallback
  return fallback
}

/**
 * The servers of a featured list: { asOf, servers: [...] } or the array alone. Each needs an http(s) url; a server that is not in the
 * registry (no id) is shown by its name, else its host. Anything else is left out. The address is kept as written, like a registry one.
 */
export function featuredServers(featured) {
  const servers = Array.isArray(featured) ? featured : featured && Array.isArray(featured.servers) ? featured.servers : []
  return servers
    .filter((server) => server && typeof server === 'object' && typeof server.url === 'string' && cleanUrl(server.url))
    .map((server) =>
      Object.assign({ desc: '', hint: '', hintValue: '', needs: [], icon: '', web: '', repo: '' }, server, {
        name: server.name || server.id || hostOf(server.url),
      }),
    )
}

/** The servers a chip shows from the featured list: all for known, the ones that open with no auth for open, else by tag or by registry name. */
export function featuredFor(filter, featured) {
  const list = featuredServers(featured)
  const chip = typeof filter === 'string' ? { key: filter } : filter || {}
  if (chip.key === 'open') return list.filter((server) => server.open)
  if (chip.tag) return list.filter((server) => Array.isArray(server.tags) && server.tags.includes(chip.tag))
  if (Array.isArray(chip.ids)) return chip.ids.map((id) => list.find((server) => server.id === id)).filter(Boolean)
  return list
}

/* Whether an answer came: an error of the server's own, or an HTTP status. The words in it say nothing then of whether this page reached it. */
const isAnswered = (error) => !!serverErrorOf(error) || !!(error && error.data && error.data.status > 0)
/*
 * The number 401 in the words counts only when no answer is known: "Room 401 is taken" asks for no sign-in. An authorization server that
 * refused (OAuthError) is a sign-in that failed, whatever its words are.
 */
export function isAuthError(error) {
  if (error && error.name === 'OAuthError') return false
  if (error && (error.name === 'UnauthorizedError' || error.status === 401)) return true
  return (isAnswered(error) ? /unauthorized/i : /\b401\b|unauthorized/i).test(String((error && error.message) || error))
}
/* "upstream fetch failed" can be what a server says of its own work, or a proxy in front of it. */
export const isNetError = (error) =>
  error instanceof TypeError || (!isAnswered(error) && /failed to fetch|fetch failed|networkerror|load failed/i.test(String((error && error.message) || error)))

/** The values a property can take, when it is a choice: enum, or anyOf / oneOf of constants (as zod writes a union of literals). */
export function choicesOf(property) {
  if (!property) return null
  if (Array.isArray(property.enum)) return property.enum
  const variants = property.anyOf || property.oneOf
  if (Array.isArray(variants) && variants.length && variants.every((variant) => variant && typeof variant === 'object' && 'const' in variant))
    return variants.map((variant) => variant.const)
  return null
}

/** Which input a schema property becomes: enum, bool, num, list, json or text. */
export function kindOf(property) {
  property = property || {}
  if (choicesOf(property)) return 'enum'
  const types = []
    .concat(property.type || [])
    .concat([].concat(property.anyOf || property.oneOf || []).map((variant) => variant && variant.type))
    .filter(Boolean)
  if (types.includes('array')) return property.items && (property.items.type === 'object' || property.items.type === 'array') ? 'json' : 'list'
  if (types.includes('boolean')) return 'bool'
  if (types.includes('integer') || types.includes('number')) return 'num'
  if (types.includes('object')) return 'json'
  return 'text'
}

/*
 * A number as JSON writes it, and also .5 and 5. as people type them: 3, -2, 1.5, .5, 1e3, 2.5E-4.
 * The digits can be read in one way only, so a long run of them that is no number is refused at once.
 */
const NUMBER_TEXT = /^-?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/

/**
 * Turns the text of an input into the value to send. An empty input is undefined (not sent).
 * Text in a number input or broken JSON returns { error }, so it is stopped before it reaches the server.
 */
export function parseValue(kind, raw, prop) {
  const text = String(raw == null ? '' : raw).trim()
  if (text === '') return { value: undefined }
  if (kind === 'bool') return { value: text === 'true' }
  if (kind === 'num') return NUMBER_TEXT.test(text) ? { value: Number(text) } : { error: 'num' }
  if (kind === 'enum') {
    const option = (choicesOf(prop) || []).find((candidate) => String(candidate) === text)
    return { value: option === undefined ? text : option }
  }
  if (kind === 'list') {
    /* Items of a number or boolean type are sent as numbers and booleans, not as the text typed. */
    const items = text
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    const itemType = [].concat((prop && prop.items && prop.items.type) || [])
    if (itemType.includes('integer') || itemType.includes('number'))
      return items.every((item) => NUMBER_TEXT.test(item)) ? { value: items.map(Number) } : { error: 'num' }
    if (itemType.includes('boolean'))
      return items.every((item) => item === 'true' || item === 'false') ? { value: items.map((item) => item === 'true') } : { error: 'bool' }
    return { value: items }
  }
  if (kind === 'json') {
    try {
      return { value: JSON.parse(text) }
    } catch (error) {
      return { error: 'json' }
    }
  }
  return { value: text }
}

const requiredOf = (schema) => (schema && Array.isArray(schema.required) ? schema.required : [])
/** Names of required properties that have no value. */
export function missingRequired(schema, values) {
  return requiredOf(schema).filter((name) => values[name] === undefined || (Array.isArray(values[name]) && !values[name].length))
}

/** The client metadata document to offer as client_id on this origin, if any. A string, or a map of origin to URL. */
export function clientMetadataFor(setting, origin) {
  if (!setting) return undefined
  if (typeof setting === 'string') return setting
  return setting[origin] || undefined
}

/** The content parts of a result: tool content, resource contents, or prompt messages (each with its role). null when there are none to show as parts. */
export function partsOf(result) {
  if (result && Array.isArray(result.content)) return result.content
  if (result && Array.isArray(result.contents)) return result.contents
  if (result && Array.isArray(result.messages)) return result.messages.map((message) => Object.assign({ role: message.role }, message.content))
  return null
}

/**
 * Words with their places filled: {name} becomes values.name, and a place with no value stays as written.
 * The value goes in as it is, where String.replace would read a $ in it (an address may hold one) as a pattern.
 */
export function fillWords(text, values) {
  return withParticles(String(text).replace(/\{(\w+)\}/g, (place, name) => (values[name] != null ? String(values[name]) : place)))
}

/** The code of the error for a client made beforehand that would be sent to another authorization server than its first: { code, was, now }. */
export const CLIENT_MOVED = 'CLIENT_MOVED'
/** The code of the error for an authorization address the page does not leave for: { code, why, address } (whyNotLeaveFor in oauth.js). */
export const SIGN_IN_ADDRESS = 'SIGN_IN_ADDRESS'

/**
 * The JSON-RPC error the server sent, as { code, message, data, status? }, or null when the error is something else. The SDK throws it
 * as it is, or puts the answer's whole body in an HTTP error ("Error POSTing to endpoint: {...}"), from which it is read back.
 */
export function serverErrorOf(error) {
  if (!error || typeof error !== 'object' || (typeof DOMException !== 'undefined' && error instanceof DOMException)) return null
  const { code, data } = error
  /* Only text is text: a server's JSON can hold an object where words belong, one that cannot even be made into them. */
  const textOf = (value) => (typeof value === 'string' ? value : '')
  if (typeof code === 'number') return { code, message: textOf(error.message), data }
  if (!data || typeof data.text !== 'string') return null
  try {
    const refused = JSON.parse(data.text).error
    return typeof refused.code === 'number' ? { code: refused.code, message: textOf(refused.message), data: refused.data, status: data.status } : null
  } catch (notJson) {
    return null
  }
}

/*
 * The SDK's IssuerMismatchError, by its fields: this file does not load the SDK, and the bundle renames its classes. Two checks end in it.
 *   kind 'metadata'                 the metadata found at `expected` says its issuer is `received`
 *   kind 'authorization_response'   the answer from the authorization page is not from `expected`. What it says instead may be anybody's,
 *                                   in an address someone was lured to, so it is not shown (the SDK asks for that too).
 */
const isIssuerMismatch = (error) =>
  Boolean(error) && typeof error.expected === 'string' && (error.kind === 'metadata' || error.kind === 'authorization_response')

/* An address in a sentence: one a server names can be as long as it likes. */
const cut = (address) => String(address).slice(0, 300)

/** The sentence shown to a person for an error. ui holds the strings (strings.js); oauth says whether an OAuth sign-in was under way. */
export function explainError(error, oauth, ui) {
  if (error && error.name === 'AbortError') return ui.cancelled || 'Cancelled'
  if (error && error.code === 'REQUEST_TIMEOUT' && error.data && error.data.timeout) {
    const words = { connect: ui.failConnectTime, total: ui.failTotalTime }[error.data.limit] || ui.failTimeout
    return fillWords(words, { v: error.data.timeout / 1000 })
  }
  if (error && error.code === 'HEADER_BLOCKED') return fillWords(ui.failHeaders, { v: error.headers })
  if (error && error.code === 'STREAM_ENDED') return ui.failStreamEnded
  if (error && error.code === CLIENT_MOVED) return fillWords(ui.failClientMoved, { a: cut(error.was), b: cut(error.now) })
  if (error && error.code === SIGN_IN_ADDRESS) {
    const words = { named: ui.failSignInNamed, http: ui.failSignInHttp, private: ui.failSignInPrivate }[error.why] || ui.failSignInScheme
    return fillWords(words, { a: cut(error.address) })
  }
  if (isIssuerMismatch(error))
    return fillWords(error.kind === 'metadata' ? ui.failIssuerMetadata : ui.failIssuerAnswer, { a: cut(error.expected), b: cut(error.received) })
  const refused = serverErrorOf(error)
  if (oauth && isNetError(error)) return ui.failOauth
  if (!refused && /dynamic client registration/i.test(String((error && error.message) || error))) return ui.failDcr
  if (isNetError(error)) return ui.failCors
  if (isAuthError(error)) return ui.failAuth
  return (refused && refused.message) || String((error && error.message) || error)
}

/**
 * An address a server or a tool's screen asks a person to open, split so its host can stand out:
 * { href, openable, before, host, after, named, punycode }.
 * named: there is a name before @ (https://bank.example@evil.example), which looks like a site and is not one.
 * punycode: the host has letters from outside a to z, and some of those (a Cyrillic a, for one) look the same as one of them.
 * href is as the browser would go there (an international host in its xn-- form).
 * Openable is https, and http on this computer alone, where nothing travels over a network.
 */
export function addressToOpen(url) {
  const asIs = { href: String(url), openable: false, before: String(url), host: '', after: '', named: false, punycode: false }
  let parsed
  try {
    parsed = new URL(url)
  } catch (error) {
    return asIs
  }
  const userInfo = parsed.username || parsed.password ? parsed.username + (parsed.password ? ':' + parsed.password : '') + '@' : ''
  const before = parsed.protocol + '//' + userInfo
  if (!parsed.host || !parsed.href.startsWith(before + parsed.host)) return Object.assign(asIs, { href: parsed.href, before: parsed.href })
  return {
    href: parsed.href,
    openable: parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isThisComputer(parsed.href)),
    before,
    host: parsed.host,
    after: parsed.href.slice(before.length + parsed.host.length),
    named: Boolean(userInfo),
    punycode: parsed.hostname.split('.').some((label) => /^xn--/i.test(label)),
  }
}

/* Whether a field is named like a password or token. For a warning only, so wider than what is hidden: max_tokens is a count, not a secret. */
export const looksLikeCredential = (name) => /passw|passphrase|passwd|secret|token(?!s)|api[_-]?key|private[_-]?key|credential/i.test(String(name))

/**
 * A storage to use: the one get() returns, or one kept in memory for this page when the browser refuses it (cookies blocked,
 * a sandboxed frame), where even reading localStorage throws. The inspector then works, and keeps nothing after the page.
 */
export function storageOr(get) {
  try {
    const storage = get()
    if (storage) {
      storage.length
      return storage
    }
  } catch (error) {
    /* refused */
  }
  const memory = new Map()
  return {
    get length() {
      return memory.size
    },
    key: (i) => [...memory.keys()][i] ?? null,
    getItem: (key) => (memory.has(String(key)) ? memory.get(String(key)) : null),
    setItem: (key, value) => {
      memory.set(String(key), String(value))
    },
    removeItem: (key) => {
      memory.delete(String(key))
    },
    clear: () => {
      memory.clear()
    },
  }
}
