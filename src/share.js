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
 *                         &add after &to= makes it a link that only adds: the AI client list opens, and the page asks the server nothing.
 *                         &tool=<name>&a.<input>=<value> opens that tool with the values filled in. Nothing runs by itself.
 *   toolQuery(name, values)   those keys for a tool and the texts of its inputs
 *   toolLinkValues(values, marked, scrub)
 *                             the same for a link made from a form, less the inputs marked Secret in it: { carried, leftOut, marked }.
 *                             leftOut are the ones that stay out whatever their check says
 *   linkValues(values, scrub) the texts a link may carry and the names left out as secrets: { carried, leftOut }
 *                             (scrub hides the secrets the connection has seen, trace.js)
 *   TOOL_LINK_MAX         the longest tool link made here
 *   readLink(params)      the same query read back: { server, registry, url, auth, header, headers, oauthClient, to, add } (only what is valid; header is the first
 *                         of headers), and { tool, values } when the link names a tool. Values under secret names are not read.
 *                         The long keys (?server= ?registry= ?url= &auth= &header=) are read too, since links with them are already out.
 *   isLinkTo(link, server)   whether such a link, whole, is to that server
 *   registryEntry(base, name)   the address the registry answers one server at
 *   badgeMarkdown(link, image, alt)   a badge as Markdown: its image, opening the link
 *   placeOf(link)        where a link opens, as it is read: the host and the path, with no https:// and no query
 *   PICK_CLIENT          the &to= value that opens the client list instead of one client
 *   BADGE_BASE           where the badge images are read from unless options.badgeBase says otherwise
 *
 * A header value (a token) never goes into a link, only the header name.
 * Links are kept in browser history, server logs and chat previews, so a token there would leak.
 */
import { cleanUrl, HEADER_NAME, headerNamesOf, needOf, oauthClientOf, serverUrl } from './lib.js'
import { maskedMessage, maskedUrl } from './trace.js'
import { withoutEndSlashes } from './end-slashes.js'
/* An AI client id from add-to-ai.js (claude-code, vscode, …), for &to=. */
const CLIENT_ID = /^[a-z0-9-]{1,40}$/
/* Registry names look like io.github.owner/server (reverse DNS, a slash, a name). */
const REGISTRY_NAME = /^[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+$/

/* '/' and ':' are allowed as they are in a query, and keep the link readable (?r=io.github.x/y, ?u=example.com/mcp). */
const encodeQueryValue = (value) => encodeURIComponent(value).replace(/%2F/gi, '/').replace(/%3A/gi, ':')

/* A QR code of a longer link is too dense to scan, so the badge, the QR card and the link itself share this one limit. */
export const TOOL_LINK_MAX = 500
const VALUE_KEY = 'a.'
const TOOL_NAME_MAX = 128

export function toolQuery(name, values) {
  const pairs = Object.entries(values || {}).map(([input, text]) => '&' + VALUE_KEY + encodeQueryValue(input) + '=' + encodeQueryValue(text))
  return '&tool=' + encodeQueryValue(name) + pairs.join('')
}

const SECRET_INPUT = /^(pat|pwd|pass|passwd|passphrase|credentials?|api[ _-]?key)$/i
const KNOWN_TOKEN = /\b(gh[pousr]_|github_pat_|glpat-|sk-|sk_(live|test)_|rk_live_|xox[abprs]-|AKIA|AIza|eyJ)[A-Za-z0-9_-]{8,}/
const ADDRESS = /\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s"'<>]+/gi

/* A secret by the input's name, by a name inside its JSON, by what the connection has seen, or by a key written in an address. */
function holdsSecret(input, text, scrub) {
  let value = text
  try {
    value = JSON.parse(text)
  } catch (error) {
    /* plain text */
  }
  const asArguments = { [input]: value }
  if (JSON.stringify(maskedMessage(asArguments)) !== JSON.stringify(asArguments)) return true
  if (scrub(text) !== text || SECRET_INPUT.test(input) || KNOWN_TOKEN.test(text)) return true
  /* Any address in the text: one with a password in it, or with a key in its query. */
  return (text.match(ADDRESS) || []).some(
    (address) =>
      /^[^/]*\/\/[^/?#@:]*:[^/?#@]*@/.test(address) ||
      (/^(https?|wss?):/i.test(address) && maskedUrl(address.replace(/^ws/i, 'http')) !== address.replace(/^ws/i, 'http')),
  )
}

export function linkValues(values, scrub = (text) => text) {
  const entries = Object.entries(values || {})
  const secretEntries = entries.filter(([input, text]) => holdsSecret(input, text, scrub))
  return {
    carried: Object.fromEntries(entries.filter((entry) => !secretEntries.includes(entry))),
    leftOut: secretEntries.map(([input]) => input),
  }
}

export function toolLinkValues(values, marked, scrub) {
  const { carried, leftOut } = linkValues(values, scrub)
  const isMarked = ([input]) => marked.includes(input)
  const entries = Object.entries(carried)
  return {
    carried: Object.fromEntries(entries.filter((entry) => !isMarked(entry))),
    leftOut,
    marked: entries.filter(isMarked).map(([input]) => input),
  }
}

function readTool(params) {
  const tool = params.get('tool') || ''
  if (!tool || tool.length > TOOL_NAME_MAX) return null
  const given = [...params]
    .filter(([key]) => key.startsWith(VALUE_KEY) && key.length > VALUE_KEY.length)
    .map(([key, text]) => [key.slice(VALUE_KEY.length), text])
  return { tool, values: linkValues(Object.fromEntries(given)).carried }
}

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
  'add',
  'tool',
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
  'session_state',
]

/* What an authorization server puts on the address coming back. It is taken off even when the page leaves its address alone (syncUrl: false). */
export const RETURN_KEYS = ['code', 'state', 'error', 'error_description', 'error_uri', 'iss', 'session_state']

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

/** Where a link opens, for a person to read: my.example/miw for https://my.example/miw?r=a/b */
export const placeOf = (link) => withoutEndSlashes(String(link).split(/[?#]/)[0]).replace(/^https?:\/\//, '')

/** The page query with ours replaced by `ours` ('' clears ours). */
export function mergeQuery(search, ours) {
  const query = new URLSearchParams(search)
  for (const key of [...query.keys()]) if (OWN_KEYS.includes(key) || key.startsWith(VALUE_KEY)) query.delete(key)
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
    /* Whatever it is given as (&add, &add=, &add=0): a link that says it only adds never connects by itself. */
    add: params.has('add'),
    ...readTool(params),
  }
}

/** Whether a link, of whatever page and to whatever of it, is to a server that a person has in the list. */
export function isLinkTo(link, server) {
  let asked
  try {
    asked = readLink(new URL(link).searchParams)
  } catch (error) {
    return false
  }
  return (!!asked.url && serverUrl(asked.url) === serverUrl(server.url)) || (!!server.id && asked.registry === server.id)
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

export const registryEntry = (base, name) => withoutEndSlashes(base) + '/' + encodeURIComponent(name) + '/versions/latest'

/*
 * What a link asks to be done once its server connects (&to=<client>, or its tool and values), kept until then. It is kept in sessionStorage too,
 * since an OAuth sign-in leaves the page and comes back without the query: slot is KEPT.handoff or KEPT.tool of kept.js.
 *   keep(url, wanted)   remember it      take(url)   what waits for this server, if anything (and forget it)      peek(url)   the same, kept
 *   restore()       read it back after an OAuth return (only then: a later visit without &to= starts clean)      drop()
 */
export function handoffStore(slot) {
  let request = null
  return {
    keep(url, wanted) {
      request = { url, wanted }
      slot.set(request)
    },
    restore() {
      request = slot.get()
      /* 0.1.1 kept it as { url, to }: a sign-in started there comes back here. */
      if (request && typeof request === 'object' && request.wanted === undefined && 'to' in request) request = { url: request.url, wanted: request.to }
    },
    peek(url) {
      return request && request.url === url ? request.wanted : null
    },
    take(url) {
      if (!request || request.url !== url) return null
      const wanted = request.wanted
      request = null
      slot.remove()
      return wanted
    },
    drop() {
      request = null
      slot.remove()
    },
  }
}
