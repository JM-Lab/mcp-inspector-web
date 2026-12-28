/*
 * One connection to one server, through the official SDK (@modelcontextprotocol/client).
 * It knows nothing of the UI: events go out through hooks, so the browser bundle and `node --test` run the same code.
 *   hooks.onLog(conn)            a message was sent or received
 *   hooks.onListsChanged(conn)   the server said a list changed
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
 * What differs between them is hidden behind send(): ping, and subscribing to a resource, work on both.
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { CLIENT_MOVED, isAuthError, isNetError } from './lib.js'
import { probeRefused } from './negotiate.js'
import { createTrace } from './trace.js'

/* MCP Apps (tools' screens): the extension a client declares, and the kind of page it opens. app-screen.js uses the same names. */
export const APP_EXTENSION = 'io.modelcontextprotocol/ui'
export const APP_MIME = 'text/html;profile=mcp-app'

/* conn.log keeps the latest messages, as the trace does: a server that sends without end does not fill the page's memory. */
const LOG_LIMIT = 500
const keep = (conn) => {
  if (conn.log.length > LOG_LIMIT) conn.log.length = LOG_LIMIT
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/** Wraps the transport's send and onmessage so every message lands in the trace. */
export function tap(transport, conn) {
  const send = transport.send.bind(transport)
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
    conn.trace.sent(msg)
    conn.hooks.onLog(conn)
    return send(msg, opts)
  }
  let handler = null
  const wrapped = (msg, extra) => {
    conn.trace.received(msg)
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
    if (handler) handler(msg, extra)
  }
  Object.defineProperty(transport, 'onmessage', {
    configurable: true,
    get: () => (handler ? wrapped : undefined),
    set: (fn) => {
      handler = fn
    },
  })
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
 * A scope given with an OAuth client made beforehand is the one asked for. The SDK asks for the scope in the server's 401
 * (WWW-Authenticate), else the scopes the server lists, so the 401 the SDK reads names the given scope in their place.
 * Debug still shows the 401 as the server sent it.
 */
export function withScope(fetchFn, serverUrl, scopeOf) {
  const target = endpoint(serverUrl)
  return async (input, init) => {
    const response = await fetchFn(input, init)
    const scope = scopeOf()
    const url = typeof input === 'string' ? input : input && input.url ? input.url : String(input)
    if (!scope || response.status !== 401 || endpoint(url) !== target) return response
    const challenge = response.headers.get('www-authenticate') || 'Bearer'
    const quoted = '"' + scope.replace(/["\\]/g, '') + '"'
    const challengeWithScope = /scope="[^"]*"/i.test(challenge)
      ? challenge.replace(/scope="[^"]*"/i, 'scope=' + quoted)
      : challenge + (/^\s*bearer\s*$/i.test(challenge) ? ' ' : ', ') + 'scope=' + quoted
    const headers = new Headers(response.headers)
    headers.set('www-authenticate', challengeWithScope)
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }
}

/** Sent in initialize. `npm version` keeps the version in step with package.json (scripts/version.js). */
export const CLIENT_INFO = { name: 'mcp-inspector-web', version: '0.1.4' }

const NO_HOOKS = {
  clientInfo: CLIENT_INFO,
  onLog() {},
  onListsChanged() {},
  onElicit: async () => ({ action: 'decline' }),
  onElicitComplete() {},
  authProvider: null,
  hasTokens: () => false,
  explain: (error) => String((error && error.message) || error),
}

/* The SDK's client with what this page can do, and what the server may ask of it. mode: 'auto' or 'legacy'. */
function newClient(conn, mode) {
  const client = new Client(Object.assign({}, CLIENT_INFO, conn.hooks.clientInfo), {
    capabilities: Object.assign(
      { elicitation: { form: {}, url: {} } },
      conn.hooks.onSample ? { sampling: {} } : {},
      /* Tools' screens (MCP Apps) are declared only where the page can open them (options.appFrame). */
      conn.hooks.apps ? { extensions: { [APP_EXTENSION]: { mimeTypes: [APP_MIME] } } } : {},
    ),
    versionNegotiation: { mode },
  })
  client.fallbackNotificationHandler = async () => {}
  for (const kind of ['tools', 'prompts', 'resources']) {
    client.setNotificationHandler('notifications/' + kind + '/list_changed', () => {
      conn.hooks.onListsChanged(conn)
    })
  }
  client.setNotificationHandler('notifications/elicitation/complete', (notification) => {
    conn.hooks.onElicitComplete(conn, notification.params.elicitationId)
  })
  /* The signal ends the question when the server takes it back (or the request it belongs to is cancelled). */
  client.setRequestHandler('elicitation/create', (request, ctx) => conn.hooks.onElicit(conn, request.params || {}, ctx && ctx.mcpReq && ctx.mcpReq.signal))
  if (conn.hooks.onSample) {
    client.setRequestHandler('sampling/createMessage', (request, ctx) =>
      conn.hooks.onSample(conn, request.params || {}, ctx && ctx.mcpReq && ctx.mcpReq.signal),
    )
  }
  return client
}

export class Conn {
  constructor(server, hooks) {
    this.server = server
    this.hooks = Object.assign({}, NO_HOOKS, hooks)
    this.log = []
    this.client = null
    this.state = 'idle'
    this.error = ''
    this.needAuth = false
    this.subs = new Set()
    /* On a modern connection: the open subscriptions/listen streams, by resource address ('' for the list changes). */
    this.listens = new Map()
    this.era = null
    this.unseen = 0
    /* Which connect() is the current one: close() or a newer connect() moves it on, and a run that is no longer current lets go. */
    this.run = 0
    this.pending = null
    this.trace = createTrace({ url: server.url, givenClientId: () => (this.server.oauthClient && this.server.oauthClient.id) || '' })
  }
  /** The fetch every request of this connection goes through: recorded, and with the server's header tokens where they belong. */
  get fetch() {
    return withHeaders(this.trace.fetch, this.server)
  }
  transport(oauth) {
    /* The traced fetch sees every request: the MCP server's own, and the OAuth ones (metadata, registration, token). */
    if (this.server.clientSecret) this.trace.learn(this.server.clientSecret)
    const scopeOf = () => (this.server.oauthClient && this.server.oauthClient.scope) || ''
    const opts = {
      fetch: withScope(withHeaders(this.trace.fetch, this.server), this.server.url, scopeOf),
    }
    if (oauth && this.hooks.authProvider) opts.authProvider = this.hooks.authProvider(this.server)
    return new StreamableHTTPClientTransport(new URL(this.server.url), opts)
  }
  async listAll(fn, key) {
    const out = []
    let cursor
    for (let i = 0; i < 20; i++) {
      /* 'refresh': a list is read again because it changed, so the SDK's cache would be stale. */
      const page = await fn(cursor ? { cursor } : undefined, { cacheMode: 'refresh' })
      out.push(...(page[key] || []))
      cursor = page.nextCursor
      if (!cursor) break
    }
    return out
  }
  async lists(client = this.client) {
    const caps = client.getServerCapabilities() || {}
    const tools = caps.tools ? await this.listAll((params, options) => client.listTools(params, options), 'tools') : []
    const prompts = caps.prompts ? await this.listAll((params, options) => client.listPrompts(params, options), 'prompts') : []
    const resources = caps.resources ? await this.listAll((params, options) => client.listResources(params, options), 'resources') : []
    let templates = []
    if (caps.resources) {
      try {
        templates = await this.listAll((params, options) => client.listResourceTemplates(params, options), 'resourceTemplates')
      } catch (_) {
        templates = []
      }
    }
    return { tools, prompts, resources, templates }
  }
  async connect(opts) {
    const run = ++this.run
    let client = null
    /* Thrown to the caller of a run that was overtaken: the newer run (or close) owns the state, so nothing here is changed. */
    const overtaken = () => {
      if (run !== this.run) throw Object.assign(new Error('Replaced by a newer connect or closed'), { name: 'AbortError', superseded: true })
    }
    this.state = 'connecting'
    this.error = ''
    this.needAuth = false
    const oauth = !!(opts && opts.oauth)
    /* A new run of the trace. A sign-in started by the button (not the return from it) marks where its OAuth flow begins. */
    this.trace.begin({ signIn: oauth && !(opts && opts.callback), resume: !!(opts && opts.callback) })
    try {
      if (this.client) await this.client.close().catch(() => {})
      this.client = null
      overtaken()
      this.subs.clear()
      this.listens.clear()
      this.era = null
      /* 'auto': ask server/discover (2026-07-28), and use the 2025 initialize handshake when the server does not answer it. */
      const mode = this.hooks.negotiation || 'auto'
      const open = async (way, callback) => {
        client = newClient(this, way)
        const transport = this.transport(oauth || this.hooks.hasTokens(this.server))
        tap(transport, this)
        if (callback) await transport.finishAuth(callback)
        this.pending = client
        await client.connect(transport)
        return transport
      }
      let transport
      try {
        transport = await open(mode, opts && opts.callback)
      } catch (error) {
        const lastSent = this.log.find((entry) => entry.dir === 'out')
        if (mode !== 'auto' || !probeRefused(error) || !lastSent || lastSent.method !== 'server/discover') throw error
        overtaken()
        transport = await open('legacy')
      }
      overtaken()
      this.client = client
      const caps = client.getServerCapabilities() || {}
      this.era = client.getProtocolEra() || 'legacy'
      const info = {
        serverInfo: client.getServerVersion() || {},
        instructions: client.getInstructions() || '',
        capabilities: caps,
        protocolVersion: client.getNegotiatedProtocolVersion() || transport.protocolVersion,
        era: this.era,
      }
      const lists = await this.lists(client)
      overtaken()
      /* A modern server sends list changes only on a stream the client opens for them. Without it the lists just do not refresh. */
      if (this.era === 'modern') {
        const want = {}
        for (const kind of ['tools', 'prompts', 'resources']) if (caps[kind] && caps[kind].listChanged) want[kind + 'ListChanged'] = true
        if (Object.keys(want).length)
          client.listen(want).then(
            (sub) => {
              if (this.client === client) this.listens.set('', sub)
              else sub.close().catch(() => {})
            },
            () => {},
          )
      }
      this.state = 'connected'
      this.pending = null
      return Object.assign({ info }, lists)
    } catch (error) {
      if (this.pending === client) this.pending = null
      if (run !== this.run) {
        /* Overtaken: this run's client is not the one in use, so it is closed, and the newer run's state is left alone. */
        if (client && client !== this.client) client.close().catch(() => {})
        throw error && error.superseded
          ? error
          : Object.assign(new Error('Replaced by a newer connect or closed'), { name: 'AbortError', superseded: true, cause: error })
      }
      this.state = 'failed'
      this.needAuth = isAuthError(error) && !isNetError(error)
      this.error = this.hooks.explain(error, oauth)
      if (error && error.code === CLIENT_MOVED) this.trace.clientHeld(error.was, error.now)
      if (error && error.kind === 'metadata') this.trace.issuerDiffers(error.expected, error.received)
      throw error
    }
  }
  async send(method, params, opts) {
    const client = this.client
    const t0 = now()
    let result
    if (method === 'tools/call') result = await client.callTool(params, opts)
    else if (method === 'prompts/get') result = await client.getPrompt(params, opts)
    /* A resource is read again to see it now, so the server is asked each time: the SDK keeps an answer for as long as its ttlMs says. */
    else if (method === 'resources/read') result = await client.readResource(params, { ...opts, cacheMode: 'bypass' })
    else if (method === 'resources/subscribe') {
      /* Modern: a subscriptions/listen stream for this one resource, kept to close on unsubscribe. */
      if (this.era === 'modern') {
        this.listens.set(params.uri, await client.listen({ resourceSubscriptions: [params.uri] }, opts))
        result = {}
      } else result = await client.subscribeResource(params, opts)
      this.subs.add(params.uri)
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
    if (this.pending) {
      this.pending.close().catch(() => {})
      this.pending = null
    }
    for (const sub of this.listens.values()) sub.close().catch(() => {})
    this.listens.clear()
    if (this.client) this.client.close().catch(() => {})
    this.client = null
    this.state = 'idle'
  }
}
