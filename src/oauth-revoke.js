/*
 * Signing out of a server: what this tab keeps for its OAuth sign-in is cleared, and its authorization server is asked to revoke the
 * tokens (RFC 7009). No UI: the answer is a word for the page to say in a sentence.
 *
 *   clearSignIn(auth, server, { conn, fetch, timeoutMs }) → Promise of
 *     'revoked'       the authorization server answered that the tokens are no longer good
 *     'sent'          the request was sent, and its answer could not be read or was not a yes. It mostly works all the same: a form is sent
 *                     to a server that allows no browser requests (CORS) too, and only the answer is held back
 *     'unsupported'   nothing was sent: the authorization server names no address for it, or its metadata cannot be read
 *     null            there was no token to revoke
 *   auth        the store of oauth.js
 *   conn        the server's connection, closed first: one left open would sign in again by itself. Its fetch is used, so Debug shows
 *               what was sent, without the tokens
 *   timeoutMs   how long each of the two steps (looking up the address, asking it) may take
 *
 * Clearing comes first and needs no network, so it is done by the time this returns its promise, whatever becomes of the request. The
 * connection tells nobody that it was closed: the caller draws the page again right away, or it goes on saying Connected. The page has to
 * stay until the promise settles. One that is left sooner still sends a revocation it has begun (keepalive), but none while the address is
 * being looked up. Tokens of the same server in another tab are that tab's own, and stay there.
 */
import './no-eval-probe.js'
import { discoverAuthorizationServerMetadata } from '@modelcontextprotocol/client'
import { isLoopbackAddress } from './address.js'

const TIMEOUT_MS = 5000

async function within(timeoutMs, task) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await task(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

/* Where the authorization server that gave the tokens takes them back: { url, methods }, or null. */
async function revocationOf(tokens, fetchFn, timeoutMs) {
  if (!tokens.issuer) return null
  try {
    const metadata = await within(timeoutMs, (signal) =>
      discoverAuthorizationServerMetadata(tokens.issuer, { fetchFn: (url, init) => fetchFn(url, { ...init, signal }) }),
    )
    const url = new URL(metadata.revocation_endpoint)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackAddress(url.href))) return null
    return { url: url.href, methods: metadata.revocation_endpoint_auth_methods_supported || metadata.token_endpoint_auth_methods_supported || [] }
  } catch (error) {
    return null
  }
}

async function revokeAll({ tokens, client }, fetchFn, timeoutMs) {
  const revocation = await revocationOf(tokens, fetchFn, timeoutMs)
  if (!revocation) return 'unsupported'

  /*
   * A form with no header of its own is what a page may send anywhere. A redirect is not followed: the token is for this address. No
   * cookies go along: the address is the authorization server's word, and could be one of the site this page is on.
   */
  const ask = async (signal, fields, headers = {}) => {
    const init = { method: 'POST', headers, body: new URLSearchParams(fields), keepalive: true, redirect: 'error', credentials: 'omit', signal }
    return (await fetchFn(revocation.url, init)).ok
  }
  const { client_id: id, client_secret: secret } = client || {}
  const revoke = (token, hint) =>
    within(timeoutMs, async (signal) => {
      const fields = { token, token_type_hint: hint }
      const inBody = { ...fields, ...(id ? { client_id: id } : {}), ...(secret ? { client_secret: secret } : {}) }
      if (!secret || revocation.methods.includes('client_secret_post')) return ask(signal, inBody)
      try {
        return await ask(signal, fields, { authorization: 'Basic ' + btoa(id + ':' + secret) })
      } catch (error) {
        /* The header is what the browser asks the server about first, and a server that says no gets no request at all. */
        return ask(signal, inBody)
      }
    }).catch(() => false)
  const asked = ['refresh_token', 'access_token'].filter((name) => tokens[name]).map((name) => revoke(tokens[name], name))
  return (await Promise.all(asked)).every(Boolean) ? 'revoked' : 'sent'
}

export async function clearSignIn(auth, server, { conn, fetch: given, timeoutMs = TIMEOUT_MS } = {}) {
  const asked = given || (conn ? conn.fetch : (url, init) => fetch(url, init))
  /* Said to the trace, which would take looking up the address for another sign-in. */
  const fetchFn = (url, init) => asked(url, { ...init, traceKind: 'revoke' })
  if (conn) conn.close()
  /* A token still on its way when the connection was closed comes after the ones that were kept, and is revoked as well. */
  const kept = auth.takeSignIn(server, (late) => void revokeAll(late, fetchFn, timeoutMs))
  return kept ? revokeAll(kept, fetchFn, timeoutMs) : null
}
