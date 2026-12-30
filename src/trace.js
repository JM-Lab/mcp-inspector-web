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
 * session ids and header values are replaced with [REDACTED], by name, and every value learned to be secret is also scrubbed
 * from any text it turns up in, an address included (query, a password before the host, a token as a piece of the path).
 * JSON-RPC messages are what the person sends and gets (a tool's arguments, its result): in them a value under a name that
 * can only be a credential (password, access_token, api_key, …) is hidden too, also where it is written in a text (JSON as text,
 * an address), and toLog leaves messages out unless asked.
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
 *     .mark(secrets, plain)      header values a person marked Secret, hidden like the learned ones, and those they did not, which are shown
 *     .isPlain(text)             whether it is one of those shown: no secret under a credential's name either, where the server says it again
 *     .scrub(value)              the value with all of those hidden that have six characters or more
 *     .learned                   a number that grows when there is more to hide: what is on the page is hidden anew then (scrub)
 *     .clear()
 *   judge(events) → { level(event), flow, failure, hintFor(event) }   what went right and wrong (see below)
 *   protocolOf(events) → { era, version, level, probe, fellBack }   2026-07-28 (server/discover) or the 2025 way (initialize)
 *   revisionLevel(version)                        'current', 'info' or 'warn' for a negotiated revision
 *   rowsOf(events) → { list, carried, level, keep } the rows a list shows: a request with the messages it carried
 *   toLog(events, { messages }) → text            one line per event; JSON-RPC content only with messages: true
 *   hiddenIn(content, scrub)   a message, a body or headers as the page may show them, the names of their fields too
 *   hiddenEvent(event, scrub)  the same for all of an event, before it is written down or kept
 *   toCurl(event, carried, { messages }) → { command, places }   a request as one curl command, what is hidden as places to fill
 *   masked(value, names, isPlain), maskedUrl(url)    the same with secrets replaced, by the names they stand under
 *   secretsInUrl(url)                             the values maskedUrl replaces, less the words that are no secret elsewhere
 *   hintCodeOfReach(reach)                        the hint code for a request with no answer: what the probe found, or 'noAnswer'
 *   noAnswerHint(event)                           that hint whole: { code, host, https }, or 'ended' for a request this page ended itself
 *   maskedMessage(value, isPlain)                 a message's arguments or result, hidden as the debugger hides them. isPlain: a trace's
 *   tripStore(storage, prefix)                    keeps an exported sign-in per server: { save(url, list), take(url), drop(url) }
 *   tripIn(slot)                                  the same, in KEPT.trip of kept.js
 */

import { isPrivateFromPublic } from './address.js'
import { openKept } from './kept.js'
import { isMirrored, textOfHeader } from './mirror-headers.js'

/* What stands for a hidden value in Debug, History and all that is copied. Where an eye button shows the value, it is DOTS (hold.js). */
export const HIDE = '[REDACTED]'
/* Values that let someone act as the person, or finish or replay their sign-in. Matched on the name of a field in a body. */
const SECRET =
  /^(access_token|refresh_token|id_token|id_token_hint|client_secret|code|code_verifier|device_code|user_code|registration_access_token|assertion|client_assertion|subject_token|actor_token|password|passwd|state|authorization|proxy-authorization|cookie|set-cookie|mcp-session-id|session_id|sessionid|x-api-key|x-auth-token|api_key|apikey|access_key|key|token|secret|auth|jwt|sig|signature)$/i
/* A name in camelCase (githubPat, accessToken, APIKey) as one with _ in it. What is hidden in it by then (github, marked Secret) is a word. */
const withLines = (name) =>
  String(name)
    .replaceAll(HIDE, 'api')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
/*
 * A query key or a received header is hidden on a wider match: anything that sounds like a credential, since their names are
 * anyone's choice (?sessionId=, X-Auth-Token). An author or a keyword is none. What OAuth itself puts in an address and is public stays.
 */
const LOOSE =
  /token|secret|passw|passphrase|pwd|(^|[_-])pass($|[_-])|bearer|session|cookie|credential|jwt|signature|(^|[_-])(sig|pat)($|[_-])|key(?!_?(word|board))|auth(?!enticate|or(?!i[sz]))|^code$/i
/* Public by name: what OAuth puts in the open (a client's ID among it), and the scopes a server says a token has (X-OAuth-Scopes), which are not secrets. */
const PUBLIC =
  /^(client_id|software_id|code_challenge|code_challenge_method|token_type|token_type_hint|www-authenticate|proxy-authenticate|access-control-[a-z-]+|[a-z-]*scopes?)$/i
const hidden = (name) => SECRET.test(name) || ([name, withLines(name)].some((spelled) => LOOSE.test(spelled)) && !PUBLIC.test(name))
/*
 * Inside a JSON-RPC message (a tool's arguments, its result) only names that can hardly be anything but a credential are hidden:
 * a tool may well take a "code" to run or a "key" to look up, and hiding those would make the inspector useless for it.
 */
const SECRET_NAME =
  /^(access_token|refresh_token|id_token|client_secret|registration_access_token|client_assertion|password|passwd|passphrase|authorization|cookie|set-cookie|api_key|apikey|api-key|x-api-key|x_api_key|access_key|secret_key|private_key|secret|token|auth_token|bearer|jwt|session_token|code_verifier)$/i
/* A longer name that ends as a credential's does (bot_token, signing_secret, secret_access_key). A token that only turns a page or names a progress is not one. */
const SECRET_ENDING = /[_-](token|secret|password|passwd|(api|access|secret|private|signing)[_-]?key)$/i
const PLAIN_TOKEN = /(page|next|prev|previous|continuation|cursor|(^|[^a])sync|resume|progress)[_-]token$/i
const isSecretName = (name) => SECRET_NAME.test(name) || (SECRET_ENDING.test(name) && !PLAIN_TOKEN.test(name))
const SECRET_IN_MESSAGE = { test: (name) => isSecretName(withLines(name)) }
/* isPlain(text): what is no secret under such a name either. */
export const maskedMessage = (value, isPlain) => orHidden(() => masked(value, SECRET_IN_MESSAGE, isPlain))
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
const tokensIn = (seg) => seg.split(/[:;,@]|=(?=[^=])/).filter(isToken)
const tokenLike = (seg) => tokensIn(decoded(seg)).length > 0
/* A name of one letter (?k=, ?t=) says nothing of what it holds, so the value is asked. */
const isHiddenPair = (name, value) => value !== '' && (hidden(name) || (name.length === 1 && tokenLike(value)))
/*
 * Where tokens are given out, one can be under any name (refreshJwt, access): whatever looks like one is hidden there. It is not learned
 * (secretsIn asks by the name alone), since it can be the person's own number as well, which a tool may show.
 */
const isGiven = (value) => {
  if (Array.isArray(value)) return value.some(isGiven)
  /* One with a known secret in it, hidden by then, is a token all the same. */
  const text = typeof value === 'string' ? value.replaceAll(HIDE, '0'.repeat(20)) : ''
  return /^[\w.~+/=-]{20,}$/.test(text) && /\d/.test(text)
}
const SECRET_WITH_TOKENS = { test: (name, value) => SECRET_IN_OAUTH.test(name) || (!PUBLIC.test(name) && isGiven(value)) }
/* Sent headers whose values are shown. Every other one (a token in X-Api-Key, say) shows its name only. */
export const SHOWN_HEADERS = /^(content-type|content-length|accept|mcp-protocol-version|mcp-method|mcp-name|cache-control|last-event-id|origin)$/i
/* decodeURIComponent throws on a stray %, encodeURIComponent on half a character, and recording must never stop a request. */
const orAsIs = (change) => (text) => {
  try {
    return change(text)
  } catch (_) {
    return text
  }
}
export const decoded = orAsIs(decodeURIComponent)
/* JSON nested too deep to be read through is hidden whole. */
export const orHidden = (read) => {
  try {
    return read()
  } catch (_) {
    return HIDE
  }
}
export const encoded = orAsIs(encodeURIComponent)
/* What a screen sent, where a word goes: it can put anything there, such as an object that cannot be made a word. */
export const wordOf = (value) => (value && typeof value === 'object' ? JSON.stringify(value) : String(value ?? ''))
const MAX_BODY = 20000
/* How many secrets of one message are looked for in others: an answer can hold a million, and all are kept. */
const MOST_LEARNED = 1000
const STEPS = ['unauth', 'resource', 'server', 'register', 'redirect', 'return', 'token', 'ready']
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/* ---- masking ---- */

/* A schema says what a field called password is, and holds none: its words ("string") are not secrets, or they would be hidden everywhere. */
const IS_SCHEMA = /^(inputSchema|outputSchema|requestedSchema)$/
const NO_NAMES = { test: () => false }
const namesUnder = (name, names) => (IS_SCHEMA.test(name) ? NO_NAMES : names)
const isNever = () => false
/* A list too: a server written in Go gives the headers back so, { Authorization: ['Bearer ...'] }. */
const isAllPlain = (value, isPlain) => [value].flat().every((item) => typeof item !== 'object' && isPlain(String(item)))

export function masked(value, names = SECRET, isPlain = isNever) {
  if (typeof value === 'string') return maskedText(value, names, isPlain)
  if (Array.isArray(value)) return value.map((item) => masked(item, names, isPlain))
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [name, field] of Object.entries(value)) {
    const isHidden = names.test(name, field) && secretValue(name, field) && !isAllPlain(field, isPlain)
    out[name] = isHidden ? HIDE : masked(field, namesUnder(name, names), isPlain)
  }
  return out
}
/* Under a secret's name, whatever is there is hidden, whole. Not the empty, and not a number called code (a JSON-RPC error code). */
const secretValue = (name, value) => !(value == null || value === '' || typeof value === 'boolean' || (typeof value === 'number' && /^code$/i.test(name)))

/*
 * A text can hold the same names: a tool's answer is often JSON written as text, among words or in another JSON text (then with a \ before
 * each quote), and an address in it can have a password before the host or a credential in its query. found: is told each value.
 */
const QUOTED_NAME = /(\\{0,7})(["'])([^"'\\\n]{1,64})\1\2\s{0,20}:\s{0,20}(?:\1(["'])|(-?\d[\d.eE+-]*))/g
const PAIR = /((?:[?&#]|\\u0026)([^\s=&#?"'<>`]{1,64})=)((?:[^\s&#"'<>`)\\]|\\+(?:\/|u002B))+)/gi
const BEFORE_HOST = /(\b[a-z][a-z0-9+.\]-]{0,31}:\\{0,3}\/\\{0,3}\/)([^\s/?#@:"'<>`\\]*)(?::([^\s/?#@"'<>`\\]+(?:@[^\s/?#@"'<>`\\,;|()]*){0,20}))?@/gi
/* What stands where a secret goes ({api_key}, ${TOKEN}, <token>) is none. */
const isPlace = (text) => text === HIDE || /^(\$?\{[\w .-]*\}|<[\w .-]*>)$/.test(text)
function maskedText(text, names, isPlain = isNever, found = () => {}) {
  if (names === NO_NAMES || !/[:=]/.test(text)) return text
  const hides = (value) => {
    if (!value || isPlace(value) || isPlain(value)) return false
    found(value)
    return true
  }
  return maskedQuoted(text, names, hides)
    .replace(PAIR, (all, before, name, value) => (names.test(decoded(name)) && hides(decoded(value)) ? before + HIDE : all))
    .replace(BEFORE_HOST, (all, scheme, user, password) => {
      const shownUser = tokenLike(user) && hides(decoded(user)) ? HIDE : user
      return scheme + shownUser + (password === undefined ? '' : ':' + (hides(decoded(password)) ? HIDE : password)) + '@'
    })
}
function maskedQuoted(text, names, hides) {
  const pieces = []
  let done = 0
  QUOTED_NAME.lastIndex = 0
  for (let match = QUOTED_NAME.exec(text); match; match = QUOTED_NAME.exec(text)) {
    const [, slashes, quote, name, opened, number] = match
    if (!names.test(name)) continue
    const start = QUOTED_NAME.lastIndex - (number || '').length
    const end = number ? QUOTED_NAME.lastIndex : endOfQuoted(text, start, slashes.length, opened)
    /* A number in a text can be a count (of tokens, say), and is hidden there alone. */
    if (number ? !secretValue(name, Number(number)) : !hides(unescaped(text.slice(start, end)))) continue
    pieces.push(text.slice(done, start), number ? slashes + quote + HIDE + slashes + quote : HIDE)
    QUOTED_NAME.lastIndex = done = end
  }
  return pieces.join('') + text.slice(done)
}
/* The end of the text where it was cut off. slashes: how many \ stand before each quote around a value there, 1 in JSON inside JSON. */
function endOfQuoted(text, start, slashes, quote) {
  for (let at = text.indexOf(quote, start); at >= 0; at = text.indexOf(quote, at + 1)) {
    let before = 0
    while (at - before > start && text[at - before - 1] === '\\') before++
    if (before % (2 * slashes + 2) <= slashes) return at - Math.min(before, slashes)
  }
  return text.length
}
const unescaped = orAsIs((text) => JSON.parse('"' + text + '"'))

/* Done on the text, not with URL: URL would percent-encode [REDACTED]. Hides secrets in the query and fragment, a token in the path, and a password before the host. */
export function maskedUrl(url) {
  return String(url)
    .replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, '$1' + HIDE + '@')
    .replace(
      /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)([^?#]*)/i,
      (all, origin, path) =>
        origin +
        path
          .split('/')
          .map((seg) => (tokenLike(seg) ? HIDE : seg))
          .join('/'),
    )
    .replace(/([?&#])([^=&#?]+)=([^&#]*)/g, (all, separator, name, value) => (isHiddenPair(decoded(name), value) ? separator + name + '=' + HIDE : all))
    .replace(/([?&])([^=&#?]+)(?=[&#]|$)/g, (all, separator, word) => (tokenLike(word) ? separator + HIDE : all))
}
/* The values maskedUrl hides that are to be hidden elsewhere too. Under a name that only sounds like a secret, a word (?session=default) is none. */
export function secretsInUrl(url) {
  const text = String(url)
  const found = []
  for (const [, name, value] of text.matchAll(/[?&#]([^=&#?]+)=([^&#]*)/g))
    if (isHiddenPair(decoded(name), value) && (SECRET_IN_OAUTH.test(decoded(name)) || !/session|cookie|auth|key/i.test(name) || /\d/.test(decoded(value))))
      /* A server that reads a + as a space says it that way. */
      found.push(decoded(value), decoded(value.replaceAll('+', ' ')))
  for (const [, word] of text.matchAll(/[?&]([^=&#?]+)(?=[&#]|$)/g)) found.push(...tokensIn(decoded(word)))
  const [, before = '', path = ''] = /^[a-z][a-z0-9+.-]*:\/\/(?:([^/?#]*)@)?[^/?#]*([^?#]*)/i.exec(text) || []
  const [user, ...password] = before.split(':').map(decoded)
  /* A key can stand there with any password after it (sk-live-77:x). */
  found.push(password.join(':') || user, /\d/.test(user) ? user : '')
  for (const seg of path.split('/')) found.push(...tokensIn(decoded(seg)))
  return [...new Set(found.filter(Boolean))]
}

/*
 * Every value found under a secret name, so it can be scrubbed wherever else it appears. One written in a text only with a digit in it:
 * a description or an example says "password": "string" as well, and that word would be hidden everywhere.
 */
function secretsIn(value, out, names = SECRET) {
  if (typeof value === 'string') maskedText(value, names, isNever, (secret) => /\d/.test(secret) && out.push(secret))
  else if (Array.isArray(value)) for (const item of value) secretsIn(item, out, names)
  else if (value && typeof value === 'object')
    for (const [name, field] of Object.entries(value)) {
      if (names.test(name) && secretValue(name, field)) strings(field, out)
      else secretsIn(field, out, namesUnder(name, names))
    }
  return out
}
/* A schema under such a name says "type": "string", as every other tool does. */
const IS_TYPE = /^(string|number|integer|boolean|object)$/
function strings(value, out) {
  if (typeof value === 'string') !IS_TYPE.test(value) && out.push(value)
  else if (typeof value === 'number') out.push(String(value))
  else if (value && typeof value === 'object') for (const item of Object.values(value)) strings(item, out)
}

/* Shorter, and a secret would be found in every other word. */
const SHORTEST = 6
const fromBase64 = orAsIs((code) => new TextDecoder().decode(Uint8Array.from(atob(code), (char) => char.charCodeAt(0))))
/* The name and password of a header sent as Basic: a server that reads it can say the password by itself. A key alone goes in the place of the name. */
function namedInBasic(header) {
  const [, code] = /^Basic\s+(\S+)$/i.exec(header) || []
  const pair = code ? fromBase64(code) : ''
  const [name, ...password] = pair.split(':')
  return password.length ? [pair, password.join(':') || name] : []
}
const withoutScheme = (value) => value.replace(/^(Bearer|Basic|DPoP|Token|Key|Api-?Key)\s+/i, '')
/* What a header value says: itself, the token after its scheme, and the name and password in Basic. */
const saidIn = (value) => [value, withoutScheme(value), ...namedInBasic(value)]
/* As JSON writes it (PHP with a \ before each /, and some signs as their codes: Go, Gson, .NET and, for other alphabets, Python), an address and a form. */
function writingsOf(secret) {
  const inJson = JSON.stringify(secret).slice(1, -1)
  const inCodes = (signs) => inJson.replace(signs, (sign) => '\\u' + sign.charCodeAt(0).toString(16).padStart(4, '0'))
  const inNet = inCodes(/[&<>+'`]|[^ -~]/g).replace(/\\u..../g, (code) => '\\u' + code.slice(2).toUpperCase())
  const inForm = new URLSearchParams([['', secret]]).toString().slice(1)
  return [secret, inJson, inJson.replaceAll('/', '\\/'), inCodes(/[&<>]/g), inCodes(/[&<>=']/g), inCodes(/[^ -~]/g), inNet, encoded(secret), inForm]
}
/* How much may be compared for each character of a text, in characters. Secrets and a text that take more are made for each other. */
const MOST_COMPARED = 1000
/* What a look costs. All the writings of one secret at every place of a text stay under the limit. */
const LOOKED_UP = 110
/* The first two characters as a number, quick to rule out nearly every place in a large text. */
const firstTwo = (text, at) => text.charCodeAt(at) * 0x10000 + text.charCodeAt(at + 1)
/* Where a secret begins in a text, its length and its two ends say which it can be. */
const endsOf = (text, at, length) => length + text.slice(at, at + SHORTEST) + text.slice(at + length - SHORTEST, at + length)

/*
 * Hides the values it is taught, wherever they turn up in a text, or in the texts of a list or an object (a copy is made of those).
 * learn(secret) is for good. mark(secrets, plain) takes the place of those marked before, and a plain one is shown, also where it was learned.
 */
export function secretHider() {
  const learned = new Set()
  let marked = []
  let plain = new Set()
  let changes = 0
  /* What is looked for by its ends, and how long what begins with the same characters is, the longest first. Made anew after mark(), when asked for. */
  let byEnds = new Map()
  let lengths = null
  let firsts = new Set()
  const partsOf = (secrets) => [...secrets].filter((secret) => typeof secret === 'string').flatMap(saidIn)
  /* The name of a credential (password) is no secret: hidden, it would not say any more what stands beside it. */
  const isLong = (text) => text.trim().length >= SHORTEST && !HIDE.includes(text) && !SECRET.test(text) && !SECRET_NAME.test(text)
  function learn(secret) {
    for (const said of partsOf([secret]).filter(isLong)) {
      if (learned.has(said)) continue
      learned.add(said)
      changes++
      if (lengths && !isPlain(said)) seek(said)
    }
  }
  function mark(secrets, plainOnes = []) {
    marked = partsOf(secrets).filter(isLong)
    plain = new Set(partsOf(plainOnes))
    for (const said of partsOf(secrets)) plain.delete(said)
    changes++
    lengths = null
  }
  const isPlain = (text) => plain.has(text) || plain.has(withoutScheme(text))
  function seek(secret) {
    for (const writing of new Set(writingsOf(secret))) {
      const [begins, ends] = [writing.slice(0, SHORTEST), endsOf(writing, 0, writing.length)]
      const known = lengths.get(begins) || []
      if (!known.includes(writing.length))
        lengths.set(
          begins,
          [...known, writing.length].sort((one, other) => other - one),
        )
      if (!byEnds.has(ends)) byEnds.set(ends, [])
      byEnds.get(ends).push(writing)
      firsts.add(firstTwo(writing, 0))
    }
  }
  function order() {
    byEnds = new Map()
    lengths = new Map()
    firsts = new Set()
    for (const secret of new Set([...marked, ...[...learned].filter((one) => !isPlain(one))])) seek(secret)
  }
  function scrubText(text) {
    if (!lengths) order()
    if (!lengths.size) return text
    let left = MOST_COMPARED * (text.length + 100)
    let shown = ''
    let done = 0
    for (let at = 0; at <= text.length - SHORTEST; at++) {
      if (!firsts.has(firstTwo(text, at))) continue
      for (const length of lengths.get(text.slice(at, at + SHORTEST)) || []) {
        const alike = byEnds.get(endsOf(text, at, length)) || []
        if ((left -= LOOKED_UP + alike.length * length) < 0) return HIDE
        if (!alike.some((secret) => text.startsWith(secret, at))) continue
        shown += text.slice(done, at) + HIDE
        done = at + length
        at = done - 1
        break
      }
    }
    return shown + text.slice(done)
  }
  function scrub(value) {
    if (typeof value === 'string') return scrubText(value)
    if (Array.isArray(value)) return value.map(scrub)
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, field]) => [name, scrub(field)]))
    return value
  }
  return { learn, mark, scrub, isPlain, count: () => changes }
}

/*
 * A copy of content (a message, a body, headers) for the page. A secret in it can be a number or the name of a field too, which scrub leaves.
 * scrub(text, isNumber) is told that a text is a number.
 * With keepsNames, content is the schema of an input, which is filled in by its names: they stay, also where required and $ref say them.
 */
export function hiddenIn(content, scrub, keepsNames = false) {
  const requiredNames = new Set()
  function hide(key, value) {
    if (keepsNames && (requiredNames.has(this) || (key === '$ref' && String(value).startsWith('#')))) return value
    if (typeof value === 'string') return scrub(value)
    if (typeof value === 'number') return scrub(String(value), true) === String(value) ? value : HIDE
    if (key === 'required' && Array.isArray(value)) requiredNames.add(value)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).map(([name, field]) => [keepsNames ? name : scrub(name), field]))
  }
  return content === undefined ? undefined : orHidden(() => JSON.parse(JSON.stringify(content, hide)))
}
/* The same for a recorded event. */
const CONTENT = ['request', 'resHeaders', 'response', 'message', 'reply', 'params', 'error']
export function hiddenEvent(event, scrub) {
  const shown = scrub(event)
  /* A reply that is a number is that of the event with the answer. */
  for (const name of CONTENT) if (event[name] != null && !(name === 'reply' && typeof event[name] === 'number')) shown[name] = hiddenIn(event[name], scrub)
  return shown
}

/*
 * What some JSON-RPC requests left in a trace, as a trace of its own to read: each of them (by the seq of its event), the HTTP request
 * that carried it and its answer, as they are by now. Copies, with what the trace has learned to hide hidden.
 * Nothing is recorded into it and it does not change: a request that is not answered yet stays so in it.
 */
export function requestTrace(trace, seqs) {
  const asked = trace.events.filter((event) => seqs.includes(event.seq))
  const own = new Set(asked.flatMap((event) => [event.seq, event.http, event.reply]))
  const events = trace.events.filter((event) => own.has(event.seq)).map((event) => JSON.parse(JSON.stringify(hiddenEvent(event, trace.scrub))))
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
  /* From the start: back from the authorization page, the first request has it in it, and is to another address. */
  for (const secret of secretsInUrl(opts.url || '')) secrets.learn(secret)
  /* The header values of a person, who can mark them and take the mark off again: apart from what was learned, which stays. */
  const marks = new Set()
  let told = '[[],[]]'
  function mark(values, plainValues = []) {
    const asSent = (list) => list.map((value) => String(value).trim()).filter(Boolean)
    for (const value of asSent(values)) marks.add(value)
    /* The same value under two headers, marked once: a secret. */
    const plain = asSent(plainValues).filter((value) => !asSent(values).includes(value))
    for (const value of plain) marks.delete(value)
    const now = JSON.stringify([[...marks], plain])
    if (now === told) return
    told = now
    secrets.mark(marks, plain)
    /* A short one is not looked for in texts, so it is taken out of the headers recorded while it was not marked. */
    for (const { reqHeaders = {} } of events)
      for (const [name, value] of Object.entries(reqHeaders)) if (marks.has(value) && !SHOWN_HEADERS.test(name)) reqHeaders[name] = HIDE
    changed()
  }
  const { isPlain } = secrets
  const hide = secrets.scrub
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
   * What a header list shows. Sent headers: names always, values only for the harmless ones and the ones a person did not mark Secret, since
   * a token can be under any name (X-Api-Key); every hidden value is learned as a secret. Received headers: everything but the ones named
   * like a credential.
   */
  function shownHeaders(list, received) {
    const out = {}
    for (const [name, value] of list) {
      if (received ? !hidden(name) || isPlain(value) : SHOWN_HEADERS.test(name) || isPlain(value)) {
        /* In base64 a secret is not seen as one: such a header is shown as what it says, with the secret hidden. */
        const says = textOfHeader(value)
        const shown = says === value ? value : hide(says)
        out[name] = shown !== says ? shown : hide(/^(content-)?location$/.test(name) ? maskedUrl(value) : value)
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
    return masked(hide(data), names, isPlain)
  }

  function requested(input, init) {
    const url = typeof input === 'string' ? input : input && input.url ? input.url : String(input)
    const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase()
    const text = bodyText(init && init.body)
    const kind = (init && init.traceKind) || kindOf(method, url, text, opts.url)
    for (const secret of secretsInUrl(url)) secrets.learn(secret)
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
    event.url = hide(maskedUrl(url))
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
          const said = hide(String((error && error.message) || error).replace(/\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s"'<>`]+/gi, maskedUrl))
          record.event.error = maskedText(said, { test: hidden }, isPlain)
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
    if (kind === 'mcp' && type) event.isMcp = isMcpType(type)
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

  const shownMessage = (message) => orHidden(() => maskedAndLearned(message))
  function maskedAndLearned(message) {
    for (const secret of secretsIn(message, [], SECRET_IN_MESSAGE).slice(0, MOST_LEARNED)) secrets.learn(secret)
    const { uri, argument } = (message && message.params) || {}
    /* The address of a resource can hold one as well: notes://list?api_key=... */
    if (typeof uri === 'string')
      for (const [, name, value] of uri.matchAll(/[?&]([^=&#?]+)=([^&#]*)/g)) if (SECRET_IN_MESSAGE.test(decoded(name))) secrets.learn(decoded(value))
    /* A completion asks with the name beside what is typed so far. Half a secret can be a word like any other, and is then hidden there alone. */
    const isHalfSecret = argument && argument.value && SECRET_IN_MESSAGE.test(argument.name)
    if (isHalfSecret && /\d/.test(argument.value)) secrets.learn(String(argument.value))
    const shown = masked(hide(message), SECRET_IN_MESSAGE, isPlain)
    if (isHalfSecret) shown.params.argument.value = HIDE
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
      url: hide(maskedUrl(authUrl)),
      params: hide(masked(params)),
    })
  }

  /* An address as a server names it: as long as it likes, and maybe with something in it that was sent there. */
  const named = (address) => hide(String(address)).slice(0, 300)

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
    push({ type: 'note', kind: 'return', ok: !!get('code') && !get('error'), params: hide(masked(params)) })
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
    mark,
    learn: secrets.learn,
    isPlain,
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
const isMcpType = (type) => /[/+]json$|^text\/event-stream$/i.test(String(type).split(';')[0].trim())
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
    /* The header itself can be hidden: a person who sends application/json as a header value has it marked Secret. */
    if (event.isMcp !== undefined) return !event.isMcp
    const type = event.resHeaders && event.resHeaders['content-type']
    return type ? !isMcpType(type) : unanswered.has(event.seq)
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
  /* By the HTTP request too: of a sign-in that left the page and came back, the messages are not there (exportFlow). */
  const asksFor = (event, method) =>
    event.type === 'rpc' ? event.dir === 'out' && event.method === method : (event.rpc || []).some((call) => call.method === method)
  for (const event of events) {
    if (!asksFor(event, 'server/discover')) continue
    if (!events.some((other) => other.run === event.run && other.seq > event.seq && asksFor(other, 'initialize'))) continue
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
export const tripIn = (slot) => ({
  save: (url, list) => void slot.set(url, { at: Date.now(), list }),
  take(url, maxAge = 30 * 60000) {
    const saved = slot.get(url)
    slot.remove(url)
    return saved && Date.now() - (saved.at || 0) < maxAge && Array.isArray(saved.list) ? saved.list : []
  },
  drop: (url) => void slot.remove(url),
})
export const tripStore = (storage, prefix) => tripIn(openKept({ prefix, local: storage, session: storage }).kept.trip)

/* ---- one request, as a curl command ---- */

/* Params that hold nothing a person typed or was told: sent as they were, with or without message content. */
const PLAIN_METHODS =
  /^(initialize|ping|server\/discover|(tools|prompts|resources)\/list|resources\/(templates\/list|read|subscribe|unsubscribe)|logging\/setLevel|subscriptions\/listen|notifications\/(initialized|cancelled))$/
/* Elsewhere, the params that are the content: what a person typed or answered, and what the server handed over to be sent back. */
const CONTENT_PARAMS = ['arguments', 'argument', 'context', 'inputResponses', 'requestState']
const CONTENT_METHODS = /^(tools\/call|prompts\/get|completion\/complete)$/

const HIDDEN_IN_QUERY = /([?&#])([^=&#]+)=\[REDACTED\]/g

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
    String(event.url).replace(HIDDEN_IN_QUERY, (all, separator, name) => separator + name + '=' + place(name.includes(HIDE) ? 'hidden' : name)),
    'hidden',
    place,
  )
  const parts = ['curl' + (event.method === 'GET' ? '' : ' -X ' + event.method) + ' ' + shellQuoted(url)]
  const headerValue = (name, value) => {
    if (value !== HIDE) return withPlaces(value, name, place)
    if (name === 'authorization') return (event.authScheme ? event.authScheme + ' ' : '') + place('token')
    return place(name === 'mcp-session-id' ? 'session-id' : name)
  }
  for (const [name, value] of Object.entries(event.reqHeaders || {}))
    parts.push('-H ' + shellQuoted(withPlaces(name, 'hidden', place) + ': ' + headerValue(name.includes(HIDE) ? 'hidden' : name, value)))
  const sent = carried.filter((entry) => entry.dir === 'out').map((entry) => entry.message)
  let body
  if (sent.length) {
    const written = sent.map((message) => withPlaces(messages ? message : withoutContent(message, place), 'hidden', place))
    body = JSON.stringify(written.length > 1 ? written : written[0])
  } else if (event.rpc) body = place('body')
  else if (event.request !== undefined) {
    const written = withPlaces(event.request, 'body', place)
    const isForm = /x-www-form-urlencoded/.test((event.reqHeaders || {})['content-type'] || '') || event.kind === 'token' || event.kind === 'revoke'
    const isWritten = (piece) => places.includes(piece)
    const formValue = (formField) =>
      formField
        .split(/(<[^<>]+>)/)
        .map((piece) => (isWritten(piece) ? piece : encodeURIComponent(piece)))
        .join('')
    if (typeof written === 'string') body = written
    else if (isForm)
      body = Object.entries(written)
        .map(([name, fieldValue]) => formValue(name) + '=' + formValue(String(fieldValue)))
        .join('&')
    else body = JSON.stringify(written)
  }
  if (body !== undefined) parts.push('--data-raw ' + shellQuoted(body))
  return { command: parts.join(' \\\n  '), places }
}
