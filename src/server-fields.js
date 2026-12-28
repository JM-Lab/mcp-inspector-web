/* What a server is described by, cleaned: its address, its header names and the OAuth client made for it beforehand. */
/* What a scope may not hold (RFC 6749: printable ASCII but " and a backslash), so one from a link is always a header a request can carry. */
const SCOPE_OTHER = /[^\x21\x23-\x5B\x5D-\x7E]+/g

/**
 * An OAuth client made beforehand: its client ID and the scope to ask for, and whether it needs a client secret.
 * None of them is a secret. The secret itself is never here: it is server.clientSecret, kept for the tab only. null when there is no client ID.
 */
export function oauthClientOf(client) {
  const id = String((client && client.id) || '').trim()
  if (!id || id.length > 256 || /\s/.test(id)) return null
  const scope = String((client && client.scope) || '')
    .replace(SCOPE_OTHER, ' ')
    .trim()
    .replace(/ +/g, ' ')
    .slice(0, 512)
  return { id, scope, secret: Boolean(client && client.secret) }
}

export const hostOf = (url) => {
  try {
    return new URL(url).host
  } catch (error) {
    return String(url)
  }
}

export function cleanUrl(text) {
  try {
    const parsed = new URL(String(text).trim())
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null
  } catch (error) {
    return null
  }
}

/** A header name as HTTP allows it (RFC 9110 token characters). */
export const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/
