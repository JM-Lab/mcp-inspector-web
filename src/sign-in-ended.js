/*
 * A sign-in that stops being enough in the middle of a visit: the server answers 401 to a request, or 403 for a scope the token does not
 * have. No UI: what the page says of it is in failure.js, and what it does in app.js.
 *   scopeAsked(error) → the scope a 403 insufficient_scope names, '' when it names none, or null for any other error
 *   scopesTogether(...scopes) → them as one scope, each name once and in the order they came: a sign-in for more asks for what the
 *                               last one had too, or it would lose that
 *   scopeShown(scope) → the scope as the page draws it: it is the server's text, so it is cut where it is long
 *   signInOf(failure) → what a failure (failure.js) says of the sign-in: 'auth' (it ended), 'scope' (it is not enough), or ''
 * The SDK's error is read by what it holds: a bundle renames its classes. Nothing is imported here: conn.js uses it too.
 */

/* A server can name as many scopes as it likes, as long as it likes. */
const MOST_SCOPES = 50
const LONGEST_SCOPE = 200
const LONGEST_SHOWN = 200

export function scopeAsked(error) {
  const isOne = !!error && typeof error === 'object' && 'requiredScope' in error && /^Insufficient scope/.test(String(error.message))
  if (!isOne) return null
  return typeof error.requiredScope === 'string' ? error.requiredScope.trim() : ''
}

export function scopesTogether(...scopes) {
  const names = scopes.flatMap((scope) => (typeof scope === 'string' ? scope.split(/\s+/) : [])).filter((name) => name && name.length <= LONGEST_SCOPE)
  return [...new Set(names)].slice(0, MOST_SCOPES).join(' ')
}

export const scopeShown = (scope) => (scope.length > LONGEST_SHOWN ? scope.slice(0, LONGEST_SHOWN - 1) + '…' : scope)

export const signInOf = (failure) => (failure && (failure.why === 'auth' || failure.why === 'scope') ? failure.why : '')
