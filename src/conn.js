/*
 * One connection to one server, through the official SDK (@modelcontextprotocol/client).
 * It knows nothing of the UI: events go out through hooks, so the browser bundle and `node --test` run the same code.
 *   hooks.onLog(conn)            a message was sent or received
 *   hooks.onListsChanged(conn)   the server said a list changed
 *   hooks.onStream(conn)         something happened to the stream such notices come on (conn.stream has what and when), or a subscription ended by
 *                                itself (conn.endedSubs)
 *   hooks.onElicit(conn, params) the server asks for input (a form, or with params.mode 'url' an address to open); resolve to { action, content }
 *   hooks.onElicitComplete(conn, elicitationId)   the server says what was asked at an address is finished
 *   hooks.onSample(conn, params, signal)   the server asks for a model's reply (sampling/createMessage); resolve to the reply, or
 *                                          throw to refuse it. Sampling is declared only when this hook is given.
 *   hooks.authProvider(server)   an OAuth provider (none means no OAuth)
 *   hooks.hasTokens(server)      whether OAuth tokens are already stored
 *   hooks.explain(error, oauth)  the error sentence shown to a person
 *   hooks.clientInfo             { name, version } sent in initialize
 *   hooks.apps                   declare MCP Apps (io.modelcontextprotocol/ui): this page opens tools' screens
 * Every HTTP request and JSON-RPC message also goes into conn.trace (trace.js), which the debugger draws.
 * withScope(fetch, serverUrl, scopeOf) is exported for its test: the fetch that names a given OAuth scope in the server's 401.
 *
 * Two ways of speaking the protocol are handled, and the server decides which (conn.era, after connecting):
 *   'modern'   revision 2026-07-28 and later: the client asks server/discover, there is no initialize and no session,
 *              and notifications come on a subscriptions/listen stream it opens
 *   'legacy'   the 2025 revisions: initialize, a session id, notifications on the GET stream, resources/subscribe
 * The client probes with server/discover first and falls back to initialize when the server does not know it. The SDK gives up
 * on a server that answers the probe with 403, 5xx or something it cannot read, so that one is asked once more, with initialize alone.
 * What differs between them is hidden behind send(): ping, and subscribing to a resource, work on both, and a tool of 2026-07-28 gets the
 * headers it asks for.
 *
 * close() lets go of the connection. disconnect() is a person ending it: a session is given back to the server too.
 *
 * connect({ oauth, callback, scope, anew }): oauth for a sign-in the person asked for, callback for the answer it came back with, scope
 * for the scope that sign-in asks for, in place of the one the server or its client names, and anew for one they ask for while signed in:
 * it goes on to the authorization server also where this server lets anybody connect. A request refused for its scope (403
 * insufficient_scope) fails with the SDK's InsufficientScopeError: nothing signs in again by itself (sign-in-ended.js reads it).
 *
 * server.timeouts are the time limits of this one server (timeouts.js). They are read each time connect() runs, into conn.timeouts: a
 * change holds from the next connect.
 */
import './no-eval-probe.js'
import {
  Client,
  SdkError,
  SdkErrorCode,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  auth,
  extractWWWAuthenticateParams,
} from '@modelcontextprotocol/client'
import { CLIENT_MOVED, isAuthError, isNetError, serverErrorOf } from './lib.js'
import { leftOutLogger, leftOutOf, sift } from './left-out.js'
import { headersFor, listed } from './mirror-headers.js'
import { probeRefused } from './negotiate.js'
import { NO_LIMIT, limitError, timeLimits, timeoutsOf } from './timeouts.js'
import { sharedRefresh } from './oauth-refresh.js'
import { scopeAsked } from './sign-in-ended.js'
import { createTrace, SHOWN_HEADERS } from './trace.js'

/* MCP Apps (tools' screens): the extension a client declares, and the kind of page it opens. app-screen.js uses the same names. */
export const APP_EXTENSION = 'io.modelcontextprotocol/ui'
export const APP_MIME = 'text/html;profile=mcp-app'

/* conn.log keeps the latest messages, as the trace does: a server that sends without end does not fill the page's memory. */
const LOG_LIMIT = 500
const keep = (conn) => {
  if (conn.log.length > LOG_LIMIT) conn.log.length = LOG_LIMIT
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/* What tap() puts in the error it ends a request with, to tell it from one the server sent. */
const STREAM_ENDED = Object.freeze({ streamEnded: true })
const named = (error) => (error && error.data === STREAM_ENDED ? Object.assign(new Error(error.message), { code: 'STREAM_ENDED' }) : error)

/*
 * Which send() asked what: the SDK hands the onresumptiontoken a request was made with on to the transport as it is, with every message
 * of that request and with no other. One made for a send() is the way from a message back to it.
 */
const askedBy = new WeakMap()
function markOf(onSent) {
  const mark = () => {}
  askedBy.set(mark, onSent)
  return mark
}

/**
 * Wraps the transport's send and onmessage so every message lands in the trace.
 * An answer that comes as a stream can end, or break off and not be taken up again, with no answer in it. None comes any more then, and
 * the SDK would let the request wait until a time limit passes, so it is ended here.
 */
export function tap(transport, conn) {
  const send = transport.send.bind(transport)
  const unanswered = new Set()
  transport.send = (msg, opts) => {
    for (const message of [].concat(msg)) {
      conn.log.unshift({
        method: message.method || 'response',
        dir: 'out',
        id: message.id,
        request: message,
        at: new Date(),
        t0: now(),
        ms: null,
        response: null,
        error: null,
        answer: message.method == null,
      })
    }
    keep(conn)
    const recorded = conn.trace.sent(msg)
    /* Its requests only: the notice that cancels one goes out with the same mark. */
    const onSent = opts && askedBy.get(opts.onresumptiontoken)
    if (onSent) for (const event of recorded) if (event.id != null && !event.answer) onSent(event.seq)
    conn.hooks.onLog(conn)
    const asked = [].concat(msg).filter((message) => message.method != null && message.id != null)
    /* The SDK asks to be told of the end itself where the stream is all there is to come (subscriptions/listen). */
    if (!asked.length || (opts && opts.onRequestStreamEnd)) return send(msg, opts)
    for (const { id } of asked) unanswered.add(id)
    const onRequestStreamEnd = () => {
      for (const { id } of asked)
        if (unanswered.delete(id) && handler)
          handler({ jsonrpc: '2.0', id, error: { code: -32000, message: 'The stream ended with no answer in it', data: STREAM_ENDED } })
    }
    return send(msg, { ...opts, onRequestStreamEnd })
  }
  let handler = null
  const wrapped = (msg, extra) => {
    conn.trace.received(msg)
    if (msg.method == null) unanswered.delete(msg.id)
    /* Only a request of the page's own waits for a reply: an answer it sent to the server's request (same id, the server's numbering) does not. */
    const hit =
      msg.id != null && msg.method == null
        ? conn.log.find((entry) => entry.dir === 'out' && !entry.answer && entry.id === msg.id && entry.response == null)
        : null
    if (hit) {
      hit.response = msg
      hit.ms = Math.round(now() - hit.t0)
    } else {
      conn.log.unshift({ method: msg.method || 'message', dir: 'in', request: msg, at: new Date(), ms: null, response: null, error: null })
      keep(conn)
      conn.unseen++
    }
    conn.hooks.onLog(conn)
    if (handler) handler(hit ? sift(conn, hit.request, msg) : msg, extra)
  }
  Object.defineProperty(transport, 'onmessage', {
    configurable: true,
    get: () => (handler ? wrapped : undefined),
    set: (fn) => {
      handler = fn
    },
  })
}

/**
 * What a person marked Secret for a server (marked), and the header values they did not (plain), which are no secrets. The site's own server
 * has no check for the headers the site gives it (given): nobody was asked, and they are secrets.
 */
export function secretMarksOf({ custom, headers, plainHeaders, clientSecret }) {
  const entries = Object.entries(headers || {})
  if (!custom)
    return { marked: [clientSecret].filter(Boolean), plain: [], given: entries.filter(([name]) => !SHOWN_HEADERS.test(name)).map(([, value]) => value) }
  const isPlain = ([name]) => (plainHeaders || []).includes(name)
  const valuesOf = (list) => list.map(([, value]) => value)
  const marked = [...valuesOf(entries.filter((entry) => !isPlain(entry))), clientSecret].filter(Boolean)
  return { marked, plain: valuesOf(entries.filter(isPlain)), given: [] }
}

/*
 * The header tokens (server.headers) go with the requests to the MCP server's address, and nowhere else. Given to the SDK as requestInit,
 * they would also go with the OAuth requests (metadata, registration, token), to an authorization server that may be another site.
 * A header the request already has (the SDK's own Authorization from OAuth, say) is kept.
 */
const endpoint = (url) => {
  try {
    const parsed = new URL(String(url))
    return parsed.origin + parsed.pathname.replace(/\/$/, '')
  } catch (_) {
    return String(url)
  }
}
function withHeaders(fetchFn, server) {
  const target = endpoint(server.url)
  return async (input, init = {}) => {
    const extra = Object.entries(server.headers || {})
    const url = typeof input === 'string' ? input : input && input.url ? input.url : String(input)
    if (!extra.length || endpoint(url) !== target) return fetchFn(input, init)
    const headers = new Headers(input && typeof input === 'object' && input.headers ? input.headers : undefined)
    new Headers(init && init.headers).forEach((value, name) => headers.set(name, value))
    for (const [name, value] of extra) if (!headers.has(name)) headers.set(name, value)
    return fetchFn(input, Object.assign({}, init, { headers }))
  }
}

/*
 * What is known of the stream that list changes come on (conn.stream), as the time of each, null for what has not happened: it was asked
 * for, the server opened it, the last notice came, it ended. One that says nothing looks the same as one whose other end is gone, so
 * nothing here says that it is alive.
 */
const newStream = () => ({ asked: null, opened: null, last: null, ended: null })
/* Puts such times on the stream a connection has now. A later connection has one of its own, and is not told of this one. */
function streamTeller(conn) {
  const { stream } = conn
  return (times) => {
    Object.assign(stream, times)
    if (conn.stream === stream) conn.hooks.onStream(conn)
  }
}

/* The same body, and a word when there is no more of it: read to its end, broken off or let go. */
function tellEnd(body, onEnd) {
  const reader = body.getReader()
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (!done) return controller.enqueue(value)
        controller.close()
      } catch (error) {
        controller.error(error)
      }
      onEnd()
    },
    cancel(reason) {
      onEnd()
      return reader.cancel(reason)
    },
  })
}

/*
 * The two requests of a 2025 connection that carry no message.
 *   GET      the stream for what the server sends on its own. The SDK opens it, and opens it again when it ends, and tells neither.
 *            A server without one says so with a 405. What another gives in its place (a page, JSON) the SDK would read as a stream
 *            that ended, and ask for again every second, so that is made a 405 too
 *   DELETE   gives the session back. It goes out as the connection is closed (disconnect), and closing would take it back
 */
const SESSION_END_LIMIT = 10000
function withSession(fetchFn, conn) {
  const target = endpoint(conn.server.url)
  const { stream } = conn
  const tell = streamTeller(conn)
  return async (input, init = {}) => {
    if (init.method === 'DELETE') return fetchFn(input, { ...init, signal: AbortSignal.timeout(SESSION_END_LIMIT) })
    /* Unless the stream has ended, a GET with Last-Event-ID takes up the answer to a request that broke off. */
    const resumesAnswer = stream.ended === null && new Headers(init.headers).has('last-event-id')
    if (init.method !== 'GET' || endpoint(input) !== target || resumesAnswer) return fetchFn(input, init)
    let opens = false
    tell({ asked: Date.now() })
    try {
      const response = await fetchFn(input, init)
      const { ok, body, status, statusText, headers } = response
      opens = ok && Boolean(body) && /event-stream/i.test(headers.get('content-type') || '')
      const isNone = status === 405 || (ok && !opens)
      if (isNone && stream.ended !== null && conn.stream === stream) streamGivenUp(conn)
      if (!opens) return ok ? new Response(null, { status: 405 }) : response
      conn.isStreamGivenUp = false
      tell({ opened: Date.now(), last: null, ended: null })
      const told = tellEnd(body, () => tell({ ended: Date.now() }))
      return new Response(told, { status, statusText, headers })
    } finally {
      if (!opens) tell({ asked: null })
    }
  }
}

/* The waits before the stream of list changes is opened again. One that held for HELD starts over with the first. */
const REOPEN_WAITS = [1000, 5000, 20000, 60000]
const HELD = 60000

/*
 * The stream a 2026-07-28 server tells of changed lists on. The SDK does not open it again when it ends, as it does with the one of a 2025
 * connection. What changed in between was not told, so the lists are read again then. Exported for its test.
 */
export function listenForChanges(conn, client, want) {
  const tell = streamTeller(conn)
  let tries = 0
  let wasOpen = false
  const openAgain = () => {
    if (conn.client === client && tries < REOPEN_WAITS.length) conn.reopening = setTimeout(open, REOPEN_WAITS[tries++])
  }
  const open = async () => {
    let sub
    try {
      sub = await client.listen(want)
    } catch (error) {
      if (!wasOpen) tell({ asked: null })
      else if (!isAuthError(error)) openAgain()
      return
    }
    if (conn.client !== client) return sub.close().catch(() => {})
    const opened = Date.now()
    conn.listens.set('', sub)
    tell({ opened, last: null, ended: null })
    if (wasOpen) conn.hooks.onListsChanged(conn)
    wasOpen = true
    await sub.closed
    tell({ ended: Date.now() })
    if (conn.client !== client) return
    conn.listens.delete('')
    if (Date.now() - opened >= HELD) tries = 0
    openAgain()
  }
  tell({ asked: Date.now() })
  open()
}

/* Subscriptions that ended by themselves: nobody is told of a change any more, so they do not count as on. */
function subscriptionsEnded(conn, uris) {
  for (const uri of uris) {
    conn.subs.delete(uri)
    conn.endedSubs.add(uri)
  }
  conn.hooks.onStream(conn)
}

/* The stream of a 2025 connection, which the notices for its subscriptions come on too, is not opened again by the SDK. */
function streamGivenUp(conn) {
  conn.isStreamGivenUp = true
  subscriptionsEnded(conn, [...conn.subs])
}

/*
 * A scope given with an OAuth client made beforehand is the one asked for. The SDK asks for the scope in the server's 401
 * (WWW-Authenticate), else the scopes the server lists, so the 401 the SDK reads names the given scope in their place.
 * Debug still shows the 401 as the server sent it.
 */
const SCOPE_SAID = /scope=("[^"]*"|[^\s,]+)/i
export function withScope(fetchFn, serverUrl, scopeOf) {
  const target = endpoint(serverUrl)
  return async (input, init) => {
    const response = await fetchFn(input, init)
    const scope = scopeOf()
    const url = typeof input === 'string' ? input : input && input.url ? input.url : String(input)
    if (!scope || response.status !== 401 || endpoint(url) !== target) return response
    const challenge = response.headers.get('www-authenticate') || 'Bearer'
    const quoted = '"' + scope.replace(/["\\]/g, '') + '"'
    const challengeWithScope = SCOPE_SAID.test(challenge)
      ? challenge.replace(SCOPE_SAID, 'scope=' + quoted)
      : challenge + (/^\s*bearer\s*$/i.test(challenge) ? ' ' : ', ') + 'scope=' + quoted
    const headers = new Headers(response.headers)
    headers.set('www-authenticate', challengeWithScope)
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }
}

/*
 * What a server that is connected to says (WWW-Authenticate) where it refuses a request for the sign-in, kept as conn.refusal. Such a
 * server may let anybody connect, and connecting to it then starts no sign-in: one a person asks for goes by what was said here.
 */
function noteRefusals(fetchFn, conn) {
  const target = endpoint(conn.server.url)
  return async (input, init) => {
    const response = await fetchFn(input, init)
    if (conn.state !== 'connected' || endpoint(input && input.url ? input.url : input) !== target) return response
    const said = response.headers.get('www-authenticate') || ''
    if (response.status === 401 || (response.status === 403 && /insufficient_scope/.test(said))) conn.refusal = said || 'Bearer'
    return response
  }
}

/* The scope to sign in for, in place of the one the server names. */
const scopeToAsk = ({ asksScope, server }) => asksScope || (server.oauthClient && server.oauthClient.scope) || ''

/*
 * Signs in to a server that has connected without asking for it: it refused a request since, or is signed in to again. It ends as a
 * connect that was refused does: the page leaves.
 */
async function signInFrom(conn, provider) {
  const headers = { 'www-authenticate': conn.refusal || 'Bearer' }
  const { error, scope: named, resourceMetadataUrl } = extractWWWAuthenticateParams(new Response(null, { status: 401, headers }))
  /* What a 403 names is the scope that one request lacked, not the one to sign in for. */
  const scope = scopeToAsk(conn) || (error === 'insufficient_scope' ? undefined : named)
  await auth(provider, { serverUrl: conn.server.url, resourceMetadataUrl, scope, forceReauthorization: true, fetchFn: conn.trace.fetch })
  throw new UnauthorizedError()
}

/*
 * How long until a stream that ended is opened again. The SDK waits as long as the server says (retry), be it nothing at all or more
 * than a timer can count, which is nothing too: then it would ask without a pause.
 */
const REOPEN_MIN_MS = 1000
function reopenLater(reopen, delay) {
  const timer = setTimeout(reopen, Math.min(Math.max(delay, REOPEN_MIN_MS), NO_LIMIT))
  return () => clearTimeout(timer)
}

/** Sent in initialize. `npm version` keeps the version in step with package.json (scripts/version.js). */
export const CLIENT_INFO = { name: 'mcp-inspector-web', version: '0.1.6' }

const NO_HOOKS = {
  clientInfo: CLIENT_INFO,
  onLog() {},
  onListsChanged() {},
  onStream() {},
  onElicit: async () => ({ action: 'decline' }),
  onElicitComplete() {},
  authProvider: null,
  hasTokens: () => false,
  explain: (error) => String((error && error.message) || error),
}

/* What the server is told this page can do. */
const capabilitiesOf = ({ hooks }) =>
  Object.assign(
    { elicitation: { form: {}, url: {} } },
    hooks.onSample ? { sampling: {} } : {},
    /* Tools' screens (MCP Apps) are declared only where the page can open them (options.appFrame). */
    hooks.apps ? { extensions: { [APP_EXTENSION]: { mimeTypes: [APP_MIME] } } } : {},
  )

/* The SDK's client with what this page can do, and what the server may ask of it. mode: 'auto', or 'legacy' for initialize alone. */
function newClient(conn, mode) {
  const client = new Client(Object.assign({}, CLIENT_INFO, conn.hooks.clientInfo), {
    capabilities: capabilitiesOf(conn),
    logger: leftOutLogger(conn),
    versionNegotiation: { mode },
  })
  client.fallbackNotificationHandler = async () => {}
  /* The same words come for an answer that broke off and could not be taken up. The stream has not ended then. */
  client.onerror = (error) => {
    if (conn.client === client && conn.stream.ended !== null && /^Maximum reconnection attempts/.test(error.message)) streamGivenUp(conn)
  }
  for (const kind of ['tools', 'prompts', 'resources']) {
    client.setNotificationHandler('notifications/' + kind + '/list_changed', () => {
      conn.stream.last = Date.now()
      conn.hooks.onStream(conn)
      conn.hooks.onListsChanged(conn)
    })
  }
  client.setNotificationHandler('notifications/elicitation/complete', (notification) => {
    conn.hooks.onElicitComplete(conn, notification.params.elicitationId)
  })
  /* The signal ends the question when the server takes it back (or the request it belongs to is cancelled). */
  client.setRequestHandler('elicitation/create', (request, ctx) =>
    conn.limits.ask(() => conn.hooks.onElicit(conn, request.params || {}, ctx && ctx.mcpReq && ctx.mcpReq.signal)),
  )
  if (conn.hooks.onSample) {
    client.setRequestHandler('sampling/createMessage', (request, ctx) =>
      conn.limits.ask(() => conn.hooks.onSample(conn, request.params || {}, ctx && ctx.mcpReq && ctx.mcpReq.signal)),
    )
  }
  return client
}

/* How long to wait for each of the two answers that tell why a call with such headers got none. */
const REASON_WAIT = 2000

/*
 * Whether the browser stopped a call for its headers, which it does not say itself: the call may also have reached the server and broken off
 * there. So the server is asked something that does nothing (server/discover), once as it is and once with the headers.
 */
async function areBlocked(client, names, signal) {
  const ask = (headers) =>
    client.discover({ headers, signal, timeout: REASON_WAIT }).then(
      () => 'answered',
      (error) => (isNetError(error) ? 'unreached' : error.code === 'REQUEST_TIMEOUT' ? 'late' : 'answered'),
    )
  return (await ask({})) === 'answered' && (await ask(Object.fromEntries(names.map((name) => [name, 'x'])))) === 'unreached'
}

/*
 * A call with the headers its tool asks for (mirror-headers.js). The SDK sends them itself, but not from a browser, where the server has to
 * allow each (CORS). A call that was stopped for one is not sent again without: the server wants to see that the header and the message agree.
 * The SDK is told of no output schema: it would throw in place of handing over an answer that does not fit, and not even send the call for a
 * schema it cannot read. Whoever shows the answer checks it (output-check.js).
 */
async function callTool({ client, tools, era }, params, options) {
  const tool = tools.find(({ name }) => name === params.name) || { name: params.name, inputSchema: { type: 'object' } }
  const opts = { toolDefinition: { ...tool, outputSchema: undefined }, ...options }
  const headers = era === 'modern' && typeof window !== 'undefined' ? headersFor(tool.inputSchema, params.arguments) : {}
  const names = Object.keys(headers)
  if (!names.length) return client.callTool(params, opts)
  try {
    return await client.callTool(params, { ...opts, headers: { ...opts.headers, ...headers } })
  } catch (error) {
    if (!isNetError(error) || !(await areBlocked(client, names, opts.signal))) throw error
    const blocked = listed(names)
    throw Object.assign(new Error('The server must allow the header ' + blocked + ' from a browser (CORS)'), {
      code: 'HEADER_BLOCKED',
      headers: blocked,
      cause: error,
    })
  }
}

/* Lets go of what an earlier connect() waits for: its request is ended, and so is every time limit still counting, and the wait to open the stream again. */
function letGo(conn) {
  clearTimeout(conn.reopening)
  conn.limits.stop()
  if (conn.pending) conn.pending.close().catch(() => {})
  conn.pending = null
}

/* Why a list could not be read, in characters: a server can say as much as it likes. */
const LONGEST_REASON = 200

/* Whether the server wants a sign-in (401), or one for more (403 insufficient_scope). The words of another answer say nothing of that. */
function wantsSignIn(error) {
  if (scopeAsked(error) !== null || error.name === 'UnauthorizedError') return true
  return (serverErrorOf(error) || error.data || error).status === 401
}

export class Conn {
  constructor(server, hooks) {
    this.server = server
    this.hooks = Object.assign({}, NO_HOOKS, hooks)
    this.log = []
    this.client = null
    this.state = 'idle'
    this.error = ''
    /* Gives that sentence anew, as the strings of the page are by then. */
    this.explained = null
    this.failure = null
    this.needAuth = false
    this.asksScope = ''
    /* Whether the requests go out in the name of a sign-in, and what the server said when it refused one after connecting (noteRefusals). */
    this.signsIn = false
    this.refusal = ''
    /* As last listed. */
    this.tools = []
    this.listed = {}
    /* What the lists hold that is not as the specification has it (left-out.js), and why a list could not be read. */
    this.leftOut = new Map()
    this.unread = {}
    this.subs = new Set()
    /* Subscribed on this connection until the stream of it ended by itself. */
    this.endedSubs = new Set()
    this.isStreamGivenUp = false
    this.reopening = 0
    /* On a modern connection: the open subscriptions/listen streams, by resource address ('' for the list changes). */
    this.listens = new Map()
    this.stream = newStream()
    this.era = null
    this.sessionId = ''
    this.disconnected = false
    this.unseen = 0
    /* Which connect() is the current one: close() or a newer connect() moves it on, and a run that is no longer current lets go. */
    this.run = 0
    this.pending = null
    this.timeouts = timeoutsOf(server.timeouts)
    this.limits = timeLimits()
    this.trace = createTrace({ url: server.url, givenClientId: () => (this.server.oauthClient && this.server.oauthClient.id) || '' })
  }
  /** The fetch every request of this connection goes through: recorded, and with the server's header tokens where they belong. */
  get fetch() {
    return withHeaders(this.trace.fetch, this.server)
  }
  /** What the person marked Secret for this server is hidden in all that is shown and kept of the connection: again after a check changed. */
  markSecrets() {
    const { marked, plain, given } = secretMarksOf(this.server)
    this.trace.mark(marked, plain)
    /* One the site gave may never be sent, where a sign-in takes its place. */
    for (const value of given) this.trace.learn(value)
  }
  transport(oauth) {
    /*
     * The traced fetch sees every request: the MCP server's own, and the OAuth ones (metadata, registration, token). A token refresh
     * that waits for one under way is no request, and is not in the trace.
     */
    if (this.server.clientSecret) this.trace.learn(this.server.clientSecret)
    this.markSecrets()
    const fetchFn = noteRefusals(withHeaders(withSession(sharedRefresh(this.trace.fetch), this), this.server), this)
    const opts = {
      fetch: withScope(fetchFn, this.server.url, () => scopeToAsk(this)),
      reconnectionScheduler: reopenLater,
      /* The SDK would sign in again by itself for a scope a request lacks: that is the person's to decide. */
      onInsufficientScope: 'throw',
    }
    if (oauth && this.hooks.authProvider) opts.authProvider = this.hooks.authProvider(this.server)
    this.signsIn = !!opts.authProvider
    return new StreamableHTTPClientTransport(new URL(this.server.url), opts)
  }
  async listAll(fn, key) {
    const out = []
    let cursor
    /*
     * One call of the SDK reads every page, so the limit goes in with it and holds for each page by itself. A page waits for nobody
     * and tells no progress: the smaller of the two limits is the one that can pass.
     */
    const { request, total } = this.timeouts
    const limit = total && (!request || total < request) ? 'total' : 'request'
    const timeout = this.timeouts[limit]
    const saysWhich = (error) => {
      throw error && error.code === 'REQUEST_TIMEOUT' ? limitError(limit, timeout) : error
    }
    for (let i = 0; i < 20; i++) {
      /* 'refresh': a list is read again because it changed, so the SDK's cache would be stale. */
      const page = await fn(cursor ? { cursor } : undefined, { cacheMode: 'refresh', timeout: timeout || NO_LIMIT }).catch(saysWhich)
      out.push(...(page[key] || []))
      cursor = page.nextCursor
      if (!cursor) break
    }
    return out
  }
  /*
   * Why a list could not be read, with no secret in it that the server repeats. An HTTP error is told by its status, and by what came with
   * it when that is words, not the page of a proxy.
   */
  reasonOf(error) {
    const { status, text } = (!serverErrorOf(error) && error.data) || {}
    const words = /^\s*[<{[]/.test(text) ? '' : text
    const reason = status > 0 ? 'HTTP ' + status + (words ? ': ' + words : '') : String(this.hooks.explain(named(error)))
    return this.trace.scrub(reason).slice(0, LONGEST_REASON)
  }
  async lists(client = this.client) {
    const { run } = this
    const caps = client.getServerCapabilities() || {}
    const listed = { ...this.listed }
    const unread = {}
    const readAll = (method, key) => this.listAll((params, options) => client[method](params, options), key)
    /*
     * A list beside the tools that does not come, or not in a form that can be used, takes no other one away: the one read before stays,
     * or none. Only a server that wants a sign-in for it ends the connection, which waits for that then.
     */
    const readBeside = async (method, key) => {
      try {
        listed[key] = await readAll(method, key)
      } catch (error) {
        if (run !== this.run || wantsSignIn(error)) throw error
        unread[key] = this.reasonOf(error)
      }
    }
    const tools = caps.tools ? await readAll('listTools', 'tools') : []
    if (caps.prompts) await readBeside('listPrompts', 'prompts')
    if (caps.resources) {
      await readBeside('listResources', 'resources')
      try {
        listed.templates = await readAll('listResourceTemplates', 'resourceTemplates')
      } catch (_) {
        /* Many a server with resources has no templates and says so with an error: no list is missing, and the ones read before stay. */
      }
    }
    /* Closed or opened again meanwhile: a closed client gives empty lists, which are not the server's. */
    if (run !== this.run) throw new SdkError(SdkErrorCode.ConnectionClosed, 'Connection closed')
    Object.assign(this, { tools, listed, unread })
    const { prompts = [], resources = [], templates = [] } = listed
    return { tools, prompts, resources, templates, leftOut: leftOutOf(this), unread }
  }
  async connect(opts) {
    const run = ++this.run
    const started = now()
    letGo(this)
    let client = null
    let transport = null
    /* Thrown to the caller of a run that was overtaken: the newer run (or close) owns the state, so nothing here is changed. */
    const overtaken = () => {
      if (run !== this.run) throw Object.assign(new Error('Replaced by a newer connect or closed'), { name: 'AbortError', superseded: true })
    }
    this.state = 'connecting'
    this.error = ''
    this.explained = null
    this.failure = null
    this.needAuth = false
    this.disconnected = false
    this.timeouts = timeoutsOf(this.server.timeouts)
    this.asksScope = String((opts && opts.scope) || '')
    const oauth = !!(opts && opts.oauth)
    /* A new run of the trace. A sign-in started by the button (not the return from it) marks where its OAuth flow begins. */
    this.trace.begin({ signIn: oauth && !(opts && opts.callback), resume: !!(opts && opts.callback) })
    try {
      if (this.client) await this.client.close().catch(() => {})
      this.client = null
      overtaken()
      this.subs.clear()
      this.endedSubs.clear()
      this.isStreamGivenUp = false
      this.listens.clear()
      this.leftOut.clear()
      this.listed = {}
      this.unread = {}
      this.stream = newStream()
      this.sessionId = ''
      this.era = null
      /* 'auto': ask server/discover (2026-07-28), and use the 2025 initialize handshake when the server does not answer it. */
      const mode = this.hooks.negotiation || 'auto'
      const open = async (signal, way, callback) => {
        client = newClient(this, way)
        transport = this.transport(oauth || this.hooks.hasTokens(this.server))
        tap(transport, this)
        if (callback) await transport.finishAuth(callback)
        /* Closed, overtaken or past its time limit while it waited: nothing more is sent. */
        overtaken()
        if (signal.aborted) throw signal.reason
        this.pending = transport
        await client.connect(transport, { timeout: NO_LIMIT })
      }
      await this.limits.run({ connect: this.timeouts.connect }, async (signal) => {
        try {
          await open(signal, mode, opts && opts.callback)
        } catch (error) {
          /* An initialize refused for its scope (403) has the same code as the probe: that is the 2025 way already, not to be tried again. */
          const lastSent = this.log.find((entry) => entry.dir === 'out')
          if (mode !== 'auto' || !probeRefused(error) || !lastSent || lastSent.method !== 'server/discover') throw error
          await open(signal, 'legacy')
        }
        const isAskedFor = oauth && !opts.callback && (this.refusal || opts.anew)
        if (isAskedFor && this.hooks.authProvider && !signal.aborted) await signInFrom(this, this.hooks.authProvider(this.server))
      })
      overtaken()
      this.client = client
      const caps = client.getServerCapabilities() || {}
      this.era = client.getProtocolEra() || 'legacy'
      if (this.era === 'legacy') this.sessionId = transport.sessionId || ''
      const { supportedVersions } = client.getDiscoverResult() || {}
      const info = {
        serverInfo: client.getServerVersion() || {},
        instructions: client.getInstructions() || '',
        capabilities: caps,
        protocolVersion: client.getNegotiatedProtocolVersion() || transport.protocolVersion,
        era: this.era,
        ...(Array.isArray(supportedVersions) ? { supportedVersions } : {}),
        clientCapabilities: capabilitiesOf(this),
        connectedAt: Date.now(),
        connectMs: Math.round(now() - started),
      }
      const lists = await this.lists(client)
      overtaken()
      /* A modern server sends list changes only on a stream the client opens for them. Without it the lists just do not refresh. */
      if (this.era === 'modern') {
        const want = {}
        for (const kind of ['tools', 'prompts', 'resources']) if (caps[kind] && caps[kind].listChanged) want[kind + 'ListChanged'] = true
        if (Object.keys(want).length) listenForChanges(this, client, want)
      }
      this.state = 'connected'
      this.pending = null
      return Object.assign({ info }, lists)
    } catch (caught) {
      const error = named(caught)
      if (this.pending === transport) this.pending = null
      /*
       * This run's client is not in use (overtaken, or past the time limit and still waiting), so what it opened is closed. By its
       * transport: until server/discover is answered the client does not have it yet, and closing the client would close nothing.
       */
      if (transport && client !== this.client) transport.close().catch(() => {})
      if (run !== this.run) {
        /* Overtaken: the newer run's state is left alone. */
        throw error && error.superseded
          ? error
          : Object.assign(new Error('Replaced by a newer connect or closed'), { name: 'AbortError', superseded: true, cause: error })
      }
      this.state = 'failed'
      /* Refused for its scope while connecting: a sign-in for that scope is what it waits for. */
      this.needAuth = (isAuthError(error) || scopeAsked(error) !== null) && !isNetError(error)
      this.failure = error
      this.explained = () => this.hooks.explain(error, oauth)
      this.error = this.explained()
      if (error && error.code === CLIENT_MOVED) this.trace.clientHeld(error.was, error.now)
      if (error && error.kind === 'metadata') this.trace.issuerDiffers(error.expected, error.received)
      throw error
    }
  }
  /*
   * opts: signal, onprogress, resetTimeoutOnProgress, and timeout or maxTotalTimeout in place of the server's own limits.
   * onSent(seq): told of each JSON-RPC request this sends, by the seq of its event in the trace.
   */
  async send(method, params, { timeout, maxTotalTimeout, resetTimeoutOnProgress, onprogress, signal, onSent, ...opts } = {}) {
    const { request, total } = this.timeouts
    const progress = (heard) => ({
      onprogress: (update) => {
        if (resetTimeoutOnProgress) heard()
        onprogress(update)
      },
    })
    const marked = onSent ? { onresumptiontoken: markOf(onSent) } : {}
    try {
      return await this.limits.run(
        { request: timeout ?? request, total: maxTotalTimeout ?? total },
        (stop, heard) => this.dispatch(method, params, { ...opts, ...marked, signal: stop, timeout: NO_LIMIT, ...(onprogress ? progress(heard) : {}) }),
        signal,
      )
    } catch (error) {
      throw named(error)
    }
  }
  /* One request by its method, as the revision in use has it. */
  async dispatch(method, params, opts) {
    const client = this.client
    /* A tool's screen may still ask after the person ended the connection. It does not make a new one: that is theirs to do. */
    if (!client) throw new SdkError(SdkErrorCode.NotConnected, 'Not connected')
    const t0 = now()
    let result
    if (method === 'tools/call') result = await callTool(this, params, opts)
    else if (method === 'prompts/get') result = await client.getPrompt(params, opts)
    /* A resource is read again to see it now, so the server is asked each time: the SDK keeps an answer for as long as its ttlMs says. */
    else if (method === 'resources/read') result = await client.readResource(params, { ...opts, cacheMode: 'bypass' })
    else if (method === 'resources/subscribe') {
      /* Modern: a subscriptions/listen stream for this one resource, kept to close on unsubscribe. */
      if (this.era === 'modern') {
        const sub = await client.listen({ resourceSubscriptions: [params.uri] }, opts)
        /* The server says which part of it it took. */
        const { resourceSubscriptions: taken } = sub.honoredFilter || {}
        if (!Array.isArray(taken) || !taken.length) {
          sub.close().catch(() => {})
          throw Object.assign(new Error('The server left this resource out of the subscription'), { code: 'NOT_SUBSCRIBED' })
        }
        this.listens.set(params.uri, sub)
        sub.closed.then(() => {
          if (this.listens.get(params.uri) !== sub) return
          this.listens.delete(params.uri)
          subscriptionsEnded(this, [params.uri])
        })
        result = {}
      } else {
        /* With no event to go on from, this opens the stream as at first. */
        if (this.isStreamGivenUp) await client.transport.resumeStream('')
        result = await client.subscribeResource(params, opts)
      }
      this.subs.add(params.uri)
      this.endedSubs.delete(params.uri)
    } else if (method === 'resources/unsubscribe') {
      if (this.era === 'modern') {
        const sub = this.listens.get(params.uri)
        this.listens.delete(params.uri)
        if (sub) await sub.close()
        result = {}
      } else result = await client.unsubscribeResource(params, opts)
      this.subs.delete(params.uri)
    } else if (method === 'logging/setLevel') result = await client.setLoggingLevel(params.level, opts)
    else if (method === 'completion/complete') result = await client.complete(params, opts)
    /* Modern has no ping: server/discover is its request that only asks whether the server answers. */
    else if (method === 'ping') result = this.era === 'modern' ? await client.discover(opts) : await client.ping(opts)
    else throw new Error('Unknown method: ' + method)
    this.lastMs = Math.round(now() - t0)
    return result
  }
  close() {
    /* A connect() still under way stops at its next step and closes what it opened. */
    this.run++
    letGo(this)
    for (const sub of this.listens.values()) sub.close().catch(() => {})
    this.listens.clear()
    this.subs.clear()
    this.endedSubs.clear()
    if (this.client) this.client.close().catch(() => {})
    this.client = null
    this.state = 'idle'
  }
  disconnect() {
    const transport = (this.client && this.client.transport) || this.pending
    if (transport) transport.terminateSession().catch(() => {})
    this.close()
    this.disconnected = true
  }
}
