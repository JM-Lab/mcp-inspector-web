/*
 * OAuth sign-in. The redirect target is this page itself, so there is no separate callback page.
 * Tokens live in sessionStorage and go when the tab closes. The dynamically registered client and the values that
 * only matter during the round trip (which server, the PKCE verifier, the discovered authorization server) live in localStorage: when sign-in ends in a new
 * tab or window (a mail link, an SSO popup) the returning tab must still find them. They are removed on return.
 * The server's OAuth endpoints (metadata, registration, token) must allow browser requests (CORS).
 * A client is sent only to the authorization server it belongs to: the SDK stamps a registered client and the tokens with that
 * server's issuer, and a client made beforehand is kept to the first one it was used with (CLIENT_MOVED when a server names another).
 *
 * Storage and the page location are passed in, so the tests run this with stand-ins.
 *   oauthStore({ prefix, oauth, local, session, page, onRedirect, allowRedirect })
 *     local, session   localStorage and sessionStorage
 *     page             location: origin, pathname and assign(url)
 *     onRedirect       (server, url, leaving) just before the page leaves for the authorization page, or when it was not
 *                      allowed to (leaving false); the debugger records it
 *     allowRedirect    (server) → whether the page may leave now. Sign-in starts only from a button press, so the page says yes
 *                      only during a connect the button started. The SDK also asks on its own (a refused code, an expired token):
 *                      then nothing happens, the connect fails, and the button is there to press.
 */
import { CLIENT_MOVED, clientMetadataFor, oauthClientOf } from './lib.js'

/** How long a sign-in that left this page is waited for. Past it, a returning code is treated as lost. */
export const PENDING_MAX_MS = 30 * 60000
/* Two issuers are one when they differ by a closing slash only, as the SDK takes them. */
const sameIssuer = (one, other) => one.replace(/\/$/, '') === other.replace(/\/$/, '')

const readJson = (store, storageKey) => {
  try {
    return JSON.parse(store.getItem(storageKey)) || undefined
  } catch (error) {
    return undefined
  }
}
const writeJson = (store, storageKey, value) => {
  try {
    store.setItem(storageKey, JSON.stringify(value))
  } catch (error) {
    /* storage blocked */
  }
}
const removeKey = (store, storageKey) => {
  try {
    store.removeItem(storageKey)
  } catch (error) {
    /* storage blocked */
  }
}

export function oauthStore({ prefix, oauth, local, session, page, onRedirect, allowRedirect }) {
  const cfg = Object.assign({ clientName: 'MCP Inspector Web', clientMetadataUrl: null }, oauth)
  const PENDING = prefix + ':oauth'
  const redirectUrl = page.origin + page.pathname
  const key = (name, server) => prefix + ':' + name + ':' + server.url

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
   * (unbindClient) or removing the server starts over, and so does another client ID. Typing the secret again does not: it is
   * typed in every new tab.
   */
  const boundIssuer = (server, client) => {
    const bound = readJson(local, key('client-issuer', server))
    return bound && bound.id === client.client_id && typeof bound.issuer === 'string' ? bound.issuer : ''
  }
  function givenClientAt(server, client, issuer) {
    const bound = boundIssuer(server, client)
    if (!issuer) return bound ? { ...client, issuer: bound } : client
    if (!bound) writeJson(local, key('client-issuer', server), { id: client.client_id, issuer })
    else if (!sameIssuer(bound, issuer))
      throw Object.assign(new Error('The OAuth client was first used with ' + bound + ' and is not sent to ' + issuer), {
        code: CLIENT_MOVED,
        was: bound,
        now: issuer,
      })
    return { ...client, issuer: bound || issuer }
  }

  function sdkAuthProviderFor(server) {
    const keyFor = (name) => key(name, server)
    const given = () => givenClient(server)
    const givenScope = () => (oauthClientOf(server.oauthClient) || {}).scope || ''
    return {
      get redirectUrl() {
        return redirectUrl
      },
      /* A client metadata document offered as client_id (options.oauth.clientMetadataUrl). Servers that accept it skip dynamic registration. Its redirect_uris must match this page, so it is set per origin. */
      get clientMetadataUrl() {
        return given() ? undefined : clientMetadataFor(cfg.clientMetadataUrl, page.origin)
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
        const client = given()
        return client ? givenClientAt(server, client, context && typeof context.issuer === 'string' ? context.issuer : '') : readJson(local, keyFor('client'))
      },
      saveClientInformation: (value) => {
        if (!given()) writeJson(local, keyFor('client'), value)
      },
      tokens: () => readJson(session, keyFor('tokens')),
      saveTokens: (value) => writeJson(session, keyFor('tokens'), value),
      /*
       * A value this page makes for each sign-in and expects back with the code, so a code from a sign-in it did not start
       * (a link carrying someone else's code) is not exchanged, even at a server that does not enforce PKCE.
       */
      state: () => {
        const value = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
        writeJson(local, keyFor('state'), value)
        return value
      },
      saveCodeVerifier: (value) => writeJson(local, keyFor('verifier'), value),
      codeVerifier: () => readJson(local, keyFor('verifier')) || readJson(session, keyFor('verifier')) || '',
      /*
       * The authorization server found before leaving. On return the SDK checks the code is exchanged with that same server
       * (SEP-2352), and does not look it up again. It lives as long as the verifier.
       */
      saveDiscoveryState: (value) => writeJson(local, keyFor('discovery'), value),
      discoveryState: () => readJson(local, keyFor('discovery')),
      /*
       * The SDK calls this when the authorization server no longer knows what was kept (a forgotten client registration, a revoked
       * token), so the next sign-in registers again instead of sending a client it will refuse forever.
       */
      invalidateCredentials: (scope) => forget(server, scope),
      redirectToAuthorization(url) {
        if (allowRedirect && !allowRedirect(server)) {
          removeKey(local, keyFor('state'))
          if (onRedirect) {
            try {
              onRedirect(server, url, false)
            } catch (error) {
              /* the debugger must not get in the way */
            }
          }
          return
        }
        writeJson(local, PENDING, { url: server.url, name: server.name, key: server.key, at: Date.now(), state: readJson(local, keyFor('state')) })
        removeKey(local, keyFor('state'))
        if (onRedirect) {
          try {
            onRedirect(server, url, true)
          } catch (error) {
            /* the debugger must not stop sign-in */
          }
        }
        /* Only a web address is opened, whatever the authorization server's metadata says. */
        if (!/^https?:$/.test(new URL(String(url)).protocol)) throw new Error('The authorization address is not an http(s) address')
        page.assign(String(url))
      },
    }
  }

  /* What is kept for a server, by the SDK's scope names: 'all', 'client', 'tokens', 'verifier' or 'discovery'. */
  function forget(server, scope = 'all') {
    const all = scope === 'all'
    if (all || scope === 'client') removeKey(local, key('client', server))
    if (all || scope === 'tokens') removeKey(session, key('tokens', server))
    if (all || scope === 'verifier') {
      removeKey(local, key('verifier', server))
      removeKey(session, key('verifier', server))
    }
    if (all || scope === 'discovery') removeKey(local, key('discovery', server))
  }

  return {
    provider: sdkAuthProviderFor,
    /** Removing a server takes what was kept for its sign-in with it: client registration, tokens, verifier, authorization server. */
    forget: (server) => {
      forget(server, 'all')
      removeKey(local, key('client-issuer', server))
    },
    /** The client made beforehand was taken away: one typed after it is kept to the authorization server of its next sign-in. */
    unbindClient: (server) => removeKey(local, key('client-issuer', server)),
    hasTokens: (server) => !!readJson(session, key('tokens', server)),
    /** On return from authorization: the sign-in this page started, if it is recent and the state that came back is the one it sent. It is removed, so it is used once. */
    takePending(now = Date.now(), state = null) {
      const pending = readJson(local, PENDING)
      removeKey(local, PENDING)
      if (pending && pending.state && pending.state !== state) return null
      return pending && now - (pending.at || 0) < PENDING_MAX_MS ? pending : null
    },
    /** The PKCE verifier and the discovered authorization server only matter during one round trip. */
    clearVerifier: (server) => {
      removeKey(local, key('verifier', server))
      removeKey(local, key('discovery', server))
    },
    /** A sign-in starts afresh: the authorization server is looked up again, not taken from one that never came back. */
    startSignIn: (server) => removeKey(local, key('discovery', server)),
  }
}
