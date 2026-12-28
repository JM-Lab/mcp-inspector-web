/*
 * One refresh of a token for all who ask for it at the same moment. Where the authorization server replaces a refresh token with each
 * use, the second request with the same one is refused, and the SDK then drops the tokens the first request got. Two requests refused
 * at once in one connection each ask, and so does a connection opened again while the one before it still waits for its answer.
 *   sharedRefresh(fetchFn, now?) → fetch   fetchFn, but a refresh request equal to one under way (address, form and client) waits for
 *                                          that one's answer in place of asking again. now: the clock, for a test
 * One with no answer for a while is waited for no longer: the first of those waiting asks again, and the others wait for that one.
 * An answer that replaced the refresh token is kept for a moment more, for one who read the old token just before the new one was
 * saved. It holds within one page: another tab asks by itself.
 */

/* How long such an answer is kept: the time between the answer and the SDK saving it, with room to spare. */
const KEPT_MS = 10000
/* How long a request is waited for. Well under the time a connect has, so there is some left to ask again. */
const WAIT_MS = 20000
const NO_BODY = [204, 205, 304]

/* By request: { answer: a promise of what was answered (null when nothing that can be handed on), until: when it is dropped }. */
const answers = new Map()

const addressOf = (input) => (typeof input === 'string' ? input : input && input.url ? input.url : String(input))

function refreshOf(input, init) {
  const body = init && init.body
  if (!body || String(init.method).toUpperCase() !== 'POST' || !(typeof body === 'string' || body instanceof URLSearchParams)) return null
  const form = new URLSearchParams(String(body))
  const token = form.get('refresh_token')
  if (form.get('grant_type') !== 'refresh_token' || !token) return null
  return { token, key: [addressOf(input), String(body), new Headers(init.headers).get('authorization') || ''].join('\n') }
}

async function read(response, sentToken) {
  /* An answer with no status to read (a redirect the browser hides) cannot be made a second time. */
  if (response.status < 200 || response.status > 599) return null
  const text = await response.text()
  let replaced = false
  try {
    const said = JSON.parse(text)
    replaced = response.ok && typeof said.refresh_token === 'string' && said.refresh_token !== sentToken
  } catch (_) {
    /* not a token answer */
  }
  return { status: response.status, statusText: response.statusText, headers: [...response.headers], text, replaced }
}

const again = ({ status, statusText, headers, text }) => new Response(NO_BODY.includes(status) ? null : text, { status, statusText, headers })

export function sharedRefresh(fetchFn, now = Date.now) {
  return async (input, init) => {
    const refresh = refreshOf(input, init)
    if (!refresh) return fetchFn(input, init)
    for (const [key, kept] of answers) if (kept.until < now()) answers.delete(key)
    for (let under = answers.get(refresh.key); under; under = answers.get(refresh.key)) {
      const answer = await under.answer
      if (answer) return again(answer)
    }
    let tell
    const entry = { answer: new Promise((resolve) => (tell = resolve)), until: Infinity }
    answers.set(refresh.key, entry)
    const settle = (answer) => {
      clearTimeout(patience)
      if (answer && answer.replaced) entry.until = now() + KEPT_MS
      else if (answers.get(refresh.key) === entry) answers.delete(refresh.key)
      tell(answer)
    }
    const patience = setTimeout(() => settle(null), WAIT_MS)
    let response
    try {
      response = await fetchFn(input, init)
    } catch (error) {
      settle(null)
      throw error
    }
    /* From a copy: the one who asked gets the answer as it came. */
    Promise.resolve()
      .then(() => read(response.clone(), refresh.token))
      .then(settle, () => settle(null))
    return response
  }
}
