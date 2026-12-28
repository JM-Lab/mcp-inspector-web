/*
 * The lists of servers this browser keeps: those the person added, those connected to before, and for the tab those not connected yet.
 *   readLists(kept) → { mine, recent, opened?, moved? }     kept: what openKept gives (kept.js)
 *   writeLists(kept, { mine, recent, opened })
 *   caughtUp(servers, lists, openOne) → { servers, gone }     the page's servers after another tab changed the lists
 *   loadStore(storage, prefix, session), saveStore(storage, state, prefix, session)     the lists, by the storages themselves
 */
import { KEPT, openKept } from './kept.js'
import { HEADER_NAME, cleanUrl, hostOf, oauthClientOf } from './server-fields.js'
import { storageOr } from './storage.js'
import { cleanTimeouts } from './timeouts.js'

export const STORE_PREFIX = 'mcpi'
/** Storage keys for a prefix. v1 was a plain array of added servers. */
export const storeKeys = (prefix = STORE_PREFIX) => {
  const keyOf = (name) => prefix + ':' + (KEPT[name].key || name)
  return { v2: keyOf('servers'), v1: keyOf('serversBefore'), headers: keyOf('headers'), secrets: keyOf('clientSecrets'), opened: keyOf('opened') }
}

/** How many added servers and recently connected servers each are kept in the browser. */
export const CAP = 10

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
  ...(Array.isArray(server.plainHeaders) && server.plainHeaders.length ? { plainHeaders: server.plainHeaders.filter((name) => typeof name === 'string') } : {}),
  /* The time limits set for it (timeouts.js), when there are any. */
  ...(cleanTimeouts(server.timeouts) ? { timeouts: cleanTimeouts(server.timeouts) } : {}),
  /* A private address a link named, not yet connected by a press (app.js arrive). */
  ...(server.held ? { held: true } : {}),
})

/*
 * The lists keep only the names of a server's headers (authHeaders, and authHeader, the first, as earlier versions read it), so the fields
 * are there the next time, and which of them are not marked Secret (plainHeaders). The values are kept apart from the lists, each where
 * its mark says. Those of a server that has not connected yet go with the tab, as it does itself, and so does every client secret.
 */
const headerName = (server) => namedHeaders(server)[0] || server.authHeader || ''
/* In the order they were written in, one whose value went with its tab too: its field is there, empty. */
const namedHeaders = ({ authHeaders, headers }) => {
  const withValue = Object.keys(headers || {})
  const lower = withValue.map((name) => name.toLowerCase())
  const named = (authHeaders || []).map((name) => withValue[lower.indexOf(name.toLowerCase())] || name)
  return [...new Set([...named, ...withValue])]
}
const withoutValues = (server) => Object.assign(slim(server), { authHeader: headerName(server), authHeaders: namedHeaders(server), headers: null })

const textsOf = (values) => {
  const texts = Object.entries(values || {}).filter(([, text]) => typeof text === 'string')
  return texts.length ? Object.fromEntries(texts) : null
}

/** The header values of a server, each kept as long as its mark says. */
function writeHeaders(kept, { url, headers, plainHeaders = [] }) {
  const entries = Object.entries(headers || {}).map(([name, text]) => ({ name, text, isSecret: !(plainHeaders || []).includes(name) }))
  kept.headers.keep(url, '', entries)
}

/**
 * Reads the lists out of what openKept gives (kept.js). v1 (an array) becomes the added servers. Broken values read as empty lists.
 * A header value found in a list, or in the place 0.1.4 had for them, is used this once and reported as `moved`, for the page to save again and
 * so take it out.
 */
export function readLists(kept) {
  const secrets = kept.clientSecrets.get() || {}
  const headersBefore = kept.headersBefore.get()
  let moved = !!headersBefore
  const validServers = (list) =>
    (Array.isArray(list) ? list : [])
      .filter((server) => server && cleanUrl(server.url))
      .map((server) => {
        const loaded = slim(server)
        if (loaded.headers) moved = true
        if (headersBefore && Object.hasOwn(headersBefore, loaded.url)) loaded.headers = textsOf(headersBefore[loaded.url]) || loaded.headers
        const { texts } = kept.headers.read(loaded.url)
        /* In the order they were written in. */
        const names = [...loaded.authHeaders, ...Object.keys(texts)].filter((name) => Object.hasOwn(texts, name))
        if (names.length) loaded.headers = Object.fromEntries(names.map((name) => [name, texts[name]]))
        if (loaded.headers && !loaded.authHeader) loaded.authHeader = headerName(loaded)
        if (loaded.headers && !loaded.authHeaders.length) loaded.authHeaders = Object.keys(loaded.headers)
        if (loaded.oauthClient && typeof secrets[loaded.url] === 'string' && secrets[loaded.url]) loaded.clientSecret = secrets[loaded.url]
        return loaded
      })
      .slice(0, CAP)
  const v2 = kept.servers.get()
  const lists =
    v2 && typeof v2 === 'object' && !Array.isArray(v2)
      ? { mine: validServers(v2.mine), recent: validServers(v2.recent) }
      : { mine: validServers(kept.serversBefore.get()), recent: [] }
  const opened = validServers(kept.opened.get())
  if (opened.length) Object.assign(lists, { opened })
  return moved ? Object.assign(lists, { moved }) : lists
}

/** Keeps the lists. `opened`, the servers that have not connected yet, goes with the tab, so it is there after a sign-in and gone with the tab. */
export function writeLists(kept, state) {
  const [mine, recent, opened] = [state.mine, state.recent, state.opened].map((list) => (list || []).slice(0, CAP))
  const isKept = kept.servers.set({ mine: mine.map(withoutValues), recent: recent.map(withoutValues) })
  if (isKept) for (const before of [kept.serversBefore, kept.headersBefore]) before.remove()
  kept.opened.set(opened.length ? opened.map(withoutValues) : null)
  const all = [...mine, ...recent, ...opened]
  for (const server of all) writeHeaders(kept, opened.includes(server) ? { ...server, plainHeaders: [] } : server)
  const withSecret = all.filter((server) => server.clientSecret && oauthClientOf(server.oauthClient))
  kept.clientSecrets.set(withSecret.length ? Object.fromEntries(withSecret.map((server) => [server.url, server.clientSecret])) : null)
  return isKept
}

/** A server out of the lists as the page has it: its key is its address, and kind says which list it is in. */
export const fromList = (kind) => (server) => Object.assign({}, server, { key: server.url, custom: true, kind })

/*
 * Another tab changed the lists: without this, the next save here would undo it. One added there comes in, and one removed there goes
 * (`gone`), but for the open one, which stays for this tab only. What is set for one is as it was set there. A value marked Secret stays
 * the tab's own: it is never taken for one that is not marked there, which would write it to localStorage. One that waited here for
 * the person's press, and connected there, waits no more.
 */
export function caughtUp(servers, { mine, recent }, openOne) {
  const listed = new Map([...mine.map(fromList('mine')), ...recent.map(fromList('recent'))].map((server) => [server.url, server]))
  const gone = []
  const staying = servers.filter((server) => {
    if (!server.custom) return true
    const there = listed.get(server.url)
    listed.delete(server.url)
    if (there) {
      const { kind, plainHeaders = [], authHeaders, authHeader, oauthClient, timeouts } = there
      const [own, shared] = [server.headers || {}, there.headers || {}]
      const values = authHeaders.map((name) => [name, plainHeaders.includes(name) ? shared[name] : own[name] || shared[name]]).filter(([, text]) => text)
      const isSameClient = (oauthClient || {}).id === (server.oauthClient || {}).id
      Object.assign(server, { kind, plainHeaders, authHeaders, authHeader, oauthClient, timeouts, headers: textsOf(Object.fromEntries(values)) })
      if (!isSameClient) server.clientSecret = ''
      if (there.held) server.held = true
      else delete server.held
    } else if (server === openOne) server.kind = 'opened'
    else if (server.kind !== 'opened') gone.push(server)
    return !gone.includes(server)
  })
  const isPinned = (server) => !server.custom
  return { servers: [...staying.filter(isPinned), ...listed.values(), ...staying.filter((server) => !isPinned(server))], gone }
}

/* The same with the storages themselves. With no `session` given, no value is kept at all. */
const openedFor = (storage, prefix, session) => openKept({ prefix, local: storage, session: session || storageOr(() => null) }).kept
export const loadStore = (storage, prefix = STORE_PREFIX, session) => readLists(openedFor(storage, prefix, session))
export function saveStore(storage, state, prefix = STORE_PREFIX, session) {
  const kept = openedFor(storage, prefix, session)
  writeLists(kept, state)
  kept.headers.only([...(state.mine || []), ...(state.recent || []), ...(state.opened || [])].map((server) => server.url))
}
