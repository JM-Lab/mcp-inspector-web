/*
 * OAuth sign-in. The redirect target is this page itself, so there is no separate callback page.
 * Tokens live in sessionStorage and go when the tab closes, and so does the secret an authorization server gives a client it registers. The
 * client itself lives in localStorage. So do, while the
 * person is at the authorization page, the values that only matter during that round trip (which server, the state, the PKCE verifier, the
 * discovered authorization server, the client): when sign-in ends in a new tab or window (a mail link, an SSO popup) the returning tab
 * must still find them. They are written as the page leaves and taken out on return.
 * A client is registered with the address sign-in comes back to, so each address of the page (/, /ko/) has one of its own.
 * The server's OAuth endpoints (metadata, registration, token) must allow browser requests (CORS).
 * A client is sent only to the authorization server it belongs to: the SDK stamps a registered client and the tokens with that
 * server's issuer, and a client made beforehand is kept to the first one it was used with (CLIENT_MOVED when a server names another).
 *
 * The page leaves only for an authorization address a person could be asked to open: whyNotLeaveFor(address, serverUrl).
 *
 * What is kept (kept.js) and the page location are passed in, so the tests run this with stand-ins.
 *   oauthStore({ kept, oauth, page, onRedirect, allowRedirect })
 *     oauth            options.oauth: { clientName, clientMetadataUrl }
 *     kept             what openKept gives, by name
 *     page             location: origin, pathname and assign(url)
 *     onRedirect       (server, url, leaving) just before the page leaves for the authorization page, or when it was not
 *                      allowed to (leaving false); the debugger records it
 *     allowRedirect    (server) → whether the page may leave now. Sign-in starts only from a button press, so the page says yes
 *                      only during a connect the button started. The SDK also asks on its own (a refused code, an expired token):
 *                      then nothing happens, the connect fails, and the button is there to press.
 */
import './no-eval-probe.js'
import { UnauthorizedError } from '@modelcontextprotocol/client'
import { CLIENT_MOVED, SIGN_IN_ADDRESS, clientMetadataFor, oauthClientOf } from './lib.js'
import { isThisComputer, isPrivateAddress } from './address.js'

/**
 * Why the page does not leave for an authorization address ('scheme', 'named', 'http' or 'private'), or '' when it does. The address
 * is the authorization server's word, and so the MCP server's: one press on sign-in must not be a way to send a person, or a request
 * with a code in it, to a device of their own network. Over http only this computer and the MCP server's own host are gone to (a
 * server tried on a network of one's own), and a private address only from a server that is on one too. A name before the host reads
 * as a site that it is not.
 */
export function whyNotLeaveFor(address, serverUrl) {
  let to
  let from
  try {
    to = new URL(String(address))
    from = new URL(String(serverUrl))
  } catch (error) {
    return 'scheme'
  }
  if (!/^https?:$/.test(to.protocol)) return 'scheme'
  if (to.username || to.password) return 'named'
  if (to.protocol === 'http:' && !isThisComputer(to.href) && to.hostname !== from.hostname) return 'http'
  if (isPrivateAddress(to.href) && !isPrivateAddress(from.href)) return 'private'
  return ''
}

/** How long a sign-in that left this page is waited for. Past it, a returning code is treated as lost. */
export const PENDING_MAX_MS = 30 * 60000
/** How many registered clients are kept for one server, one for each address of the page it was opened at. */
const MAX_CLIENTS = 5
/* Two issuers are one when they differ by a closing slash only, as the SDK takes them. */
const sameIssuer = (one, other) => one.replace(/\/$/, '') === other.replace(/\/$/, '')

/* The authorization server in use is a discovery, as the SDK has it: { authorizationServerUrl, authorizationServerMetadata, ... }. */
const metadataOf = (discovery) => (discovery && discovery.authorizationServerMetadata) || {}

/* What stands for a verifier in the address (PKCE, S256: the SDK asks in no other way). */
async function challengeOf(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

export function oauthStore({ kept, oauth, page, onRedirect, allowRedirect }) {
  const cfg = Object.assign({ clientName: 'MCP Inspector Web', clientMetadataUrl: null }, oauth)
  const redirectUrl = page.origin + page.pathname
  /* The client metadata document the site offers as client_id at this address of it, if any. */
  const documentUrl = clientMetadataFor(cfg.clientMetadataUrl, page.origin)

  /*
   * The round trip of a sign-in as this tab has it, by server address: { discovery }, and for one that came back also the verifier, the
   * client and the scope it left with, and returned: true.
   * It stays in memory until the page leaves: the SDK also starts one by itself on a 401, in any tab, and written down at once it would
   * replace the values of a sign-in another tab waits with.
   * A provider belongs to the trip it was made in. Once the page has left, the button is pressed again, or the server is signed out of or
   * removed, that trip is over: an answer still on its way for it is not kept, and it does not leave the page.
   */
  const trips = new Map()
  const tripOf = (server) => {
    if (!trips.has(server.url)) trips.set(server.url, {})
    return trips.get(server.url)
  }
  const ROUND_TRIP = ['verifier', 'discovery']
  const dropTrip = (server) => {
    trips.delete(server.url)
    /* state: written there by 0.1.4 and before. */
    for (const name of [...ROUND_TRIP, 'state']) kept[name].remove(server.url)
  }

  /*
   * The clients registered for a server: the newest under the key 0.1.4 and before kept the one in, the others beside it. An authorization
   * server sends a person back only to an address the client was registered with, so one for another address of the page is not used here.
   */
  const recordsOf = (server) => [kept.client.get(server.url), ...(kept.otherClients.get(server.url) || [])].filter(Boolean)
  /*
   * A client that was given a secret is of use only with it, and that goes with the tab: kept as { client_id: secret }, and the record says
   * that there is one. Without it, in the next tab, a client is registered again.
   */
  const withSecretOf = (server) => {
    const secrets = kept.registeredSecrets.get(server.url) || {}
    return (client) => (client.has_secret && Object.hasOwn(secrets, client.client_id) ? { ...client, client_secret: secrets[client.client_id] } : client)
  }
  function keptClients(server) {
    /* 0.1.4 and before kept the secret with the client. */
    if (recordsOf(server).some((client) => client.client_secret)) keepClients(server, recordsOf(server))
    return recordsOf(server).map(withSecretOf(server))
  }
  const isUsable = (client) => !client.has_secret || !!client.client_secret
  /* What of a client may stay in the browser. */
  const recordOf = ({ client_secret, ...client }) => (client_secret ? { ...client, has_secret: true } : client)
  /* A client that is a metadata document has its address as its ID, and no list of its own. */
  const isDocument = (client) => !client.redirect_uris && /^https:/.test(client.client_id)
  /* What a client says of itself at the token endpoint. One that was given a secret says it, and is known by how it does. */
  const identityOf = ({ client_id, client_secret, token_endpoint_auth_method }) => ({ client_id, client_secret, token_endpoint_auth_method })
  const comesBackHere = (client) => !Array.isArray(client.redirect_uris) || client.redirect_uris.includes(redirectUrl)
  function keepClients(server, clients) {
    const staying = clients.slice(0, MAX_CLIENTS)
    const secrets = Object.fromEntries(staying.filter((client) => client.client_secret).map((client) => [client.client_id, client.client_secret]))
    const records = staying.map(recordOf)
    kept.client.set(server.url, records[0])
    kept.otherClients.set(server.url, records.length > 1 ? records.slice(1) : null)
    kept.registeredSecrets.set(server.url, Object.keys(secrets).length ? secrets : null)
  }

  /*
   * A kept client is used as long as it is the kind asked for now: a metadata document while its address is the one set, and a registered
   * client while the authorization server found takes no such document.
   */
  function clientFor(server, discovery) {
    const takesDocument = documentUrl && metadataOf(discovery).client_id_metadata_document_supported === true
    const isWanted = (client) => (isDocument(client) ? client.client_id === documentUrl : !takesDocument)
    return keptClients(server).find((client) => comesBackHere(client) && isWanted(client) && isUsable(client))
  }
  /*
   * The client to refresh a token as: the one it was given to and no other, whichever address of the page that one was registered for and
   * whatever has been set since (a document, a client made beforehand), which is for the next sign-in. Its record may be gone, when another
   * tab signed out, its client ID was cleared, or signing in again was given up (startSignIn): its identity is with the token.
   */
  function clientOfRefresh(server, issuer) {
    const tokens = kept.tokens.get(server.url)
    if (!tokens || !tokens.refresh_token || !tokens.issuer || !sameIssuer(tokens.issuer, issuer)) return null
    const isKeptThere = (client) => !!client.issuer && sameIssuer(client.issuer, issuer)
    /* Tokens of 0.1.4 and before do not say whose they are, and there was one client then. */
    if (!tokens.client_id) return givenClient(server) ? null : keptClients(server).find(isKeptThere) || null
    const isIts = (client) => client.client_id === tokens.client_id && isKeptThere(client) && isUsable(client)
    return keptClients(server).find(isIts) || { ...identityOf(tokens), issuer: tokens.issuer }
  }
  function keepClient(server, client) {
    const clients = keptClients(server)
    const others = clients.filter((other) => other.client_id !== client.client_id)
    if (others.length < clients.length) return keepClients(server, [client, ...others])
    /* Registered just now, for this address, however the authorization server writes it in its answer; one kept for here before is of no more use. */
    const registered = comesBackHere(client) ? client : { ...client, redirect_uris: [...client.redirect_uris, redirectUrl] }
    return keepClients(server, [registered, ...others.filter((other) => !comesBackHere(other))])
  }

  /*
   * A client made beforehand (server.oauthClient, its secret in server.clientSecret) is used as it is: nothing is registered or saved for it,
   * and with a secret it authenticates at the token endpoint as the authorization server allows.
   */
  const givenClient = (server) => {
    const client = oauthClientOf(server.oauthClient)
    return client ? { client_id: client.id, ...(client.secret && server.clientSecret ? { client_secret: server.clientSecret } : {}) } : null
  }
  /*
   * The authorization server a client made beforehand was first used with, kept with its client ID. A server that later names
   * another one does not get the client ID and secret sent there: the sign-in stops with CLIENT_MOVED. Clearing the client ID
   * (unbindClient) or removing the server starts over, and so does another client ID. Typing the secret again does not: it is typed in
   * every new tab. isSure: metadata names that authorization server, or it has sent the person back. Before that, it may be no more than
   * the address the SDK falls back to where it finds no metadata, the MCP server's own.
   */
  const boundTo = (server, client) => {
    const bound = kept.clientIssuer.get(server.url)
    return bound && bound.id === client.client_id && typeof bound.issuer === 'string' ? bound : null
  }
  function givenClientAt(server, client, issuer, isSure) {
    const bound = boundTo(server, client)
    if (!issuer) return bound ? { ...client, issuer: bound.issuer } : client
    if (bound && !sameIssuer(bound.issuer, issuer)) {
      const error = new Error('The OAuth client was first used with ' + bound.issuer + ' and is not sent to ' + issuer)
      throw Object.assign(error, { code: CLIENT_MOVED, was: bound.issuer, now: issuer })
    }
    if (!bound && isSure) kept.clientIssuer.set(server.url, { id: client.client_id, issuer })
    return { ...client, issuer: bound ? bound.issuer : issuer }
  }

  function sdkAuthProviderFor(server) {
    const trip = tripOf(server)
    const isOver = () => trips.get(server.url) !== trip
    /* The refresh token the SDK was last given to refresh with. */
    let refreshing = ''
    /* Ends a run of the SDK as one that has sent the person to sign in ends, so it asks nothing more in the name of a trip that is over. */
    const stopIfOver = () => {
      if (isOver()) throw new UnauthorizedError()
    }
    const mayLeave = () => !allowRedirect || allowRedirect(server)
    /* What the SDK works with on this connection: the authorization server, and the client it asks as. */
    let discovery
    let client
    /*
     * The clients kept or registered that it has asked as, by ID, and the verifiers made, by their challenge. A server that lets the first
     * request through can refuse two at once after it, which is two runs of the SDK in one press, and each may register and makes a
     * verifier: the ones that go along are those in the address the page leaves for.
     */
    const seen = new Map()
    const verifiers = new Map()
    const given = () => givenClient(server)
    const givenScope = () => (oauthClientOf(server.oauthClient) || {}).scope || ''
    const remember = (known) => {
      if (known) seen.set(known.client_id, known)
      return known
    }
    /*
     * A sign-in that came back is finished as the client it left as. Otherwise a token is refreshed as its own client, except while the page
     * may leave: what is asked for then may be a sign-in, which takes the client set for the server, or one for this address of the page.
     */
    function clientNow(issuer) {
      const made = given()
      const own = trip.returned ? trip.client : issuer && !mayLeave() && clientOfRefresh(server, issuer)
      if (own && !(made && made.client_id === own.client_id)) return remember(own)
      return made ? givenClientAt(server, made, issuer, trip.returned || !!metadataOf(discovery).issuer) : remember(clientFor(server, discovery))
    }
    return {
      get redirectUrl() {
        return redirectUrl
      },
      /*
       * A client metadata document offered as client_id (options.oauth.clientMetadataUrl). Servers that accept it skip dynamic
       * registration. Its redirect_uris must name redirectUrl, so it is set per origin.
       */
      get clientMetadataUrl() {
        return given() ? undefined : documentUrl
      },
      get clientMetadata() {
        return {
          client_name: cfg.clientName,
          client_uri: page.origin,
          redirect_uris: [redirectUrl],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: given() && given().client_secret ? 'client_secret_basic' : 'none',
          ...(givenScope() ? { scope: givenScope() } : {}),
        }
      },
      clientInformation: (context) => {
        stopIfOver()
        client = clientNow(context && typeof context.issuer === 'string' ? context.issuer : '')
        return client
      },
      saveClientInformation: (value) => {
        stopIfOver()
        client = remember(value)
        if (!given()) keepClient(server, client)
      },
      /*
       * With a context the SDK is about to refresh them at the authorization server; without one they go to the MCP server. A refresh token
       * is not sent as a client it was not given to: the authorization server would refuse it, or take it for stolen.
       */
      tokens: (context) => {
        if (context) stopIfOver()
        /* A sign-in the person asked for again goes to the authorization page: the tokens of the last one stay kept until it comes back. */
        if (trip.anew && !isOver() && mayLeave()) return undefined
        const tokens = kept.tokens.get(server.url) || undefined
        if (!tokens || !context) return tokens
        const isAnothers = !!tokens.client_id && !!client && tokens.client_id !== client.client_id
        if (isAnothers) return undefined
        refreshing = tokens.refresh_token || ''
        return tokens
      },
      saveTokens: (value) => {
        const before = kept.tokens.get(server.url) || {}
        /* An answer with no scope means the one asked for, or on a refresh the one the token had. */
        const scope = value.scope || (trip.returned ? trip.scope : before.scope)
        /* When the access token was got: its answer says how long it lasts, not when it ends. The SDK also saves a kept one again, as it is. */
        const got = value.access_token === before.access_token ? before.obtained_at : Date.now()
        /* Whose they are. The secret of a client made beforehand is kept in one place, and not here. */
        const whose = client ? identityOf(seen.get(client.client_id) || { client_id: client.client_id }) : {}
        const tokens = { ...value, ...(scope ? { scope } : {}), ...whose, obtained_at: got }
        if (isOver() && trip.onLate) trip.onLate({ tokens, client })
        /*
         * Signing in again was pressed while the kept sign-in was refreshed. It is still the one kept until a new one comes, and the
         * server may take only what this answer brings from here on.
         */
        if (isOver() && trip.isAskedAgain && refreshing && refreshing === before.refresh_token) kept.tokens.set(server.url, tokens)
        stopIfOver()
        kept.tokens.set(server.url, tokens)
        trip.isSignedIn = true
      },
      /*
       * A value this page makes for each sign-in and expects back with the code, so a code from a sign-in it did not start
       * (a link carrying someone else's code) is not exchanged, even at a server that does not enforce PKCE.
       */
      state: () => [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
      saveCodeVerifier: async (value) => {
        verifiers.set(await challengeOf(value), value)
      },
      codeVerifier: () => trip.verifier || '',
      /*
       * The authorization server found before leaving. On return the SDK checks the code is exchanged with that same server
       * (SEP-2352), and does not look it up again. It lives as long as the verifier.
       */
      saveDiscoveryState: (value) => {
        stopIfOver()
        discovery = value
        trip.discovery = value
      },
      discoveryState: () => {
        stopIfOver()
        discovery = trip.discovery
        return discovery
      },
      /*
       * The SDK calls this when the authorization server no longer knows what was kept (a forgotten client registration, a revoked
       * token), so the next sign-in registers again instead of sending a client it will refuse forever. The scopes are the SDK's names. Of
       * the round trip only this tab's part goes: what waits in localStorage is for whoever comes back.
       */
      invalidateCredentials: (scope) => {
        if (isOver()) return
        const all = scope === 'all'
        if (all || scope === 'client') keepClients(server, client ? keptClients(server).filter((known) => known.client_id !== client.client_id) : [])
        /* A code that is refused says nothing of the sign-in from before, which is kept until a new one is there. */
        const isCodeRefused = trip.returned && !trip.isSignedIn
        if ((all || scope === 'tokens') && !isCodeRefused) kept.tokens.remove(server.url)
        for (const name of ROUND_TRIP) if (all || scope === name) delete trip[name]
        /* Without the tokens the client is chosen again too: it may have been the one they were given to. */
        if (all || scope === 'client' || scope === 'tokens') {
          client = undefined
          delete trip.client
        }
      },
      redirectToAuthorization(url) {
        if (isOver()) return
        if (!mayLeave()) {
          if (onRedirect) {
            try {
              onRedirect(server, url, false)
            } catch (error) {
              /* the debugger must not get in the way */
            }
          }
          return
        }
        /* Before anything is kept for the way back: there is none from an address the page does not leave for. */
        const why = whyNotLeaveFor(url, server.url)
        if (why)
          throw Object.assign(new Error('The authorization address is not one to open'), { code: SIGN_IN_ADDRESS, why, address: String(url).split('?')[0] })
        /*
         * The state, the scope and the client are the ones in the address. The client goes along, without the secret it may
         * have, which is for this tab only: another tab may drop or replace it meanwhile, as another run here may have done already.
         */
        const asked = new URL(String(url)).searchParams
        const leaver = seen.get(asked.get('client_id'))
        if (leaver && !keptClients(server).some((known) => known.client_id === leaver.client_id)) keepClient(server, leaver)
        const pending = { url: server.url, name: server.name, key: server.key, at: Date.now(), state: asked.get('state') }
        kept.signIn.set({ ...pending, scope: asked.get('scope') || undefined, client: leaver && recordOf(leaver) })
        const leaving = { verifier: verifiers.get(asked.get('code_challenge')), discovery }
        for (const name of ROUND_TRIP) kept[name].set(server.url, leaving[name])
        trips.delete(server.url)
        if (onRedirect) {
          try {
            onRedirect(server, url, true)
          } catch (error) {
            /* the debugger must not stop sign-in */
          }
        }
        page.assign(String(url))
      },
    }
  }

  /*
   * A sign-in that never came back leaves its values in localStorage: once it is no longer waited for, and those of one that another took
   * the place of. trip is the record of Debug.
   */
  function dropLostSignIns(now = Date.now()) {
    const pending = kept.signIn.get()
    const isWaited = !!pending && now - (pending.at || 0) < PENDING_MAX_MS
    if (pending && !isWaited) kept.signIn.remove()
    for (const name of [...ROUND_TRIP, 'state', 'trip']) for (const url of kept[name].owners()) if (!isWaited || url !== pending.url) kept[name].remove(url)
  }

  function dropSignIn(server) {
    dropTrip(server)
    const pending = kept.signIn.get()
    if (pending && pending.url === server.url) kept.signIn.remove()
  }

  /* The client the kept tokens were given to, if it can still be told: its secret goes only to the authorization server it is kept to. */
  function clientOfTokens(server, tokens) {
    const isFor = (client) => !!client && !!tokens.issuer && !!client.issuer && sameIssuer(client.issuer, tokens.issuer)
    const made = givenClient(server)
    if (made && (!tokens.client_id || tokens.client_id === made.client_id) && isFor(boundTo(server, made))) return made
    if (tokens.client_id)
      return keptClients(server).find((client) => client.client_id === tokens.client_id && isFor(client) && isUsable(client)) || identityOf(tokens)
    /* Tokens of 0.1.4 and before do not say whose they are, and there was one client then. */
    return (!made && keptClients(server).find(isFor)) || null
  }
  /*
   * Everything kept for signing in to a server is cleared, except which authorization server a client made beforehand is kept to:
   * that client stays typed in, and the next sign-in has to be held to the same one.
   * onLate({ tokens, client }) hears of tokens that arrive after that, for a request that was under way. They are not kept.
   */
  function takeSignIn(server, onLate) {
    const tokens = kept.tokens.get(server.url)
    const taken = tokens ? { tokens, client: clientOfTokens(server, tokens) } : null
    const trip = trips.get(server.url)
    if (trip) trip.onLate = onLate
    keepClients(server, [])
    kept.tokens.remove(server.url)
    dropSignIn(server)
    return taken
  }

  return {
    provider: sdkAuthProviderFor,
    /** Where sign-in comes back to: what a client made beforehand has to be registered with. */
    redirectUrl,
    /** Removing a server takes what was kept for its sign-in with it: client registration, tokens, and one that is under way. */
    forget: (server) => {
      takeSignIn(server)
      kept.clientIssuer.remove(server.url)
    },
    /** Signing out, the server staying in the list. What it takes to revoke the tokens is handed back: { tokens, client }, or null (oauth-revoke.js). */
    takeSignIn,
    /** A sign-in under way is given up, in whichever tab it started: a code that still comes back is not taken. */
    dropSignIn,
    /** What is left of sign-ins that never came back goes: for a page that opens, before it takes the one that did (takePending). */
    dropLostSignIns,
    /** The client made beforehand was taken away: one typed after it is kept to the authorization server of its next sign-in. */
    unbindClient: (server) => kept.clientIssuer.remove(server.url),
    hasTokens: (server) => !!kept.tokens.get(server.url),
    /** Every secret this browser holds of a sign-in to a server, to hide them by: its tokens, and the secret of a client registered for it. */
    secretsOf(server) {
      const { access_token, refresh_token, id_token } = kept.tokens.get(server.url) || {}
      const clientSecrets = keptClients(server).map((client) => client.client_secret)
      return [access_token, refresh_token, id_token, ...clientSecrets].filter((secret) => typeof secret === 'string' && secret)
    },
    /**
     * What this tab holds of a sign-in to a server, for the page to show, or null:
     * { clientId, clientKind, scope, issuer, gotAt, endsAt, accessToken, refreshToken, idToken }. Each is what the token answer said (the
     * scope the one asked for where it named none), and nothing is read out of a token. clientKind: 'registered' by this page, a
     * 'document', or 'given' (made beforehand), '' when that can no longer be told. endsAt: only where the answer said how long it lasts.
     */
    signedIn(server) {
      const tokens = kept.tokens.get(server.url)
      if (!tokens || typeof tokens !== 'object') return null
      const text = (value) => (typeof value === 'string' ? value : '')
      const id = text(tokens.client_id)
      const made = givenClient(server)
      const known = keptClients(server).find((client) => client.client_id === id)
      const isDocumentNow = known ? isDocument(known) : id === documentUrl
      const clientKind = !id ? '' : made && made.client_id === id ? 'given' : isDocumentNow ? 'document' : known ? 'registered' : ''
      const gotAt = Number.isFinite(tokens.obtained_at) ? tokens.obtained_at : null
      const lasts = Number.isFinite(tokens.expires_in) && tokens.expires_in > 0 ? tokens.expires_in * 1000 : null
      return {
        clientId: id,
        clientKind,
        scope: text(tokens.scope),
        issuer: text(tokens.issuer),
        gotAt,
        endsAt: gotAt !== null && lasts !== null ? gotAt + lasts : null,
        accessToken: text(tokens.access_token),
        refreshToken: text(tokens.refresh_token),
        idToken: text(tokens.id_token),
      }
    },
    /**
     * On return from authorization: the sign-in this page started, if it is recent and the state that came back is the one it sent. It is
     * taken out of storage, so it is used once. Another state is a code of some other sign-in, and leaves this one waiting. One that was
     * kept with no state could be finished by anybody's code, so none is. expected: whom the answer has to be from (trace.returned).
     */
    takePending(now = Date.now(), state = null) {
      const pending = kept.signIn.get()
      if (!pending || !pending.state || pending.state !== state) return null
      const trip = { returned: true, client: pending.client && withSecretOf(pending)(pending.client), scope: pending.scope }
      for (const name of ROUND_TRIP) trip[name] = kept[name].get(pending.url) || undefined
      dropSignIn(pending)
      if (now - (pending.at || 0) >= PENDING_MAX_MS) return null
      trips.set(pending.url, trip)
      const { issuer, authorization_response_iss_parameter_supported: always } = metadataOf(trip.discovery)
      return { ...pending, expected: { issuer, always: always === true } }
    },
    /**
     * The round trip that came back is done: its verifier and the discovered authorization server are of no more use. The connection it
     * opened stays on the same trip, and a press made meanwhile keeps its own.
     */
    clearVerifier(server) {
      const trip = tripOf(server)
      if (trip.returned) for (const name of Object.keys(trip)) delete trip[name]
    },
    /**
     * A sign-in starts afresh: the authorization server is looked up again, not taken from one that never came back. anew: the person
     * signs in again while signed in, so the kept tokens are not sent or refreshed for this press, and stay until new ones come.
     */
    startSignIn(server, { anew = false } = {}) {
      const under = trips.get(server.url)
      if (under && anew) under.isAskedAgain = true
      /* One that left and never came back may have met an authorization server that has forgotten its client: it says so on its own page only. */
      const left = kept.signIn.get()
      if (left && left.url === server.url && left.client)
        keepClients(
          server,
          keptClients(server).filter((known) => known.client_id !== left.client.client_id),
        )
      trips.set(server.url, anew ? { anew } : {})
    },
  }
}
