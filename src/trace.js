/*
 * The connection trace: every HTTP request a connection makes (the MCP server's own, and OAuth with PKCE) and every JSON-RPC
 * message it sends and receives, in one list a person can read. No DOM here: debug.js draws it, and node runs this as it is.
 * It stands alone. Any client built on the MCP SDK can use it:
 *
 *   const trace = createTrace({ url })
 *   const transport = new StreamableHTTPClientTransport(new URL(url), { fetch: trace.fetch, authProvider })
 *   trace.tap(transport)
 *
 * Nothing secret is kept. Before a request is recorded, tokens, authorization codes, PKCE verifiers, client secrets, state,
 * session ids and header values are replaced with •••, by name, and every value learned to be secret is also scrubbed
 * from any text it turns up in, an address included (query, a password before the host, a token as a piece of the path).
 * JSON-RPC messages are what the person sends and gets (a tool's arguments, its result): in them a value under a name that
 * can only be a credential (password, access_token, api_key, …) is hidden too, and toLog leaves messages out unless asked.
 * The MCP server's event stream is never read here (the SDK reads it, and tap() hears the messages).
 *
 *   createTrace({ url, fetch?, probe?, max?, givenClientId? })   url: the MCP server; fetch: the fetch to wrap (default globalThis.fetch);
 *                                                probe: on a request with no answer, ask once more in no-cors mode to tell
 *                                                CORS from an address that does not answer (default: in a browser);
 *                                                givenClientId: () → the client ID of an OAuth client made beforehand, or ''
 *     .fetch                     a fetch that records each request, then hands back the response untouched. init.traceKind says what a
 *                                request is for where its address does not: 'revoke', a sign-out's, which are no part of a sign-in
 *     .tap(transport, opts)      records what the transport sends and receives (starts a new run, with begin's opts)
 *     .begin({ signIn, resume }) a new run (one connection attempt). signIn: an OAuth sign-in starts here;
 *                                resume: this run finishes one (the return from authorization)
 *     .sent(msg), .received(msg) the same as tap, for a client that taps the transport itself
 *     .app(entry) → event        a message between the page and a tool's screen (MCP Apps): { dir, method, id, message, kind, screen }
 *     .appReply(event, reply, refused, why)   the page's answer to the screen's request, whether the page refused it, and why a link was
 *     .redirect(url, { held })   the page leaves for the authorization page (PKCE challenge, client id); held: it did not
 *     .returned(params, { issuer, always })   back from it: URLSearchParams with code or error. issuer: the authorization server the
 *                                page left for, when that is known (always: it says it always names itself). An answer in another's
 *                                name fails the step, and nothing it says is kept
 *     .clientHeld(was, now)      a client made beforehand was not sent on: first used with one authorization server, asked for by another
 *     .issuerDiffers(expected, received)   the metadata found at one address says its issuer is another
 *     .events                    the list, oldest first
 *     .export() / .restore(list) the sign-in so far, as plain data, to keep across the trip to the authorization page
 *     .subscribe(fn) → off       fn() after each change
 *     .learn(secret)             a value to hide wherever it turns up from now on
 *     .learned                   how many there are: when it grows, what is on the page is hidden anew (scrub)
 *     .clear()
 *   judge(events) → { level(event), flow, failure, hintFor(event) }   what went right and wrong (see below)
 *   protocolOf(events) → { era, version, level, probe, fellBack }   2026-07-28 (server/discover) or the 2025 way (initialize)
 *   revisionLevel(version)                        'current', 'info' or 'warn' for a negotiated revision
 *   rowsOf(events) → { list, carried, level, keep } the rows a list shows: a request with the messages it carried
 *   toLog(events, { messages }) → text            one line per event; JSON-RPC content only with messages: true
 *   hiddenIn(content, scrub)   a message, a body or headers as the page may show them, the names of their fields too
 *   hiddenEvent(event, scrub)  the same for all of an event, before it is written down or kept
 *   toCurl(event, carried, { messages }) → { command, places }   a request as one curl command, what is hidden as places to fill
 *   masked(value), maskedUrl(url)                 the same with secrets replaced
 *   hintCodeOfReach(reach)                        the hint code for a request with no answer: what the probe found, or 'noAnswer'
 *   noAnswerHint(event)                           that hint whole: { code, host, https }, or 'ended' for a request this page ended itself
 *   maskedMessage(value)                          a message's arguments or result, hidden as the debugger hides them
 *   tripStore(storage, prefix)                    keeps an exported sign-in per server: { save(url, list), take(url), drop(url) }
 */

import { isPrivateFromPublic } from './address.js'
import { isMirrored, textOfHeader } from './mirror-headers.js'

export const HIDE = '•••'
/* Values that let someone act as the person, or finish or replay their sign-in. Matched on the name of a field in a body. */
const SECRET =
  /^(access_token|refresh_token|id_token|id_token_hint|client_secret|code|code_verifier|device_code|user_code|registration_access_token|assertion|client_assertion|subject_token|actor_token|password|passwd|state|authorization|proxy-authorization|cookie|set-cookie|mcp-session-id|session_id|sessionid|x-api-key|x-auth-token|api_key|apikey|access_key|key|token|secret|auth|jwt|sig|signature)$/i
/*
 * A query key or a received header is hidden on a wider match: anything that sounds like a credential, since their names are
 * anyone's choice (?sessionId=, X-Auth-Token). What OAuth itself puts in an address and is public stays.
 */
const LOOSE = /token|secret|passw|pwd|(^|[_-])pass($|[_-])|session|cookie|credential|jwt|signature|(^|[_-])sig($|[_-])|key|auth(?!enticate)|^code$/i
/* Public by name: what OAuth puts in the open (a client's ID among it), and the scopes a server says a token has (X-OAuth-Scopes), which are not secrets. */
const PUBLIC =
  /^(client_id|software_id|code_challenge|code_challenge_method|token_type|token_type_hint|www-authenticate|proxy-authenticate|access-control-[a-z-]+|[a-z-]*scopes?)$/i
const hidden = (name) => SECRET.test(name) || (LOOSE.test(name) && !PUBLIC.test(name))
/*
 * Inside a JSON-RPC message (a tool's arguments, its result) only names that can hardly be anything but a credential are hidden:
 * a tool may well take a "code" to run or a "key" to look up, and hiding those would make the inspector useless for it.
 */
const SECRET_NAME =
  /^(access_token|refresh_token|id_token|client_secret|registration_access_token|client_assertion|password|passwd|passphrase|authorization|cookie|set-cookie|api_key|apikey|api-key|x-api-key|x_api_key|access_key|secret_key|private_key|secret|token|auth_token|bearer|jwt|session_token|code_verifier)$/i
/* A longer name that ends as a credential's does (bot_token, signing_secret, secret_access_key). A token that only turns a page or names a progress is not one. */
const SECRET_ENDING = /[_-](token|secret|password|passwd|(api|access|secret|private|signing)[_-]?key)$/i
const PLAIN_TOKEN = /(page|next|prev|previous|continuation|cursor|sync|resume|progress)[_-]token$/i
const isSecretName = (name) => SECRET_NAME.test(name) || (SECRET_ENDING.test(name) && !PLAIN_TOKEN.test(name))
/* The same names written in camelCase (accessToken, clientSecret, apiKey), as JSON from JavaScript servers has them. */
const SECRET_IN_MESSAGE = {
  test: (name) =>
    isSecretName(
      String(name)
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2'),
    ),
}
export const maskedMessage = (value) => masked(value, SECRET_IN_MESSAGE)
/* In what the authorization server answers, both: some give a token under a name of their own as well (provider_token, accessToken). */
const SECRET_IN_OAUTH = { test: (name) => SECRET.test(name) || SECRET_IN_MESSAGE.test(name) }
const namesIn = (kind) => (kind === 'mcp' || kind === 'other' ? SECRET_IN_MESSAGE : SECRET_IN_OAUTH)
/*
 * A piece of a path that looks like a token (long, letters and digits mixed): https://host/s/sk_live_9f8a…/mcp
 * One in base64 can end with =, and one can stand after a name of its own (bot123:AAHd…, mcp;key=AAHd…, user@AAHd…). Words joined
 * by - are a name of a page (my-server-v2), unless one of them is long and mixes letters and digits (key-9f8a…).
 */
const isSlug = (text) => /^[a-z]+(-[a-z0-9]+)+$/.test(text) && !text.split('-').some((word) => word.length >= 16 && /[0-9]/.test(word) && /[a-z]/.test(word))
const isToken = (text) => text.length >= 20 && /^[A-Za-z0-9._~+-]+={0,2}$/.test(text) && /[0-9]/.test(text) && /[A-Za-z]/.test(text) && !isSlug(text)
const tokensIn = (seg) => seg.split(/[:;,@]|=(?!=*$)/).filter(isToken)
const tokenLike = (seg) => tokensIn(seg).length > 0
/*
 * Where tokens are given out, one can be under any name (refreshJwt, access): whatever looks like one is hidden there. It is not learned
 * (secretsIn asks by the name alone), since it can be the person's own number as well, which a tool may show.
 */
const isGiven = (value) => (Array.isArray(value) ? value.some(isGiven) : typeof value === 'string' && /^[\w.~+/=-]{20,}$/.test(value) && /\d/.test(value))
const SECRET_WITH_TOKENS = { test: (name, value) => SECRET_IN_OAUTH.test(name) || (!PUBLIC.test(name) && isGiven(value)) }
/* Sent headers whose values are shown. Every other one (a token in X-Api-Key, say) shows its name only. */
const SHOWN_HEADERS = /^(content-type|content-length|accept|mcp-protocol-version|mcp-method|mcp-name|cache-control|last-event-id|origin)$/i
/* decodeURIComponent throws on a stray %, encodeURIComponent on half a character, and recording must never stop a request. */
export const decoded = (text) => {
  try {
    return decodeURIComponent(text)
  } catch (_) {
    return text
  }
}
const encoded = (text) => {
  try {
    return encodeURIComponent(text)
  } catch (_) {
    return text
  }
}
/* What a screen sent, where a word goes: it can put anything there, such as an object that cannot be made a word. */
export const wordOf = (value) => (value && typeof value === 'object' ? JSON.stringify(value) : String(value ?? ''))
const MAX_BODY = 20000
/* How many secrets of one message are looked for in others: each text is compared with every one, and an answer can hold a million. */
const MOST_LEARNED = 1000
const STEPS = ['unauth', 'resource', 'server', 'register', 'redirect', 'return', 'token', 'ready']
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/* ---- masking ---- */

/* A schema says what a field called password is, and holds none: its words ("string") are not secrets, or they would be hidden everywhere. */
const IS_SCHEMA = /^(inputSchema|outputSchema|requestedSchema)$/
const NO_NAMES = { test: () => false }
const namesUnder = (name, names) => (IS_SCHEMA.test(name) ? NO_NAMES : names)

export function masked(value, names = SECRET) {
  if (Array.isArray(value)) return value.map((item) => masked(item, names))
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [name, field] of Object.entries(value))
    out[name] = names.test(name, field) && secretValue(name, field) ? HIDE : masked(field, namesUnder(name, names))
  return out
}
/* Under a secret's name, whatever is there is hidden, whole. Not the empty, and not a number called code (a JSON-RPC error code). */
const secretValue = (name, value) => !(value == null || value === '' || typeof value === 'boolean' || (typeof value === 'number' && /^code$/i.test(name)))

/* Done on the text, not with URL: URL would percent-encode ••• into %E2%80%A2… Hides secrets in the query and fragment, and a password before the host. */
export function maskedUrl(url) {
  return String(url)
    .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#@]*@/i, '$1' + HIDE + '@')
    .replace(
      /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)([^?#]*)/i,
      (all, origin, path) =>
        origin +
        path
          .split('/')
          .map((seg) => (tokenLike(decoded(seg)) ? HIDE : seg))
          .join('/'),
    )
    .replace(/([?&#])([^=&#?]+)=([^&#]*)/g, (all, separator, name, value) => (hidden(decoded(name)) && value ? separator + name + '=' + HIDE : all))
    .replace(/([?&])([^=&#?]+)(?=[&#]|$)/g, (all, separator, word) => (tokenLike(decoded(word)) ? separator + HIDE : all))
}

/* Every value found under a secret name, so it can be scrubbed wherever else it appears. */
function secretsIn(value, out, names = SECRET) {
  if (Array.isArray(value)) {
    for (const item of value) secretsIn(item, out, names)
    return out
  }
  if (!value || typeof value !== 'object') return out
  for (const [name, field] of Object.entries(value)) {
    if (names.test(name) && secretValue(name, field)) strings(field, out)
    else secretsIn(field, out, namesUnder(name, names))
  }
  return out
}
function strings(value, out) {
  if (typeof value === 'string') out.push(value)
  else if (typeof value === 'number') out.push(String(value))
  else if (value && typeof value === 'object') for (const item of Object.values(value)) strings(item, out)
}

/* Shorter, and a secret would be found in every other word. */
const SHORTEST = 6
/* Hides the values it is taught, wherever they turn up in a text, or in the texts of a list or an object (a copy is made of those). */
export function secretHider() {
  const known = new Set()
  /* Longest first, so a secret that holds another one inside it goes whole. In order again when it is next asked for: an answer can teach thousands. */
  let order = null
  const learn = (secret) => {
    if (typeof secret !== 'string') return
    const size = known.size
    const bare = secret.replace(/^(Bearer|Basic|DPoP)\s+/i, '')
    /* Also as it looks inside an address, and inside JSON that is written as text. */
    for (const part of [secret, bare, encoded(bare), JSON.stringify(bare).slice(1, -1)]) if (part.length >= SHORTEST && part !== HIDE) known.add(part)
    if (known.size !== size) order = null
  }
  const scrub = (value) => {
    if (typeof value === 'string') {
      if (value.length < SHORTEST) return value
      if (!order) order = [...known].sort((left, right) => right.length - left.length)
      let text = value
      for (const secret of order) if (text.includes(secret)) text = text.split(secret).join(HIDE)
      return text
    }
    if (Array.isArray(value)) return value.map(scrub)
    if (value && typeof value === 'object') {
      const copy = {}
      for (const [name, field] of Object.entries(value)) copy[name] = scrub(field)
      return copy
    }
    return value
  }
  return { learn, scrub, count: () => known.size }
}

/* A copy of content (a message, a body, headers) for the page. A secret in it can be a number or the name of a field too, which scrub leaves. */
export function hiddenIn(content, scrub) {
  const hide = (_, value) => {
    if (typeof value === 'string') return scrub(value)
    if (typeof value === 'number') {
      const text = scrub(String(value))
      return text === String(value) ? value : text
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).map(([name, field]) => [scrub(name), field]))
  }
  return content === undefined ? undefined : JSON.parse(JSON.stringify(content, hide))
}
/* The same for a recorded event: what was sent and received, and every text around it. Its own numbers (times, statuses) stay. */
const CONTENT = ['reqHeaders', 'request', 'resHeaders', 'response', 'message', 'reply', 'params']
export function hiddenEvent(event, scrub) {
  const contents = CONTENT.filter((name) => event[name] !== undefined).map((name) => [name, hiddenIn(event[name], scrub)])
  return { ...scrub(event), ...Object.fromEntries(contents) }
}

/*
 * What some JSON-RPC requests left in a trace, as a trace of its own to read: each of them (by the seq of its event), the HTTP request
 * that carried it and its answer, as they are by now. Copies, with what the trace has learned to hide hidden, and what hide hides too.
 * Nothing is recorded into it and it does not change: a request that is not answered yet stays so in it.
 */
export function requestTrace(trace, seqs, hide = (value) => value) {
  const asked = trace.events.filter((event) => seqs.includes(event.seq))
  const own = new Set(asked.flatMap((event) => [event.seq, event.http, event.reply]))
  const hideAll = (value) => hide(trace.scrub(value))
  const events = trace.events.filter((event) => own.has(event.seq)).map((event) => JSON.parse(JSON.stringify(hiddenEvent(event, hideAll))))
  return { events, learned: 0, scrub: (value) => value, subscribe: () => () => {} }
}

/* ---- what a request is ---- */

const pathOf = (url) => {
  try {
    return new URL(url).pathname
  } catch (_) {
    return ''
  }
}
/* Compared as the browser would request them (host in lower case, default port dropped), without query, fragment or a last slash. */
const endpoint = (url) => {
  try {
    const parsed = new URL(String(url))
    return parsed.origin + parsed.pathname.replace(/\/$/, '')
  } catch (_) {
    return String(url).split(/[?#]/)[0].replace(/\/$/, '')
  }
}
const sameUrl = (one, other) => endpoint(one) === endpoint(other)

/* Ended by the page: a time limit, a disconnect or Cancel. An abort may carry an error of its own, with any name, so the signal is asked too. */
const endedHere = (error, input, init) => (error && error.name === 'AbortError') || [init, input].some((from) => from && from.signal && from.signal.aborted)

/** Which part of connecting a request is, from its address and what it sends. */
export function kindOf(method, url, body, mcpUrl) {
  const path = pathOf(url)
  /* The MCP server's own address first: what a tool is sent must never be taken for a token request. */
  if (mcpUrl && sameUrl(url, mcpUrl)) return 'mcp'
  if (path.includes('/.well-known/oauth-protected-resource')) return 'resource'
  if (path.includes('/.well-known/oauth-authorization-server') || path.includes('/.well-known/openid-configuration')) return 'server'
  if (typeof body === 'string' && /(^|&)grant_type=/.test(body)) return 'token'
  if (method === 'POST' && typeof body === 'string' && /"redirect_uris"/.test(body)) return 'register'
  return 'other'
}

function headersOf(headers) {
  const out = []
  if (!headers) return out
  if (typeof headers.forEach === 'function' && !Array.isArray(headers)) headers.forEach((value, name) => out.push([String(name).toLowerCase(), String(value)]))
  else for (const [name, value] of Array.isArray(headers) ? headers : Object.entries(headers)) out.push([String(name).toLowerCase(), String(value)])
  return out
}

function bodyText(body) {
  if (typeof body === 'string') return body
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return String(body)
  return undefined
}

/* A body as data: JSON as itself, a form as its fields. */
function parsed(text) {
  if (typeof text !== 'string' || !text || text.length > MAX_BODY) return undefined
  try {
    return JSON.parse(text)
  } catch (_) {
    /* not JSON */
  }
  if (/^[^=\s{[]+=/.test(text)) return Object.fromEntries(new URLSearchParams(text))
  return undefined
}

/* ---- the trace ---- */

export function createTrace(opts = {}) {
  const base = opts.fetch || ((...args) => globalThis.fetch(...args))
  const max = opts.max || 500
  const probe = opts.probe != null ? opts.probe : typeof window !== 'undefined'
  const secrets = secretHider()
  let events = []
  let seq = 0
  let run = 0
  /* A sign-in is a flow: its events carry its number, from the button press to the end of the connection that came back. */
  let flow = 0
  let inFlow = false
  let resumeNext = false
  const subs = new Set()
  const changed = () => {
    for (const listener of subs) {
      try {
        listener()
      } catch (_) {
        /* a listener's problem */
      }
    }
  }
  const push = (event) => {
    event.seq = ++seq
    if (event.run == null) event.run = run
    if (event.flow == null && inFlow) event.flow = flow
    if (event.at == null) event.at = Date.now()
    events.push(event)
    if (events.length > max) events = events.slice(-max)
    changed()
    return event
  }

  /*
   * What a header list shows. Sent headers: names always, values only for the harmless ones, since a token can be under any
   * name (X-Api-Key); every hidden value is learned as a secret. Received headers: everything but the ones named like a credential.
   */
  function shownHeaders(list, received) {
    const out = {}
    for (const [name, value] of list) {
      if (received ? !hidden(name) : SHOWN_HEADERS.test(name)) {
        /* In base64 a secret is not seen as one: such a header is shown as what it says, with the secret hidden. */
        const says = textOfHeader(value)
        const shown = says === value ? value : secrets.scrub(says)
        out[name] = shown !== says ? shown : secrets.scrub(/^(content-)?location$/.test(name) ? maskedUrl(value) : value)
      } else {
        /* One that repeats an argument (Mcp-Param-City) is as secret as that is, which the message says. */
        if (!isMirrored(name) || hidden(name)) secrets.learn(value)
        out[name] = HIDE
      }
    }
    return out
  }
  /*
   * names: the OAuth list by default (where code and state are the sign-in's own); the MCP server's and other addresses' bodies
   * use the message list, so an error's "code" or "state" stays readable.
   */
  function shownBody(data, names = SECRET_IN_OAUTH) {
    if (data === undefined) return undefined
    for (const secret of secretsIn(data, [], names)) secrets.learn(secret)
    return secrets.scrub(masked(data, names))
  }

  function requested(input, init) {
    const url = typeof input === 'string' ? input : input && input.url ? input.url : String(input)
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase()
    const text = bodyText(init && init.body)
    const kind = (init && init.traceKind) || kindOf(method, url, text, opts.url)
    for (const match of String(url).matchAll(/[?&#]([^=&#?]+)=([^&#]*)/g)) if (hidden(decoded(match[1]))) secrets.learn(decoded(match[2]))
    for (const match of String(url).matchAll(/[?&]([^=&#?]+)(?=[&#]|$)/g)) for (const token of tokensIn(decoded(match[1]))) secrets.learn(token)
    /* A name and password before the host (https://user:pass@host). */
    const user = /^[a-z][a-z0-9+.-]*:\/\/([^/?#@]*)@/i.exec(String(url))
    if (user) for (const part of user[1].split(':')) secrets.learn(decoded(part))
    /* A token as a piece of the path. */
    for (const seg of (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*([^?#]*)/i.exec(String(url)) || ['', ''])[1].split('/'))
      for (const token of tokensIn(decoded(seg))) secrets.learn(token)
    const sentHeaders = (input && typeof input === 'object' && input.headers ? headersOf(input.headers) : []).concat(headersOf(init && init.headers))
    const authScheme = (/^(Bearer|Basic|DPoP|Token) /i.exec((sentHeaders.find(([name]) => name === 'authorization') || [])[1] || '') || [])[1]
    const data = parsed(text)
    const event = { type: 'http', kind, method, url: '', reqHeaders: shownHeaders(sentHeaders), status: null, ok: false, ms: null }
    /* The word before a hidden token is no secret, and a command copied from here needs it. */
    if (authScheme) event.authScheme = authScheme
    /*
     * JSON-RPC sent to another address (or with no MCP address given) is message content too, left out of the log like the MCP
     * server's own: only what it was is kept, and its answer is not read unless it is an error.
     */
    const rpcBody =
      kind === 'other' && data && typeof data === 'object' && [].concat(data).some((message) => message && typeof message === 'object' && message.jsonrpc)
    if (kind === 'mcp' || rpcBody) {
      /* The JSON-RPC content is in the message events. Here only what it was, to tie the two together. */
      if (data)
        event.rpc = []
          .concat(data)
          .filter((message) => message && typeof message === 'object')
          .map((message) => ({ method: message.method || (message.error ? 'error' : 'response'), id: message.id }))
      if (rpcBody) event.content = true
    } else if (data !== undefined) event.request = shownBody(data, namesIn(kind))
    event.url = secrets.scrub(maskedUrl(url))
    push(event)
    if (event.rpc) link(event)
    return { event, url, method, kind }
  }

  /* Recording is beside the point of the request: whatever goes wrong in it, the request is made and its answer handed back as it is. */
  async function traced(input, init = {}) {
    let record
    try {
      record = requested(input, init)
    } catch (_) {
      record = null
    }
    const t0 = now()
    let response
    try {
      response = await base(input, init)
    } catch (error) {
      /* No answer at all. The browser does not say why: the server does not allow browser requests (CORS), or the address does not answer. */
      if (record) {
        try {
          record.event.ms = Math.round(now() - t0)
          record.event.status = 0
          record.event.error = secrets.scrub(maskedUrl(String((error && error.message) || error)))
          if (endedHere(error, input, init)) record.event.aborted = true
          /* The side event stream failing is only a warning, and a session not given back not even that (see judge): not worth another request. */
          else if (!(record.kind === 'mcp' && ['GET', 'DELETE'].includes(record.method))) reach(record.event, record.url)
          changed()
        } catch (_) {
          /* the error below is what matters */
        }
      }
      throw error
    }
    if (record) {
      try {
        await answered(record, response, t0)
      } catch (_) {
        /* the response below is what matters */
      }
    }
    return response
  }

  async function answered({ event, kind }, response, t0) {
    event.ms = Math.round(now() - t0)
    event.status = response.status
    event.ok = response.ok
    /* The SDK does not follow redirects, so one comes back as an answer with no status that cannot be read. */
    if (response.type === 'opaqueredirect') event.redirected = true
    event.resHeaders = shownHeaders(headersOf(response.headers), true)
    const type = (response.headers && response.headers.get && response.headers.get('content-type')) || ''
    /* A small JSON answer is read from a copy (metadata, registration, token, an error). The event stream is never touched. */
    if (((kind !== 'mcp' && !event.content) || !response.ok) && !/event-stream/i.test(type) && /json|text\/plain/i.test(type)) {
      try {
        const text = await response.clone().text()
        const body = parsed(text) === undefined ? text : parsed(text)
        /* Where a secret is given out, one in an answer with no names to know it by (cut off, or the bare token) is hidden with all of it. */
        const isGiving = response.ok && (kind === 'token' || kind === 'register')
        const isNamed = typeof body === 'object' && /^\s*\{|(^|&)(access_token|error)=/.test(text)
        if (text.length <= MAX_BODY) event.response = isGiving && text && !isNamed ? HIDE : shownBody(body, isGiving ? SECRET_WITH_TOKENS : namesIn(kind))
      } catch (_) {
        /* not readable */
      }
    }
    changed()
  }

  /* Asks the same address once more in no-cors mode: an opaque answer means the server is there and CORS is what failed. */
  function reach(event, url) {
    let target
    try {
      target = new URL(url)
    } catch (_) {
      return
    }
    if (
      typeof location !== 'undefined' &&
      location.protocol === 'https:' &&
      target.protocol === 'http:' &&
      !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(target.hostname)
    ) {
      event.reach = 'mixed'
      return
    }
    if (!probe) return
    base(target.href, { method: 'GET', mode: 'no-cors', credentials: 'omit', cache: 'no-store' })
      /* Only whether it answers matters: its body (an event stream, on some servers) is let go at once. */
      .then(
        (answer) => {
          event.reach = 'cors'
          try {
            if (answer && answer.body) answer.body.cancel().catch(() => {})
          } catch (_) {
            /* nothing to let go */
          }
        },
        () => {
          /*
           * From a public page, the browser may keep the page from reaching this computer or a private network (Local Network
           * Access) and say no more than a server that is down would: both are named.
           */
          event.reach = isPrivateFromPublic(target.href) ? 'local' : 'unreachable'
        },
      )
      .then(changed)
  }

  /* Ties an MCP request to the JSON-RPC messages it carries (same run, same id; a notification by its method). */
  function link(event) {
    for (const call of event.rpc) {
      for (let i = events.length - 1; i >= 0; i--) {
        const candidate = events[i]
        if (
          candidate.type === 'rpc' &&
          candidate.dir === 'out' &&
          candidate.run === event.run &&
          candidate.http == null &&
          (call.id != null ? candidate.id === call.id : candidate.id == null && candidate.method === call.method)
        ) {
          candidate.http = event.seq
          break
        }
      }
    }
  }

  function shownMessage(message) {
    for (const secret of secretsIn(message, [], SECRET_IN_MESSAGE).slice(0, MOST_LEARNED)) secrets.learn(secret)
    /* The address of a resource can hold one as well: notes://list?api_key=... */
    const { uri, argument } = (message && message.params) || {}
    if (typeof uri === 'string')
      for (const [, name, value] of uri.matchAll(/[?&]([^=&#?]+)=([^&#]*)/g)) if (SECRET_IN_MESSAGE.test(decoded(name))) secrets.learn(decoded(value))
    /*
     * A completion asks with the name beside what is typed so far. Half a secret can be a word like any other, and is hidden there alone. With a
     * digit in it, it is no such word, and is hidden in the answer that says it again too.
     */
    const isHalfSecret =
      message && message.method === 'completion/complete' && !!argument && typeof argument.name === 'string' && SECRET_IN_MESSAGE.test(argument.name)
    if (isHalfSecret && /\d/.test(argument.value)) secrets.learn(String(argument.value))
    const shown = secrets.scrub(masked(message, SECRET_IN_MESSAGE))
    if (isHalfSecret && argument.value) shown.params.argument.value = HIDE
    return shown
  }

  /* Returns the events it made, one for each message. */
  function sent(msg) {
    /* answer: this is the page answering a request of the server's (elicitation), not a request of its own waiting for a reply. */
    return [].concat(msg).map((message) =>
      push({
        type: 'rpc',
        dir: 'out',
        method: message.method || (message.error ? 'error' : 'response'),
        id: message.id,
        message: shownMessage(message),
        t0: now(),
        answer: message.method == null || undefined,
      }),
    )
  }
  function received(msg) {
    const isReply = msg.id != null && msg.method == null
    /* The server numbers its own requests apart from the page's, so an answer the page sent can share an id with a request still waiting. */
    const request = isReply
      ? [...events]
          .reverse()
          .find(
            (sentEvent) =>
              sentEvent.type === 'rpc' &&
              sentEvent.dir === 'out' &&
              !sentEvent.answer &&
              sentEvent.run === run &&
              sentEvent.id === msg.id &&
              sentEvent.reply == null,
          )
      : null
    const event = push({
      type: 'rpc',
      dir: 'in',
      method: msg.method || (msg.error ? 'error' : 'response'),
      id: msg.id,
      message: shownMessage(msg),
      to: request ? request.seq : undefined,
    })
    if (request) {
      request.reply = event.seq
      request.ms = Math.round(now() - request.t0)
      changed()
    }
  }

  /*
   * A message between the page and a tool's screen (MCP Apps, app-screen.js): dir 'in' from the screen, 'out' to it.
   * kind 'error' is what went wrong inside the screen (an uncaught error, an address its policy blocked), as the screen reported it,
   * or that the screen left its page, as the frame page around it reported.
   */
  function app(entry) {
    return push({
      type: 'app',
      dir: entry.dir,
      method: entry.method,
      id: entry.id,
      kind: entry.kind,
      screen: entry.screen,
      message: entry.message === undefined ? undefined : shownMessage(entry.message),
      t0: now(),
    })
  }
  /*
   * The page's answer to a request of the screen's. refused: the page or the person said no (a tool it may not call, a link), not the
   * server. why: the reason a link was refused for (linkAsks in app-link.js), which its answer does not say.
   */
  function appReply(event, reply, refused, why) {
    event.reply = shownMessage(reply)
    if (refused) event.refused = true
    if (refused && why) event.why = why
    event.ms = Math.round(now() - event.t0)
    changed()
  }

  /* signIn: a sign-in starts with this run. resume: this run finishes one (the return from authorization), as does the run after restore(). */
  function begin(options = {}) {
    run++
    if (options.signIn) {
      flow++
      inFlow = true
      push({ type: 'note', kind: 'start' })
    } else if (!options.resume && !resumeNext) inFlow = false
    resumeNext = false
    return run
  }

  function tap(transport, options) {
    begin(options)
    const send = transport.send.bind(transport)
    transport.send = (msg, sendOptions) => {
      sent(msg)
      return send(msg, sendOptions)
    }
    let handler = null
    const wrapped = (msg, extra) => {
      received(msg)
      if (handler) handler(msg, extra)
    }
    Object.defineProperty(transport, 'onmessage', {
      configurable: true,
      get: () => (handler ? wrapped : undefined),
      set: (fn) => {
        handler = fn
      },
    })
    return transport
  }

  /* held: the page did not leave (the SDK asked by itself, and sign-in starts only from a press). */
  function redirect(authUrl, options = {}) {
    let query = new URLSearchParams()
    try {
      query = new URL(String(authUrl)).searchParams
    } catch (_) {
      /* not an address */
    }
    const pick = ['response_type', 'client_id', 'redirect_uri', 'scope', 'resource', 'code_challenge_method', 'code_challenge', 'state']
    const params = {}
    for (const name of pick) if (query.get(name) != null) params[name] = query.get(name)
    if (params.state) secrets.learn(params.state)
    /*
     * Registration made no request when the client was made beforehand and given here, when the client id is a metadata document (a URL),
     * or when it was saved from before. Say which.
     */
    if (!flowEvents(events).some((event) => event.type === 'http' && event.kind === 'register')) {
      const given = opts.givenClientId && opts.givenClientId()
      const how = given && given === params.client_id ? 'given' : /^https:\/\//.test(params.client_id || '') ? 'metadata' : 'saved'
      push({ type: 'note', kind: 'register', how, clientId: params.client_id })
    }
    push({
      type: 'note',
      kind: 'redirect',
      ok: !options.held,
      held: !!options.held || undefined,
      url: secrets.scrub(maskedUrl(authUrl)),
      params: secrets.scrub(masked(params)),
    })
  }

  /* An address as a server names it: as long as it likes, and maybe with something in it that was sent there. */
  const named = (address) => secrets.scrub(String(address)).slice(0, 300)

  function returned(query, { issuer, always } = {}) {
    const get = (name) => (query && query.get ? query.get(name) : null)
    if (get('code')) secrets.learn(get('code'))
    if (get('state')) secrets.learn(get('state'))
    /* The check the SDK makes next (RFC 9207). The words of an answer in another's name may be anybody's, written to be read here. */
    const isAnothers = !!issuer && (get('iss') == null ? always === true : get('iss') !== issuer)
    const params = {}
    if (isAnothers) {
      params.expected = named(issuer)
      push({ type: 'note', kind: 'return', how: 'otherAnswer', ok: false, params })
      return
    }
    for (const name of ['code', 'state', 'iss', 'error', 'error_description', 'error_uri']) if (get(name) != null) params[name] = get(name)
    push({ type: 'note', kind: 'return', ok: !!get('code') && !get('error'), params: secrets.scrub(masked(params)) })
  }

  /* The sign-in stopped where the client is chosen, and nothing is asked of the authorization server the MCP server names now. */
  function clientHeld(was, now) {
    const params = { was: named(was), now: named(now) }
    push({ type: 'note', kind: 'register', how: 'held', ok: false, params })
  }
  /* It stopped at the metadata, which was read: every request of the step was answered. */
  function issuerDiffers(expected, received) {
    const params = { expected: named(expected), received: named(received) }
    push({ type: 'note', kind: 'server', how: 'otherIssuer', ok: false, params })
  }

  /* The sign-in from its start, without JSON-RPC content and what a tool's screen sent, to keep in storage across the redirect. */
  function exportFlow() {
    return flowEvents(events)
      .filter((event) => event.type === 'http' || event.type === 'note')
      .map((event) => JSON.parse(JSON.stringify(hiddenEvent(event, secrets.scrub))))
  }
  function restore(list) {
    if (!Array.isArray(list) || !list.length) return
    flow++
    inFlow = true
    resumeNext = true
    for (const event of list)
      if (event && typeof event === 'object' && (event.type === 'http' || event.type === 'note'))
        push(Object.assign({}, event, { run: 0, flow, restored: true }))
  }

  return {
    fetch: traced,
    tap,
    begin,
    sent,
    received,
    app,
    appReply,
    redirect,
    returned,
    clientHeld,
    issuerDiffers,
    export: exportFlow,
    restore,
    get events() {
      return events
    },
    subscribe(fn) {
      subs.add(fn)
      return () => subs.delete(fn)
    },
    clear() {
      events = []
      changed()
    },
    scrub: secrets.scrub,
    /** A value that is never shown, wherever it turns up (a client secret typed in the page). */
    learn: secrets.learn,
    get learned() {
      return secrets.count()
    },
  }
}

/* ---- reading the trace ---- */

const isOauth = (event) =>
  (event.type === 'http' && ['resource', 'server', 'register', 'token'].includes(event.kind)) || (event.type === 'note' && event.kind !== 'start')
const denied = (event) => event.type === 'http' && event.kind === 'mcp' && (event.status === 401 || event.status === 403)

/*
 * The events of the sign-in to show. One the SDK started by itself during the last connection (a token refreshed, say) comes
 * first: those requests carry no flow number, and count from the refused MCP request before them. Else the last numbered one.
 */
function flowEvents(events) {
  if (!events.length) return []
  const lastRun = events[events.length - 1].run
  const own = events.filter((event) => event.run === lastRun && event.flow == null)
  const first = own.findIndex(isOauth)
  if (first >= 0) {
    for (let i = first; i >= 0; i--) if (denied(own[i])) return own.slice(i)
    return own.slice(first)
  }
  let last = 0
  for (const event of events) if (event.flow > last) last = event.flow
  return last ? events.filter((event) => event.flow === last) : []
}

/* Why the sign-in stopped where no request failed, by what the note of it says (how). */
const HINT_OF_HOW = {
  held: 'clientMoved',
  otherIssuer: 'issuerMetadata',
  otherAnswer: 'issuerAnswer',
}

/* What the no-cors probe found (event.reach) names its own hint; with no probe it is only 'noAnswer'. */
const REACH_HINTS = ['mixed', 'cors', 'unreachable', 'local']
export const hintCodeOfReach = (reach) => (REACH_HINTS.includes(reach) ? reach : 'noAnswer')

/* Over https the cause can also be the certificate, which the browser does not tell the page. */
export const noAnswerHint = (event) =>
  event.aborted
    ? { code: 'ended', host: hostOf(event.url) }
    : { code: hintCodeOfReach(event.reach), host: hostOf(event.url), https: /^https:/i.test(event.url) }

/* Only text is text: a server's JSON can hold an object where words belong, one that cannot even be made into them. */
const textOf = (value) => (typeof value === 'string' ? value : '')
/* The most of a server's own words that goes into a sentence of a notice. The request's row has them all. */
const MAX_SAID = 300
/* The JSON-RPC error in a message or in the body of an HTTP error, or null. */
const rpcErrorOf = (body) => (body && body.error && typeof body.error === 'object' && typeof body.error.code === 'number' ? body.error : null)
const asksToConnect = (event) => (event.rpc || []).some((call) => call.method === 'initialize' || call.method === 'server/discover')
const contentTypeOf = (event) => String((event.resHeaders && event.resHeaders['content-type']) || '').split(';')[0]
/*
 * Requests to connect answered 200 with a web page, or with nothing: whatever is there, it is not an MCP server. With no content type
 * to read, only one whose message is known to have had no reply counts. A Set of event numbers.
 */
function strayAnswers(events) {
  const unanswered = new Set(
    events.filter((event) => event.type === 'rpc' && event.dir === 'out' && event.http != null && event.reply == null).map((event) => event.http),
  )
  const isStray = (event) => {
    if (event.type !== 'http' || event.kind !== 'mcp' || event.status !== 200 || !asksToConnect(event)) return false
    const type = contentTypeOf(event)
    return type ? !/[/+]json$|^text\/event-stream$/i.test(type) : unanswered.has(event.seq)
  }
  return new Set(events.filter(isStray).map((event) => event.seq))
}

/* Why one request failed, as a hint code and what goes into its sentence. */
function hintOf(event) {
  if (event.type === 'note' && event.kind === 'redirect') return { code: 'held' }
  if (event.type === 'note' && event.how) return { code: HINT_OF_HOW[event.how], ...event.params }
  if (event.redirected) return { code: 'redirected', host: hostOf(event.url) }
  if (event.type === 'note' && event.kind === 'return')
    return { code: 'returnError', error: event.params.error || '', description: event.params.error_description || '' }
  if (event.status === 0) return noAnswerHint(event)
  const body = event.response && typeof event.response === 'object' ? event.response : null
  if (body && typeof body.error === 'string')
    return { code: 'oauthError', status: event.status, error: body.error, description: textOf(body.error_description) }
  const rpcError = rpcErrorOf(body)
  if (rpcError)
    return { code: 'rpcError', status: event.status, host: hostOf(event.url), rpc: rpcError.code, message: textOf(rpcError.message).slice(0, MAX_SAID) }
  /* Asked to connect, and there is nothing at the address that takes a POST: more likely the wrong address than a broken server. */
  if (asksToConnect(event) && (event.status === 404 || event.status === 405)) return { code: 'notMcpAddress', status: event.status, host: hostOf(event.url) }
  return { code: 'status', status: event.status, host: hostOf(event.url) }
}
const hostOf = (url) => {
  try {
    return new URL(url).host
  } catch (_) {
    return String(url)
  }
}

/* A 401 is about sign-in. A 403 can have any cause, so a server that says which (an Origin it does not allow, say) is quoted instead. */
function deniedHint(event) {
  if (!denied(event)) return null
  if (event.status === 401) return { code: 'denied', status: 401 }
  const said = hintOf(event)
  return said.code === 'rpcError' && said.message ? said : { code: 'forbidden', status: event.status }
}

/*
 * A page reads a response header from another origin only when the server exposes it, and a hidden Mcp-Session-Id looks the
 * same as none sent. What gives it away: initialize showed no session id, and what followed was refused before any request worked.
 */
function hiddenSessionRefusals(events) {
  const refusals = new Set()
  let openRun = null
  for (const event of events) {
    if (event.type !== 'http' || event.kind !== 'mcp' || event.method !== 'POST' || event.status === null) continue
    const calls = event.rpc || []
    if (calls.some((call) => call.method === 'initialize')) openRun = event.ok && !(event.resHeaders && event.resHeaders['mcp-session-id']) ? event.run : null
    else if (event.run === openRun) {
      if (event.status === 400 || event.status === 404) refusals.add(event.seq)
      const answeredRequest = event.ok && calls.some((call) => call.id != null && call.method !== 'response' && call.method !== 'error')
      if (!event.ok || answeredRequest) openRun = null
    }
  }
  return refusals
}

/*
 * A server of 2026-07-28 only, whose CORS rules do not name the headers that way sends (Mcp-Method and the rest). The browser blocks
 * server/discover and says nothing, the client tries initialize, which needs none of them, and the server refuses that: its answer
 * is about initialize, and the cause is the request before it. Returns { event, hint } for the refused initialize, or null.
 */
const UNSUPPORTED_VERSION = -32022
const METHOD_NOT_FOUND = -32601
/* Only 2026-07-28 has this code: a server that looks for Mcp-Method before anything else says it is missing. */
const HEADER_MISMATCH = -32020
function blockedModern(events) {
  if (!events.length) return null
  const { run } = events[events.length - 1]
  const requests = events.filter((event) => event.run === run && event.type === 'http' && event.kind === 'mcp')
  const asking = (method) => requests.filter((event) => (event.rpc || []).some((call) => call.method === method)).pop()
  const probe = asking('server/discover')
  const init = asking('initialize')
  if (!probe || !init || probe.status !== 0 || probe.reach !== 'cors') return null
  const carried = events.find((event) => event.type === 'rpc' && event.dir === 'out' && event.http === init.seq)
  const reply = carried && carried.reply != null ? events.find((event) => event.seq === carried.reply) : null
  const refused = rpcErrorOf(reply && reply.message) || rpcErrorOf(init.response)
  if (!refused) return null
  const supported = refused.data && Array.isArray(refused.data.supported) ? refused.data.supported : []
  const isModernOnly = refused.code === UNSUPPORTED_VERSION && supported.includes(MODERN_REVISION)
  if (!isModernOnly && refused.code !== METHOD_NOT_FOUND && refused.code !== HEADER_MISMATCH) return null
  return { event: init, hint: { code: 'modernBlocked', host: hostOf(init.url), asked: MODERN_REVISION } }
}

/*
 * The sign-in as eight steps, in order, each with a status:
 *   ok    done            warn  done, with something worth knowing    fail  it stopped here
 *   skip  not needed      none  not reached
 * The SDK tries several addresses for metadata and retries without its own header when CORS blocks it, so a step is judged
 * on all its requests: one that succeeded makes the step done.
 */
function flowOf(events) {
  const list = flowEvents(events)
  if (!list.some(isOauth)) return null
  const firstOauth = list.findIndex(isOauth)
  const lastToken = list.map((event) => event.type === 'http' && event.kind === 'token').lastIndexOf(true)
  const back = list.findIndex((event) => event.type === 'note' && event.kind === 'return')
  const after = Math.max(lastToken, back)
  const group = {
    unauth: list.slice(0, firstOauth).filter(denied),
    resource: list.filter((event) => event.type === 'http' && event.kind === 'resource'),
    server: list.filter((event) => event.kind === 'server'),
    register: list.filter((event) => event.kind === 'register'),
    redirect: list.filter((event) => event.type === 'note' && event.kind === 'redirect'),
    return: list.filter((event) => event.type === 'note' && event.kind === 'return'),
    token: list.filter((event) => event.type === 'http' && event.kind === 'token'),
    ready:
      after >= 0
        ? list
            .slice(after + 1)
            .filter(
              (event) =>
                event.type === 'http' &&
                event.kind === 'mcp' &&
                event.status != null &&
                !(event.method === 'GET' && event.status === 405) &&
                event.method !== 'DELETE',
            )
        : [],
  }
  const done = (event) => (event.type === 'note' ? event.ok !== false : event.ok)
  /* The metadata was read and names another issuer: the SDK stopped there, though its requests worked. */
  const misnamed = group.server.some((event) => event.type === 'note')
  const steps = STEPS.map((key) => {
    const stepEvents = group[key]
    const step = { key, events: stepEvents.map((event) => event.seq), status: 'none' }
    if (!stepEvents.length) return step
    if (stepEvents.some((event) => event.status === null)) {
      step.status = 'busy'
      return step
    }
    if (key === 'unauth') {
      const last = stepEvents[stepEvents.length - 1]
      const www = last.resHeaders && last.resHeaders['www-authenticate']
      step.status = www ? 'ok' : 'warn'
      if (!www) step.hint = { code: 'noWww' }
      return step
    }
    if (key === 'register' && stepEvents.every((event) => event.type === 'note')) {
      const last = stepEvents[stepEvents.length - 1]
      if (last.ok === false) {
        step.status = 'fail'
        step.hint = hintOf(last)
        step.at = last.seq
        return step
      }
      step.status = 'ok'
      step.how = last.how
      return step
    }
    if (key === 'ready') {
      if (stepEvents.some((event) => event.ok)) {
        step.status = 'ok'
        return step
      }
      const last = stepEvents[stepEvents.length - 1]
      step.status = 'fail'
      const blocked = blockedModern(events)
      step.hint = denied(last) ? { code: 'stillDenied', status: last.status } : blocked && blocked.event === last ? blocked.hint : hintOf(last)
      step.at = last.seq
      return step
    }
    const good = stepEvents.filter(done)
    const last = stepEvents[stepEvents.length - 1]
    if (good.length && !(key === 'server' && misnamed)) {
      step.status = 'ok'
      /* It worked only on a second try without the SDK's MCP-Protocol-Version header: the CORS rules do not allow that header. */
      const firstGood = good[0]
      if (stepEvents.some((event) => event.seq < firstGood.seq && event.status === 0 && !event.aborted && sameUrl(event.url, firstGood.url))) {
        step.status = 'warn'
        step.hint = { code: 'corsHeader', host: hostOf(firstGood.url) }
      }
      return step
    }
    step.status = 'fail'
    step.hint = hintOf(last)
    step.at = last.seq
    return step
  })
  const at = Object.fromEntries(steps.map((step) => [step.key, step]))
  /*
   * Metadata that cannot be read stops no sign-in by itself, so it is a warning when the sign-in went on. No protected resource metadata is
   * allowed (older servers): the SDK then asks the server's own origin.
   */
  const wentOn = at.token.events.length > 0 || list.some((event) => event.type === 'note' && event.kind !== 'start')
  if (at.resource.status === 'fail' && (wentOn || group.server.some((event) => event.ok || event.status === null))) {
    at.resource.status = 'warn'
    /* The sentence for that says the server's own origin was asked, so it needs to have been. */
    if (at.resource.hint.code === 'status' && at.server.events.length) at.resource.hint = Object.assign({}, at.resource.hint, { code: 'noPrm' })
  }
  if (at.server.status === 'fail' && wentOn && !misnamed) at.server.status = 'warn'
  /* The SDK stops before any request when the authorization server offers no registration: say so on that step. */
  if (at.register.status === 'none' && at.server.status === 'ok' && at.redirect.status === 'none') {
    const meta = list
      .filter((event) => event.type === 'http' && event.kind === 'server' && event.ok)
      .map((event) => event.response)
      .find((response) => response && typeof response === 'object')
    /* Not when a token was asked for: a client that could do that was registered some time. */
    if (meta && !meta.registration_endpoint && !at.token.events.length) {
      at.register.status = 'fail'
      at.register.hint = { code: 'noDcr' }
      /* Its row is the metadata that has no registration_endpoint. */
      at.register.at = at.server.events[at.server.events.length - 1]
    }
  }
  /* Before the step that failed: a step with nothing was not needed. After it: not reached. */
  const failed = steps.findIndex((step) => step.status === 'fail')
  const lastSeen = steps.map((step) => step.status !== 'none').lastIndexOf(true)
  steps.forEach((step, i) => {
    if (step.status === 'none' && i < (failed >= 0 ? failed : lastSeen)) step.status = 'skip'
  })
  /* current: nothing happened after it, so what it says is where things stand now. */
  return { steps, failed: failed >= 0 ? steps[failed] : null, from: list[0].seq, current: list[list.length - 1] === events[events.length - 1] }
}

/* ---- which way the protocol is spoken ---- */

/** 2026-07-28 and later: no initialize and no session; the client asks server/discover. */
export const MODERN_REVISION = '2026-07-28'
/** The newest of the 2025 revisions (initialize and a session). */
export const NEWEST_LEGACY_REVISION = '2025-11-25'
/**
 * How a negotiated revision stands: 'current' (2026-07-28 or later), 'info' (2025-11-25: the earlier way, still allowed),
 * 'warn' (older than that), or null when there is none. Revisions are dates, so they compare as text.
 */
export function revisionLevel(version) {
  if (!version || !/^\d{4}-\d\d-\d\d$/.test(version)) return null
  return version >= MODERN_REVISION ? 'current' : version >= NEWEST_LEGACY_REVISION ? 'info' : 'warn'
}

const META_VERSION = 'io.modelcontextprotocol/protocolVersion'
const metaVersion = (message) => (message && message.params && message.params._meta && message.params._meta[META_VERSION]) || null

/**
 * protocolOf(events) → what the last connection settled on, read from the messages themselves:
 *   era       'modern' (server/discover answered), 'legacy' (initialize), or null (not connected yet)
 *   version   the revision in use
 *   level     revisionLevel(version)
 *   probe     the server/discover the client tried first: { seq, ok, asked, status?, reach?, error? }; null when it did not probe.
 *             status 0 is no answer, and reach then says why, when known ('cors': the browser blocked it)
 *   fellBack  it probed, was not answered that way, and used initialize instead
 */
export function protocolOf(events) {
  const none = { era: null, version: null, level: null, probe: null, fellBack: false }
  if (!events.length) return none
  const run = events[events.length - 1].run
  const list = events.filter((event) => event.run === run)
  const bySeq = new Map(list.map((event) => [event.seq, event]))
  const firstSent = (method) => list.find((event) => event.type === 'rpc' && event.dir === 'out' && event.method === method)
  const replyOf = (event) => (event && event.reply != null ? bySeq.get(event.reply) : null)
  const asked = firstSent('server/discover')
  const init = firstSent('initialize')
  let probe = null
  if (asked) {
    const reply = replyOf(asked)
    const http = asked.http != null ? bySeq.get(asked.http) : null
    const err = (reply && reply.message && reply.message.error) || (http && http.response && http.response.error) || null
    const ok = !!(reply && reply.message && reply.message.result)
    probe = { seq: http ? http.seq : asked.seq, ok, asked: metaVersion(asked.message) }
    if (http && http.status != null) probe.status = http.status
    if (http && http.reach) probe.reach = http.reach
    if (!ok && err) probe.error = textOf(err) || textOf(err.message) || (typeof err.code === 'number' ? String(err.code) : '')
  }
  const initReply = replyOf(init)
  if (initReply && initReply.message && initReply.message.result) {
    const version = initReply.message.result.protocolVersion || null
    return { era: 'legacy', version, level: revisionLevel(version), probe, fellBack: !!probe && !probe.ok }
  }
  if (probe && probe.ok) {
    /* What the requests after it say they speak; before any, the newest revision the server offers. */
    const later = list.find((event) => event.type === 'rpc' && event.dir === 'out' && event.method !== 'server/discover' && metaVersion(event.message))
    const offered = (replyOf(asked).message.result.supportedVersions || []).slice().sort().pop()
    const version = (later && metaVersion(later.message)) || probe.asked || offered || null
    return { era: 'modern', version, level: revisionLevel(version), probe, fellBack: false }
  }
  return Object.assign(none, { probe, fellBack: !!probe && !probe.ok && !!init })
}

/**
 * judge(events) → { flow, failure, level(event), hintFor(event) }
 *   flow      the OAuth sign-in as steps (null when there was none)
 *   failure   the last thing that failed, for a notice: { step?, hint, seq }; null when the last attempt went through
 *   level(e)  how a row is marked: 'ok', 'fail', 'warn', 'info' (expected along the way, such as the 401 that starts sign-in), 'busy'
 *   hintFor(e) why a request failed, as a hint code and what goes into its sentence, or null when nothing more is known than its row says
 */
/* A screen's message: what went wrong in it, or a request the page refused or answered with an error, fails; a log at error or above warns. */
const LOUD_LOGS = new Set(['error', 'critical', 'alert', 'emergency'])
function appLevel(event) {
  if (event.kind === 'error' || event.refused) return 'fail'
  if (event.id != null && event.dir === 'in' && event.method !== 'response' && event.method !== 'error' && event.reply == null) return 'busy'
  if (event.reply && event.reply.error) return 'fail'
  const params = event.message && event.message.params
  if (event.method === 'notifications/message' && params && LOUD_LOGS.has(params.level)) return 'warn'
  return 'ok'
}

export function judge(events) {
  const flow = flowOf(events)
  const inFlow = new Set()
  if (flow) for (const step of flow.steps) for (const seq of step.events) inFlow.add(seq)
  const replies = new Map(events.filter((event) => event.type === 'rpc' && event.dir === 'in' && event.to != null).map((event) => [event.to, event]))
  /* A server/discover the server did not answer, after which initialize was used: the way an earlier server is found, not a failure. */
  const probes = new Set()
  for (const event of events) {
    if (event.type !== 'rpc' || event.dir !== 'out' || event.method !== 'server/discover') continue
    if (
      !events.some((other) => other.type === 'rpc' && other.dir === 'out' && other.run === event.run && other.method === 'initialize' && other.seq > event.seq)
    )
      continue
    probes.add(event.seq)
    if (event.http != null) probes.add(event.http)
    if (event.reply != null) probes.add(event.reply)
  }
  const refusals = hiddenSessionRefusals(events)
  const blocked = blockedModern(events)
  const strays = strayAnswers(events)
  const hintFor = (event) => {
    if (refusals.has(event.seq)) return { code: 'sessionHidden', status: event.status, host: hostOf(event.url) }
    if (blocked && blocked.event === event) return blocked.hint
    if (strays.has(event.seq) && !probes.has(event.seq)) return { code: 'notMcpAnswer', host: hostOf(event.url) }
    return null
  }
  const level = (event) => {
    if (refusals.has(event.seq)) return 'fail'
    if (probes.has(event.seq)) return 'info'
    if (event.type === 'note') return event.ok === false ? 'fail' : 'info'
    if (event.type === 'app') return appLevel(event)
    if (event.type === 'rpc') {
      if (event.message && event.message.error) return 'fail'
      const reply = event.reply != null ? replies.get(event.seq) : null
      return reply && reply.message && reply.message.error ? 'fail' : 'ok'
    }
    if (event.status === null) return 'busy'
    if (event.aborted) return 'info'
    if ((blocked && blocked.event === event) || strays.has(event.seq)) return 'fail'
    if (event.kind === 'mcp' && event.method === 'GET' && event.status === 405) return 'info'
    /* The event stream the SDK opens on the side. Without it requests still work; only messages the server sends on its own are lost. */
    if (event.kind === 'mcp' && event.method === 'GET' && !event.ok) return 'warn'
    /* Signed out either way: the token is gone from here, and a page may often not read whether it is gone there. */
    if (event.kind === 'revoke' && !event.ok) return event.method === 'GET' ? 'info' : 'warn'
    if (denied(event) && flow && inFlow.has(event.seq) && flow.steps[0].events.includes(event.seq)) return 'info'
    if (!event.ok && inFlow.has(event.seq)) {
      const step = flow.steps.find((candidate) => candidate.events.includes(event.seq))
      if (step && (step.status === 'ok' || step.status === 'warn' || step.status === 'busy')) return 'info'
    }
    return event.ok ? 'ok' : 'fail'
  }
  let failure = null
  if (flow && flow.failed && flow.current)
    failure = {
      step: flow.failed.key,
      hint: flow.failed.hint,
      seq: flow.failed.at != null ? flow.failed.at : flow.failed.events[flow.failed.events.length - 1],
    }
  else {
    /* Outside a sign-in: the last HTTP request of the last run, when it failed. Signing out is after the connection, and no part of it. */
    const last = [...events]
      .reverse()
      .find(
        (event) =>
          event.type === 'http' &&
          event.status !== null &&
          !event.aborted &&
          !(event.kind === 'mcp' && event.method === 'GET') &&
          event.method !== 'DELETE' &&
          event.kind !== 'revoke',
      )
    if (last && level(last) === 'fail') failure = { hint: hintFor(last) || deniedHint(last) || hintOf(last), seq: last.seq }
  }
  return { flow, failure, level, hintFor }
}

/**
 * rowsOf(events) → { events, judged, list, carried, level(event), keep(event, filter) }
 * What a list of the trace shows: each HTTP request with the JSON-RPC messages it carried (and their answers) folded into it,
 * and on their own the messages no request carried (what the server sent by itself).
 *   list            the rows, oldest first
 *   carried         Map of an HTTP event's seq → the messages folded into it
 *   level(e)        judge's level, and 'fail' for a request whose message was answered with a JSON-RPC error
 *   keep(e, filter) whether a row passes 'all', 'rpc', 'http', 'app' (a tool's screen) or 'errors'
 */
export function rowsOf(events) {
  const judged = judge(events)
  const bySeq = new Map(events.map((event) => [event.seq, event]))
  const folded = new Set()
  const carried = new Map()
  for (const event of events) {
    if (event.type === 'rpc' && event.dir === 'out' && event.http != null && bySeq.has(event.http)) {
      folded.add(event.seq)
      if (!carried.has(event.http)) carried.set(event.http, [])
      carried.get(event.http).push(event)
      if (event.reply != null && bySeq.has(event.reply)) {
        folded.add(event.reply)
        carried.get(event.http).push(bySeq.get(event.reply))
      }
    }
  }
  const level = (event) => {
    const own = judged.level(event)
    if (own === 'fail' || event.type !== 'http') return own
    return (carried.get(event.seq) || []).some((message) => judged.level(message) === 'fail') ? 'fail' : own
  }
  const keep = (event, filter) => {
    if (!filter || filter === 'all') return true
    if (filter === 'errors') {
      const rowLevel = level(event)
      return rowLevel === 'fail' || rowLevel === 'warn'
    }
    if (filter === 'rpc') return event.type === 'rpc' || (event.type === 'http' && !!event.rpc)
    if (filter === 'app') return event.type === 'app'
    return event.type === 'http' || event.type === 'note'
  }
  return { events, judged, list: events.filter((event) => !folded.has(event.seq)), carried, level, keep }
}

/* ---- the log, as text ---- */

const time = (at) => {
  const date = new Date(at)
  const pad = (number, width = 2) => String(number).padStart(width, '0')
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds()) + '.' + pad(date.getMilliseconds(), 3)
}
const oneLine = (value) => (value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value))

/** One line per request and message, secrets already replaced. JSON-RPC content (tool arguments, results) only with messages: true. */
export function toLog(events, { messages = false } = {}) {
  const lines = []
  for (const event of events) {
    const stamp = time(event.at)
    if (event.type === 'http') {
      const what = event.rpc ? '  ' + event.rpc.map((call) => call.method + (call.id != null ? ' #' + call.id : '')).join(', ') : ''
      lines.push(stamp + ' → ' + event.method.padEnd(6) + ' ' + event.url + what + (event.request ? '  ' + oneLine(event.request) : ''))
      if (event.status === null) continue
      const head = event.resHeaders && event.resHeaders['www-authenticate'] ? '  www-authenticate: ' + event.resHeaders['www-authenticate'] : ''
      const answerStamp = time(event.at + (event.ms || 0))
      if (event.redirected) lines.push(answerStamp + ' ← redirect (not followed)  ' + event.ms + 'ms')
      else if (event.status === 0)
        lines.push(
          answerStamp +
            ' ✕ ' +
            (event.aborted ? 'aborted' : 'no answer' + (event.reach ? ' (' + event.reach + ')' : '')) +
            '  ' +
            event.ms +
            'ms  ' +
            (event.error || ''),
        )
      else
        lines.push(
          answerStamp +
            ' ← ' +
            String(event.status).padEnd(6) +
            ' ' +
            event.ms +
            'ms' +
            head +
            (event.response !== undefined ? '  ' + oneLine(event.response) : ''),
        )
    } else if (event.type === 'note') {
      if (event.kind === 'start') lines.push(stamp + ' ● sign-in started')
      else if (event.kind === 'register' && event.how === 'held')
        lines.push(stamp + ' ✕ client made beforehand not sent: first used with ' + event.params.was + ', asked for by ' + event.params.now)
      else if (event.kind === 'server')
        lines.push(stamp + ' ✕ authorization server metadata not used: looked up at ' + event.params.expected + ', says its issuer is ' + event.params.received)
      else if (event.kind === 'return' && event.how) lines.push(stamp + ' ✕ answer not used: not in the name of ' + event.params.expected)
      else if (event.kind === 'register')
        lines.push(stamp + ' ● client: ' + (event.how === 'metadata' ? 'metadata document ' : 'saved registration ') + (event.clientId || ''))
      else if (event.kind === 'redirect')
        lines.push(stamp + (event.held ? ' ✕ authorization page not opened (needs a press)  ' : ' ↗ authorization page  ') + event.url)
      else lines.push(stamp + ' ↙ returned  ' + oneLine(event.params))
    } else if (event.type === 'app') {
      const said = event.message && event.message.params
      if (event.kind === 'error') {
        lines.push(
          stamp +
            ' ✕ screen ' +
            (said && said.kind === 'csp'
              ? 'blocked ' + wordOf(said.blocked) + ' (' + wordOf(said.directive) + ')'
              : said && said.kind === 'left'
                ? 'left its page, and was closed'
                : 'error ' + wordOf(said && said.message)),
        )
        continue
      }
      const head = stamp + ' ▣ screen ' + (event.dir === 'in' ? '→ ' : '← ') + event.method + (event.id != null ? ' #' + event.id : '')
      const error = event.reply && event.reply.error
      /* A refused link is answered with a result, not an error. */
      const err =
        (event.refused ? '  refused' + (event.why ? ' (' + event.why + ')' : '') : error ? '  error' : '') +
        (error ? ' ' + error.code + ' ' + error.message : '')
      lines.push(head + err + (messages ? '  ' + oneLine(event.message) + (event.reply ? '  ⇒ ' + oneLine(event.reply) : '') : ''))
    } else {
      const arrow = event.dir === 'out' ? '⇢' : '⇠'
      const head = stamp + ' ' + arrow + ' ' + event.method + (event.id != null ? ' #' + event.id : '')
      const err = event.message && event.message.error ? '  error ' + event.message.error.code + ' ' + event.message.error.message : ''
      lines.push(head + err + (messages ? '  ' + oneLine(event.message) : ''))
    }
  }
  return lines.join('\n')
}

/* ---- keeping a sign-in across the redirect ---- */

/** The sign-in so far, per server address, until the page comes back. take() removes it, so it is read once. */
export function tripStore(storage, prefix) {
  const key = (url) => prefix + ':trip:' + url
  return {
    save(url, list) {
      try {
        storage.setItem(key(url), JSON.stringify({ at: Date.now(), list }))
      } catch (_) {
        /* storage blocked */
      }
    },
    take(url, maxAge = 30 * 60000) {
      let saved
      try {
        saved = JSON.parse(storage.getItem(key(url)))
      } catch (_) {
        saved = null
      }
      try {
        storage.removeItem(key(url))
      } catch (_) {
        /* storage blocked */
      }
      return saved && Date.now() - (saved.at || 0) < maxAge && Array.isArray(saved.list) ? saved.list : []
    },
    drop(url) {
      try {
        storage.removeItem(key(url))
      } catch (_) {
        /* storage blocked */
      }
    },
  }
}

/* ---- one request, as a curl command ---- */

/* Params that hold nothing a person typed or was told: sent as they were, with or without message content. */
const PLAIN_METHODS =
  /^(initialize|ping|server\/discover|(tools|prompts|resources)\/list|resources\/(templates\/list|read|subscribe|unsubscribe)|logging\/setLevel|subscriptions\/listen|notifications\/(initialized|cancelled))$/
/* Elsewhere, the params that are the content: what a person typed or answered, and what the server handed over to be sent back. */
const CONTENT_PARAMS = ['arguments', 'argument', 'context', 'inputResponses', 'requestState']
const CONTENT_METHODS = /^(tools\/call|prompts\/get|completion\/complete)$/

const shellQuoted = (text) => "'" + String(text).replace(/'/g, "'\\''") + "'"

function withoutContent(message, place) {
  const kept = Object.assign({}, message)
  if (message.result !== undefined) kept.result = place('result')
  if (message.error !== undefined) kept.error = place('error')
  if (message.params === undefined || PLAIN_METHODS.test(message.method)) return kept
  if (!CONTENT_METHODS.test(message.method)) return Object.assign(kept, { params: place('params') })
  kept.params = Object.fromEntries(Object.entries(message.params).map(([name, value]) => [name, CONTENT_PARAMS.includes(name) ? place(name) : value]))
  return kept
}

/* What the trace hid becomes a place to fill, named after what was there. */
function withPlaces(value, name, place) {
  if (value === HIDE) return place(name)
  if (typeof value === 'string') return value.includes(HIDE) ? value.split(HIDE).join(place('hidden')) : value
  if (Array.isArray(value)) return value.map((item) => withPlaces(item, name, place))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([field, fieldValue]) => {
      const isHidden = field.includes(HIDE)
      return [isHidden ? withPlaces(field, 'hidden', place) : field, withPlaces(fieldValue, isHidden ? 'hidden' : field, place)]
    }),
  )
}

/**
 * toCurl(event, carried, { messages }) → { command, places }
 * One recorded HTTP request as a curl command for a POSIX shell. carried: the messages rowsOf() folds into it. Nothing hidden comes back:
 * it is a place to fill, such as <token>, and places lists them. Message content is left as places too unless messages is true.
 */
export function toCurl(event, carried = [], { messages = false } = {}) {
  const places = []
  const place = (name) => {
    const written = '<' + name + '>'
    if (!places.includes(written)) places.push(written)
    return written
  }
  const url = withPlaces(
    String(event.url).replace(new RegExp('([?&#])([^=&#]+)=' + HIDE, 'g'), (all, separator, name) => separator + name + '=' + place(name)),
    'hidden',
    place,
  )
  const parts = ['curl' + (event.method === 'GET' ? '' : ' -X ' + event.method) + ' ' + shellQuoted(url)]
  const headerValue = (name, value) => {
    if (value !== HIDE) return withPlaces(value, name, place)
    if (name === 'authorization') return (event.authScheme ? event.authScheme + ' ' : '') + place('token')
    return place(name === 'mcp-session-id' ? 'session-id' : name)
  }
  for (const [name, value] of Object.entries(event.reqHeaders || {})) parts.push('-H ' + shellQuoted(name + ': ' + headerValue(name, value)))
  const sent = carried.filter((entry) => entry.dir === 'out').map((entry) => entry.message)
  let body
  if (sent.length) {
    const written = sent.map((message) => withPlaces(messages ? message : withoutContent(message, place), 'hidden', place))
    body = JSON.stringify(written.length > 1 ? written : written[0])
  } else if (event.rpc) body = place('body')
  else if (event.request !== undefined) {
    const written = withPlaces(event.request, 'body', place)
    const isForm = /x-www-form-urlencoded/.test((event.reqHeaders || {})['content-type'] || '') || event.kind === 'token' || event.kind === 'revoke'
    const formValue = (formField) => (/^<[^<>]+>$/.test(formField) ? formField : encodeURIComponent(formField))
    if (typeof written === 'string') body = written
    else if (isForm)
      body = Object.entries(written)
        .map(([name, fieldValue]) => encodeURIComponent(name) + '=' + formValue(String(fieldValue)))
        .join('&')
    else body = JSON.stringify(written)
  }
  if (body !== undefined) parts.push('--data-raw ' + shellQuoted(body))
  return { command: parts.join(' \\\n  '), places }
}
