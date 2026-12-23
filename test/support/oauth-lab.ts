/*
 * An authorization server as strict as a real one, for the sign-in tests: a client may only come back to an address it registered,
 * a code is good once, for its client, its address and its PKCE verifier, and a secret is asked for when the client has one. The one
 * in mcp-server.ts answers any of that. It goes in as that server's route:
 *
 *   const lab = oauthLab()
 *   const server = await startMcpServer({ route: lab.route })       or useBrowser({ mcpRoute: lab.route })
 *
 *   /lab-mcp                  an MCP server that names /lab-as as its authorization server (lab.names changes it), and takes its tokens
 *   /lab-as, /other-as, ...   authorization servers, one for each such path, with metadata, register, authorize, token and revoke
 *
 * What they offer is on lab (documents, registration, revocation, scopes and the rest), and what they were asked is in
 * lab.asked, oldest first (a request to /lab-mcp with its JSON-RPC message as the body). lab.expire() makes every access token stale.
 * lab.follow(address) is the person pressing Allow: the query the page gets back. lab.hold('/token') keeps the next answer of that
 * path back until it is let go: what was asked is done, and the page does not know yet.
 */
import type http from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import type { Route } from './mcp-server.ts'

export interface LabRequest {
  method: string
  path: string
  query: Record<string, string>
  headers: http.IncomingHttpHeaders
  /** The fields of a form or of a JSON body. */
  body: Record<string, unknown>
}
interface LabClient {
  redirectUris: string[]
  secret: string
}
interface Held {
  end: string
  answered: () => void
  gate: Promise<void>
}
const HOLD_MS = 20000

const textOf = async (req: http.IncomingMessage) => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString()
}

export function oauthLab() {
  const clients = new Map<string, LabClient>()
  const codes = new Map<string, { client: string; redirectUri: string; challenge: string; scope: string }>()
  const accessTokens = new Set<string>()
  /* The scope each access token was given for. */
  const tokenScopes = new Map<string, string>()
  const refreshTokens = new Map<string, { client: string; scope: string }>()
  const holds: Held[] = []
  const lab = {
    /**
     * /lab-mcp lets the handshake through with no token, and refuses the requests after it: two of them at once. Once they bring a
     * token it answers them itself, with an empty list of tools.
     */
    opensFirst: false,
    /** The one JSON-RPC method /lab-mcp wants a token for, when it lets anybody do the rest. */
    asksOnlyFor: '',
    /** The authorization server /lab-mcp names. */
    names: 'lab-as',
    /** The client metadata documents it knows, as { address: redirect addresses }; null when it takes none. */
    documents: null as Record<string, string[]> | null,
    registration: true,
    /** Whether anybody can read any metadata: the MCP server's own and the authorization servers'. */
    metadata: true,
    /** Whether a client it registers gets a secret, asked for or not, to be sent in the form. */
    givesSecret: false,
    /** What else its metadata says, over what it says by itself. */
    saysMore: {} as Record<string, unknown>,
    /** How a registration answer writes the address it was given. */
    writesRedirect: (address: string) => address,
    /**
     * Its answer to a revocation: 'on', 'hidden' (done, with nothing the page may read), 'fails' (500), 'half' (refresh tokens only),
     * 'moves' (sent on to /other-as, 307), or 'none' (no such address).
     */
    revocation: 'on' as 'on' | 'hidden' | 'fails' | 'half' | 'moves' | 'none',
    /** How a client with a secret may say it. */
    authMethods: ['none', 'client_secret_basic', 'client_secret_post'],
    scopes: [] as string[],
    /** Whether a token answer says its scope. */
    saysScope: true,
    /** How long a token answer says its access token lasts, in seconds. 0: it does not say. */
    expiresIn: 0,
    /**
     * The scope /lab-mcp wants for a request, by its JSON-RPC method: a token given for less is answered 403 insufficient_scope, with
     * scopeSaid as its error_description.
     */
    scopeFor: {} as Record<string, string>,
    scopeSaid: '',
    /** That 403 says why in a header the page may not read. */
    hidesChallenge: false,
    /** The JSON-RPC method that is the last the sign-in is good for: it is answered, and from then on no token of any kind is. */
    endsWith: '',
    /** /lab-mcp takes no token at all, one that was just given neither. */
    refusesTokens: false,
    /** The token address answers with this, in words and with 500, in place of tokens. */
    failsWith: '',
    /** What the metadata says its issuer is, when that is not true. */
    saysIssuer: '',
    /** What it says it is (iss) in the address it sends the person back to, if anything. */
    answersAs: '',
    /** What it sends the person back with in place of a code: { error, error_description }. */
    refusesWith: null as Record<string, string> | null,
    /** The authorization page is a page with a link to press (#allow), where it otherwise sends back at once. */
    asksFirst: false,
    /** The authorization page is never shown: its answer is empty (204), and the page that leaves for it stays as it stood. */
    staysAway: false,
    asked: [] as LabRequest[],
    clients,
    accessTokens,
    refreshTokens,
    /** A client registered by hand, as an authorization server's own page does it. */
    addClient: (id: string, redirectUris: string[], secret = '') => void clients.set(id, { redirectUris, secret }),
    /** The requests to one path, by its end: askedFor('/token'). */
    askedFor: (end: string) => lab.asked.filter((request) => request.path.endsWith(end)),
    expire: () => accessTokens.clear(),
    /** The next answer to a path that ends so waits: reached once it is ready, sent at letGo(). */
    hold(end: string) {
      let letGo = () => {}
      const gate = new Promise<void>((done) => (letGo = done))
      const reached = new Promise<void>((done, fail) => {
        const timer = setTimeout(() => fail(new Error('Never asked for ' + end)), HOLD_MS)
        holds.push({
          end,
          gate,
          answered: () => {
            clearTimeout(timer)
            done()
          },
        })
      })
      return { reached, letGo }
    },
    async follow(address: string) {
      const answer = await fetch(address, { redirect: 'manual' })
      const back = answer.headers.get('location')
      if (!back) throw new Error('The authorization page said: ' + (await answer.text()))
      return { address: back, query: new URL(back).searchParams }
    },
    reset() {
      Object.assign(lab, {
        authMethods: ['none', 'client_secret_basic', 'client_secret_post'],
        names: 'lab-as',
        documents: null,
        registration: true,
        revocation: 'on',
        scopes: [],
        saysScope: true,
        expiresIn: 0,
        opensFirst: false,
        asksOnlyFor: '',
        metadata: true,
        givesSecret: false,
        saysMore: {},
      })
      Object.assign(lab, {
        scopeFor: {},
        scopeSaid: '',
        hidesChallenge: false,
        endsWith: '',
        refusesTokens: false,
        failsWith: '',
        saysIssuer: '',
        answersAs: '',
        refusesWith: null,
        asksFirst: false,
        staysAway: false,
        writesRedirect: (address: string) => address,
      })
      lab.asked.length = 0
      for (const held of holds.splice(0)) held.answered()
      for (const kept of [clients, codes, accessTokens, tokenScopes, refreshTokens]) kept.clear()
    },
    route: route as Route,
  }

  /* The handshake of the 2025 way, answered by hand: the server behind this one is asked nothing without a token. */
  const BY_HAND = 'opened-by-hand'
  function handshake(message: { id?: number; method?: string }) {
    if (message.method === 'initialize')
      return { result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'opens first', version: '1' } } }
    return message.method === 'server/discover' ? { error: { code: -32601, message: 'Method not found' } } : null
  }

  async function route(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    const { pathname } = url
    const origin = 'http://' + req.headers.host
    const at = holds.findIndex((held) => pathname.endsWith(held.end))
    if (at >= 0) {
      const [held] = holds.splice(at, 1)
      const end = res.end.bind(res) as (...args: unknown[]) => http.ServerResponse
      res.end = ((...args: unknown[]) => {
        held.answered()
        void held.gate.then(() => end(...args))
        return res
      }) as typeof res.end
    }
    const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers })
      res.end(JSON.stringify(body))
      return true
    }
    if (pathname === '/lab-mcp') {
      /* Read here to see what is asked: the server behind this one, which reads the request after it, gets the same bytes again. */
      const sent = req.method === 'POST' ? await textOf(req) : ''
      Object.assign(req, {
        [Symbol.asyncIterator]: async function* () {
          yield Buffer.from(sent)
        },
      })
      const message = sent.startsWith('{') ? JSON.parse(sent) : {}
      lab.asked.push({ method: req.method!, path: pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body: message })
      const token = String(req.headers.authorization || '').replace(/^Bearer /, '')
      const hasToken = accessTokens.has(token) && !lab.refusesTokens
      /* A session opened here by hand is unknown to the server behind this one, so what follows in it is answered here too. */
      const byHand = req.headers['mcp-session-id'] === BY_HAND
      const wanted = hasToken ? lab.scopeFor[message.method] : ''
      if (wanted && !(tokenScopes.get(token) || '').split(' ').includes(wanted)) {
        const said = lab.scopeSaid ? `, error_description="${lab.scopeSaid}"` : ''
        const metadata = `resource_metadata="${origin}/.well-known/oauth-protected-resource/lab-mcp"`
        return answer(
          403,
          { error: 'insufficient_scope' },
          {
            'www-authenticate': `Bearer error="insufficient_scope", scope="${wanted}", ${metadata}${said}`,
            ...(lab.hidesChallenge ? { 'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version' } : {}),
          },
        )
      }
      if (hasToken && lab.endsWith && message.method === lab.endsWith) {
        accessTokens.clear()
        refreshTokens.clear()
      }
      if (hasToken && !byHand) return false
      if (lab.asksOnlyFor && message.method !== lab.asksOnlyFor) return false
      if ((lab.opensFirst || byHand) && req.method === 'POST') {
        const opening = handshake(message)
        if (opening) return answer(200, { jsonrpc: '2.0', id: message.id, ...opening }, opening.result ? { 'mcp-session-id': BY_HAND } : {})
        if (message.id === undefined) return answer(202, null)
        if (hasToken) return answer(200, { jsonrpc: '2.0', id: message.id, result: message.method === 'tools/list' ? { tools: [] } : {} })
      }
      /* With a token: no stream to listen on, and no session to give back. */
      if (hasToken) return answer(405, { error: 'method_not_allowed' })
      return answer(
        401,
        { error: 'invalid_token' },
        { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/lab-mcp"` },
      )
    }
    const metadataOf = /^\/\.well-known\/(oauth-protected-resource|oauth-authorization-server)\/([\w-]+)$/.exec(pathname)
    const endpointOf = /^\/([\w-]+-as)\/(register|authorize|token|revoke)$/.exec(pathname)
    /* Wherever it is looked for: the test server tells of a server of its own at some of those addresses. */
    const isUnread = !lab.metadata && pathname.includes('/.well-known/')
    if (!isUnread && !(metadataOf && (metadataOf[2] === 'lab-mcp' || metadataOf[2].endsWith('-as'))) && !endpointOf) return false

    const text = await textOf(req)
    const body: Record<string, unknown> = text.startsWith('{') ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text))
    lab.asked.push({ method: req.method!, path: pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body })

    if (isUnread) return answer(404, { error: 'not_found' })
    if (metadataOf) {
      const [, kind, name] = metadataOf
      if (kind === 'oauth-protected-resource')
        return answer(200, {
          resource: origin + '/lab-mcp',
          authorization_servers: [origin + '/' + lab.names],
          ...(lab.scopes.length ? { scopes_supported: lab.scopes } : {}),
        })
      const base = origin + '/' + name
      return answer(200, {
        issuer: lab.saysIssuer || base,
        authorization_endpoint: base + '/authorize',
        token_endpoint: base + '/token',
        ...(lab.registration ? { registration_endpoint: base + '/register' } : {}),
        ...(lab.revocation === 'none' ? {} : { revocation_endpoint: base + '/revoke' }),
        ...(lab.documents ? { client_id_metadata_document_supported: true } : {}),
        ...(lab.scopes.length ? { scopes_supported: lab.scopes } : {}),
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: lab.authMethods,
        ...lab.saysMore,
      })
    }

    const [, , endpoint] = endpointOf!
    if (endpoint === 'register') {
      if (!lab.registration) return answer(404, { error: 'not_found' })
      /* The page asks an address that gave no answer once more, with a GET, to tell why. One it left in the middle can do so too. */
      if (req.method !== 'POST') return answer(405, { error: 'method_not_allowed' })
      const id = 'client-' + (clients.size + 1)
      const secret = lab.givesSecret ? 'secret-of-' + id : ''
      lab.addClient(id, body.redirect_uris as string[], secret)
      const redirectUris = (body.redirect_uris as string[]).map(lab.writesRedirect)
      const withSecret = secret ? { client_secret: secret, token_endpoint_auth_method: 'client_secret_post' } : {}
      return answer(201, { ...body, redirect_uris: redirectUris, client_id: id, ...withSecret })
    }
    if (endpoint === 'authorize') {
      const asked = url.searchParams
      const id = asked.get('client_id') || ''
      const known = clients.get(id)?.redirectUris || (lab.documents && lab.documents[id])
      if (!known) return answer(400, { error: 'unknown client ' + id })
      const redirectUri = asked.get('redirect_uri') || ''
      if (!known.includes(redirectUri)) return answer(400, { error: 'redirect_uri not registered: ' + redirectUri })
      if (lab.staysAway) {
        res.writeHead(204)
        res.end()
        return true
      }
      const code = randomUUID()
      codes.set(code, { client: id, redirectUri, challenge: asked.get('code_challenge') || '', scope: asked.get('scope') || '' })
      const back = new URL(redirectUri)
      for (const [name, value] of Object.entries(lab.refusesWith || { code })) back.searchParams.set(name, value)
      back.searchParams.set('state', asked.get('state') || '')
      if (lab.answersAs) back.searchParams.set('iss', lab.answersAs)
      if (lab.asksFirst) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(`<!doctype html><title>Allow?</title><a id="allow" href="${back.href.replace(/&/g, '&amp;')}">Allow</a>`)
        return true
      }
      res.writeHead(302, { location: back.href })
      res.end()
      return true
    }

    /* token and revoke: who asks, by a Basic header or by the body. */
    const basic = /^Basic (.+)$/.exec(String(req.headers.authorization || ''))
    const [basicId, basicSecret] = basic ? Buffer.from(basic[1], 'base64').toString().split(':').map(decodeURIComponent) : []
    const id = basicId || String(body.client_id || '')
    const secret = clients.get(id)?.secret || ''
    if (secret && (basicSecret || body.client_secret) !== secret) return answer(401, { error: 'invalid_client' })
    if (!clients.has(id) && !(lab.documents && lab.documents[id])) return answer(401, { error: 'invalid_client' })

    if (endpoint === 'revoke') {
      if (lab.revocation === 'fails') return answer(500, { error: 'server_error' })
      if (lab.revocation === 'half' && body.token_type_hint === 'access_token') return answer(400, { error: 'unsupported_token_type' })
      if (lab.revocation === 'moves' && !pathname.startsWith('/other-as/')) return answer(307, {}, { location: origin + '/other-as/revoke' })
      const token = String(body.token)
      const refresh = refreshTokens.get(token)
      if (refresh) accessTokens.clear()
      refreshTokens.delete(token)
      accessTokens.delete(token)
      if (lab.revocation === 'hidden') res.removeHeader('access-control-allow-origin')
      res.writeHead(200)
      res.end()
      return true
    }

    const granted = (scope: string) => {
      const access = 'access-' + randomUUID()
      const refresh = 'refresh-' + randomUUID()
      accessTokens.add(access)
      tokenScopes.set(access, scope)
      refreshTokens.set(refresh, { client: id, scope })
      const lasts = lab.expiresIn ? { expires_in: lab.expiresIn } : {}
      return answer(200, { access_token: access, refresh_token: refresh, token_type: 'Bearer', ...lasts, ...(lab.saysScope && scope ? { scope } : {}) })
    }
    if (lab.failsWith) {
      res.writeHead(500, { 'content-type': 'text/plain' }).end(lab.failsWith)
      return true
    }
    if (body.grant_type === 'refresh_token') {
      const kept = refreshTokens.get(String(body.refresh_token))
      if (!kept || kept.client !== id) return answer(400, { error: 'invalid_grant' })
      refreshTokens.delete(String(body.refresh_token))
      return granted(kept.scope)
    }
    const code = codes.get(String(body.code))
    codes.delete(String(body.code))
    const challenge = createHash('sha256')
      .update(String(body.code_verifier || ''))
      .digest('base64url')
    if (!code || code.client !== id || code.redirectUri !== body.redirect_uri || code.challenge !== challenge) return answer(400, { error: 'invalid_grant' })
    return granted(code.scope)
  }
  return lab
}
