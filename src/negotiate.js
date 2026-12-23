/*
 * Which way a connection speaks the protocol (conn.js), as far as it is decided here and not by the SDK.
 *   probeRefused(error)   whether connecting failed because server/discover got an answer that says nothing about the protocol:
 *                         403, 5xx or something that is no JSON-RPC. A 2025 server can do that and still take initialize.
 * The SDK's errors are read by their code and data: a bundle renames its classes.
 */

export function probeRefused(error) {
  const { code, data, cause } = error || {}
  if (code === 'CLIENT_HTTP_FORBIDDEN') return true
  if (code !== 'ERA_NEGOTIATION_FAILED') return false
  if (data && data.status >= 500) return true
  /* An answer was there and could not be read: another content type, broken JSON, or JSON that is not JSON-RPC (what the SDK's schema refuses). */
  return Boolean(cause) && (cause.code === 'CLIENT_HTTP_UNEXPECTED_CONTENT' || cause.name === 'SyntaxError' || Array.isArray(cause.issues))
}
