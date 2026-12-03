/*
 * Links into the page. No UI here (app.js draws it). Adding a server to an AI client is add-to-ai.js.
 *
 *   linkOf(server)        the query that opens this server again, kept short:
 *                           ?s=<key>                  a pinned server
 *                           ?r=<name>                 a server from the MCP Registry
 *                           ?u=<address>              any other server (https:// is left out)
 *                         followed by &oauth, or &h=<header name> for each header it needs (not those the registry names), when it needs sign-in.
 *                         With an OAuth client made beforehand: &cid=<client ID>, &scope=<scope>, and &secret when it needs a client secret
 *                         (the secret itself never: each person types their own).
 *                         &to=<client> (an add-to-ai.js client id) hands the server on to that AI client once it connects;
 *                         &to=ai hands it on to the AI client list, for the visitor to pick theirs.
 *   readLink(params)      the same query read back: { server, registry, url, auth, header, headers, oauthClient } (only what is valid; header is the first of headers).
 *                         The long keys (?server= ?registry= ?url= &auth= &header=) are read too, since links with them are already out.
 *   registryEntry(base, name)   the address the registry answers one server at
 *   badgeMarkdown(link, image, alt)   a badge as Markdown: its image, opening the link
 *   PICK_CLIENT          the &to= value that opens the client list instead of one client
 *   BADGE_BASE           where the badge images are read from unless options.badgeBase says otherwise
 *
 * A header value (a token) never goes into a link, only the header name.
 * Links are kept in browser history, server logs and chat previews, so a token there would leak.
 */
import { cleanUrl, HEADER_NAME, headerNamesOf, needOf, oauthClientOf } from './lib.js'
/* An AI client id from add-to-ai.js (claude-code, vscode, …), for &to=. */
const CLIENT_ID = /^[a-z0-9-]{1,40}$/
/* Registry names look like io.github.owner/server (reverse DNS, a slash, a name). */
const REGISTRY_NAME = /^[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+$/

/* '/' and ':' are allowed as they are in a query, and keep the link readable (?r=io.github.x/y, ?u=example.com/mcp). */
const encodeQueryValue = (value) => encodeURIComponent(value).replace(/%2F/gi, '/').replace(/%3A/gi, ':')

export function linkOf(server) {
  if (!server) return ''
  const parts = [
    !server.custom
      ? 's=' + encodeQueryValue(server.key)
      : server.id
        ? 'r=' + encodeQueryValue(server.id)
        : 'u=' + encodeQueryValue(server.url.replace(/^https:\/\//, '')),
  ]
  /* A header token chosen by the person wins over OAuth: a server that answered 401 once is marked wantsAuth either way. */
  const named = headerNamesOf({ headers: server.headers, authHeaders: server.authHeaders, authHeader: server.authHeader })
  for (const name of named) if (!needOf(server, name)) parts.push('h=' + encodeQueryValue(name))
  const client = oauthClientOf(server.oauthClient)
  if ((server.wantsAuth || client) && !named.length) parts.push('oauth')
  if (client && !named.length) {
    parts.push('cid=' + encodeQueryValue(client.id))
    if (client.scope) parts.push('scope=' + encodeQueryValue(client.scope))
    if (client.secret) parts.push('secret')
  }
  return '?' + parts.join('&')
}

/* The query keys this page owns, short and long. Others (a host page's own, like ?lang=) are left as they are. */
export const OWN_KEYS = [
  's',
  'r',
  'u',
  'h',
  'oauth',
  'cid',
  'scope',
  'secret',
  'to',
  'server',
  'registry',
  'url',
  'auth',
  'header',
  'code',
  'state',
  'error',
  'error_description',
  'error_uri',
  'iss',
]

/* What an authorization server puts on the address coming back. It is taken off even when the page leaves its address alone (syncUrl: false). */
export const RETURN_KEYS = ['code', 'state', 'error', 'error_description', 'error_uri', 'iss']

/** search without the keys named, the rest kept exactly as they were written (not encoded again). */
export function withoutKeys(search, keys) {
  const keyName = (pair) => {
    try {
      return decodeURIComponent(pair.split('=')[0].replace(/\+/g, ' '))
    } catch (error) {
      return pair.split('=')[0]
    }
  }
  const rest = String(search || '')
    .replace(/^\?/, '')
    .split('&')
    .filter((pair) => pair && !keys.includes(keyName(pair)))
  return rest.length ? '?' + rest.join('&') : ''
}

/** A link to a server on another page (options.pageUrl): that page's own query is kept, and this page's keys go after it. */
export function pageLink(page, ours) {
  const at = String(page).search(/[?#]/)
  const path = at < 0 ? String(page) : String(page).slice(0, at)
  const rest = at < 0 ? '' : String(page).slice(at)
  const hash = rest.includes('#') ? rest.slice(rest.indexOf('#')) : ''
  const search = rest.startsWith('?') ? rest.slice(0, rest.includes('#') ? rest.indexOf('#') : undefined) : ''
  return path + mergeQuery(search, ours) + hash
}

/** The page query with ours replaced by `ours` ('' clears ours). */
export function mergeQuery(search, ours) {
  const query = new URLSearchParams(search)
  for (const ownKey of OWN_KEYS) query.delete(ownKey)
  const rest = query.toString()
  const mine = String(ours || '').replace(/^\?/, '')
  const all = [rest, mine].filter(Boolean).join('&')
  return all ? '?' + all : ''
}

/*
 * An address from a link. With no scheme it is https (u=example.com/mcp). host:port counts as no scheme (u=localhost:3000/mcp),
 * while any other scheme must be http(s), so javascript: and the like never get through.
 */
function addressOf(raw) {
  if (!raw) return ''
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[^/:]+:\d/.test(raw)
  return cleanUrl(hasScheme ? raw : 'https://' + raw) || ''
}

export function readLink(params) {
  const get = (name) => (params.get(name) || '').trim()
  const one = (short, long) => get(short) || get(long)
  const asked = params
    .getAll('h')
    .map((name) => name.trim())
    .filter(Boolean)
  if (!asked.length && get('auth') === 'header') asked.push(get('header') || 'Authorization')
  const headers = headerNamesOf({ authHeaders: asked.map((name) => (HEADER_NAME.test(name) ? name : 'Authorization')) })
  const header = headers[0] || ''
  const oauthClient = header ? null : oauthClientOf({ id: get('cid'), scope: get('scope'), secret: params.has('secret') })
  const auth = header ? 'header' : params.has('oauth') || get('auth') === 'oauth' || oauthClient ? 'oauth' : ''
  const registry = one('r', 'registry')
  return {
    server: one('s', 'server'),
    registry: REGISTRY_NAME.test(registry) ? registry : '',
    url: addressOf(one('u', 'url')),
    auth,
    header,
    headers,
    oauthClient,
    to: CLIENT_ID.test(get('to')) ? get('to') : '',
  }
}

/* No AI client has this id, so a link can name it to leave the choice to the visitor. */
export const PICK_CLIENT = 'ai'

/* Where the badges the package ships are (try.svg, connect.svg), served by jsDelivr from npm, so a README needs no server of its own. options.badgeBase replaces it. */
export const BADGE_BASE = 'https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/badges/'

/*
 * Brackets in the words and parentheses or spaces in an address would end the Markdown early. The words hold a server's name,
 * which for a registry server is its publisher's to choose: a line break, a backtick or a tag in it would put Markdown of theirs in the README.
 */
const BADGE_WORDS_MAX = 120
const markdownWords = (text) =>
  String(text)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, BADGE_WORDS_MAX)
    .replace(/[[\]\\`*_<>!]/g, '\\$&')
const markdownUrl = (url) => String(url).replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/ /g, '%20')

export function badgeMarkdown(link, image, alt) {
  return `[![${markdownWords(alt)}](${markdownUrl(image)})](${markdownUrl(link)})`
}

export const registryEntry = (base, name) => base.replace(/\/+$/, '') + '/' + encodeURIComponent(name) + '/versions/latest'

/*
 * A link's &to=<client>, kept until the server it came with connects. It is kept in sessionStorage too,
 * since an OAuth sign-in leaves the page and comes back without the query.
 *   keep(url, to)   remember it      take(url)   the client for this server, if one waits (and forget it)
 *   restore()       read it back after an OAuth return (only then: a later visit without &to= starts clean)      drop()
 */
export function handoffStore(storage, key) {
  let held = null
  const write = (value) => {
    try {
      if (value) storage.setItem(key, JSON.stringify(value))
      else storage.removeItem(key)
    } catch (error) {
      /* storage blocked */
    }
  }
  return {
    keep(url, to) {
      held = { url, to }
      write(held)
    },
    restore() {
      try {
        held = JSON.parse(storage.getItem(key) || 'null')
      } catch (error) {
        held = null
      }
    },
    take(url) {
      if (!held || held.url !== url) return null
      const to = held.to
      held = null
      write(null)
      return to
    },
    drop() {
      held = null
      write(null)
    },
  }
}
