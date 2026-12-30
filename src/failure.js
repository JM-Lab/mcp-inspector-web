/*
 * An answer that is an error, taken apart so the answer box (output.js) can say what kind it is, in what words, and what to do.
 *   failureOf(error, events) → { kind, code?, message?, data?, status?, why?, scope? }, plain data that history.js can keep
 *     events        the trace's events, where the code is as the server sent it (the SDK turns -32002 into -32602)
 *     kind          'way'     no answer came, or an HTTP error with no JSON-RPC error in it
 *                   'server'  the server refused the request with a JSON-RPC error
 *                   'answer'  the server answered, and the SDK did not take the answer
 *     why           a cause that says more than the code: 'auth', 'task', 'resource', 'rounds', 'capability', 'content',
 *                   'scope' (403 insufficient_scope: scope is the one the server names), 'forbidden' (a 403 that says nothing a
 *                   page can read) and 'subscription' (a resource the server left out of a subscription, 2026-07-28)
 *   failureWords(failure, ui) → { title, tags, means, needs, addresses, help?, signIn? }
 *     tags          the code with its name in the specification, whether it is one of an earlier revision, and the HTTP status
 *     means         one sentence on what it means and what to do, or '' when nothing is known beyond the message
 *     needs         what the server asks for or speaks, as one line, or ''
 *     addresses     { address, said }, the addresses the server wants opened first (address from addressToOpen)
 *     help          the section of the guide that says how to fix it on the server, when there is one
 *     signIn        it is about the sign-in, and these words are all there is to say: the page has a button for it
 *   The page that knows the sign-in adds to a failure what only it can tell (app.js), and the words follow:
 *     held          with why 'scope', the scope the sign-in has
 *     ended         with why 'auth', the sign-in ended in the middle of a visit: 'again' (what was typed stays), 'secrets' (but for
 *                   values under secret names) or 'only' (there is no sign-in on the page to do again)
 *     first         with ended, there was no sign-in yet: the server asks for one only now
 *   ERROR_NAMES     the names the specification gives to codes
 */
import { addressToOpen, fillWords, isAuthError, serverErrorOf } from './lib.js'
import { scopeAsked, scopeShown, scopesTogether } from './sign-in-ended.js'
import { HIDE } from './trace.js'

/* 2026-07-28, and the two of 2025-11-25 it dropped (EARLIER_CODES). */
export const ERROR_NAMES = {
  '-32700': 'Parse error',
  '-32600': 'Invalid request',
  '-32601': 'Method not found',
  '-32602': 'Invalid params',
  '-32603': 'Internal error',
  '-32002': 'Resource not found',
  '-32020': 'Header mismatch',
  '-32021': 'Missing required client capability',
  '-32022': 'Unsupported protocol version',
  '-32042': 'URL elicitation required',
}
const EARLIER_CODES = [-32002, -32042]
const MEANS = {
  '-32700': 'errParse',
  '-32600': 'errRequest',
  '-32601': 'errMethod',
  '-32602': 'errParams',
  '-32603': 'errInternal',
  '-32002': 'errResource',
  '-32020': 'errHeaders',
  '-32021': 'errCapability',
  '-32022': 'errVersion',
  '-32042': 'errUrl',
}
const WHY = {
  auth: 'failAuth',
  forbidden: 'forbidden',
  task: 'errTask',
  resource: 'errResource',
  rounds: 'errRounds',
  capability: 'errCapability',
  content: 'errContent',
  subscription: 'errSubscription',
}
const ENDED = { again: 'authEndedNext', secrets: 'authEndedSecrets' }
const FIRST = { again: 'authFirstNext', secrets: 'authFirstSecrets' }
/* What a server says of a refusal (error_description) is its own text, and can be any length. */
const LONGEST_SAID = 500
const TASKS = 'io.modelcontextprotocol/tasks'
/* How many capabilities, revisions or addresses of a server's list are shown. The data under the message has them all. */
const MOST_SHOWN = 8

/* An answer came that the SDK does not take, by its code: with the cause, or null for one that is only not in the specification. */
const UNUSABLE = {
  INVALID_RESULT: null,
  UNSUPPORTED_RESULT_TYPE: null,
  INPUT_REQUIRED_ROUNDS_EXCEEDED: 'rounds',
  CAPABILITY_NOT_SUPPORTED: 'capability',
  CLIENT_HTTP_UNEXPECTED_CONTENT: 'content',
}

const needsTasks = (data) => {
  const extensions = data && data.requiredCapabilities && data.requiredCapabilities.extensions
  return !!extensions && typeof extensions === 'object' && Object.hasOwn(extensions, TASKS)
}

/* A resource that is not there: -32002, or -32602 whose data is its address alone (2026-07-28). */
const missesResource = ({ code, data }) => code === -32002 || (code === -32602 && !!data && typeof data.uri === 'string' && Object.keys(data).length === 1)

/* Whether the last answer with this status said, where a page can read it, why: a header the server does not expose reads as not there. */
function saysWhy(events, status) {
  for (let at = events.length - 1; at >= 0; at--) {
    const { type, status: answered, resHeaders } = events[at]
    if (type === 'http' && answered === status) return !!(resHeaders && resHeaders['www-authenticate'])
  }
  return true
}

/* The code of the last error that came in, when it is this one. With something hidden in its words, they cannot be compared. */
function codeSent(events, message) {
  for (let at = events.length - 1; at >= 0; at--) {
    const { type, dir, message: received } = events[at]
    if (type === 'rpc' && dir === 'in' && received && received.error) {
      const said = String(received.error.message)
      return said === message || said.includes(HIDE) ? received.error.code : null
    }
  }
  return null
}

export function failureOf(error, events = []) {
  const refused = serverErrorOf(error)
  if (refused) {
    /* With an HTTP error the code is as it was sent, and no message with it is in the trace. */
    const sentCode = refused.status ? null : codeSent(events, refused.message)
    const isResource = missesResource(refused)
    const code = (isResource && sentCode) || refused.code
    const isAuth = refused.status ? refused.status === 401 : !ERROR_NAMES[code] && isAuthError(error)
    const why = isAuth ? 'auth' : needsTasks(refused.data) ? 'task' : isResource ? 'resource' : undefined
    return withoutBlanks({ kind: 'server', code, message: refused.message, data: refused.data, status: refused.status, why })
  }
  const scope = scopesTogether(scopeAsked(error))
  if (scope) {
    const said = typeof error.errorDescription === 'string' ? error.errorDescription.slice(0, LONGEST_SAID) : undefined
    return withoutBlanks({ kind: 'way', status: 403, why: 'scope', scope, message: said || undefined })
  }
  const { code, data } = error || {}
  if (code === 'NOT_SUBSCRIBED') return { kind: 'server', why: 'subscription' }
  if (Object.hasOwn(UNUSABLE, code)) {
    const why = UNUSABLE[code]
    return withoutBlanks({
      kind: 'answer',
      message: String(error.message),
      data: why === 'rounds' || why === 'capability' ? data : undefined,
      why: why || undefined,
    })
  }
  /* Said to be JSON and is not, or is JSON of something else (the SDK's checker then lists every message it could have been). */
  if (error instanceof SyntaxError) return { kind: 'answer', message: error.message, why: 'content' }
  if (error && error.name === 'ZodError') return { kind: 'answer', why: 'content' }
  const status = data && typeof data.status === 'number' && data.status > 0 ? data.status : undefined
  /* The SDK's own error for a sign-in that did not go through has no status: a 401 it could not get past. */
  const why = status === 401 || (!status && isAuthError(error)) ? 'auth' : status === 403 && !saysWhy(events, 403) ? 'forbidden' : undefined
  return withoutBlanks({ kind: 'way', status, data: (status && data.text) || undefined, why })
}
const withoutBlanks = (fields) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))

/* { sampling: { tools: {} }, extensions: { x: {} } } as "sampling.tools, x". */
function capabilityNames(required) {
  if (!required || typeof required !== 'object') return []
  return Object.entries(required).flatMap(([name, value]) => {
    const inner = value && typeof value === 'object' ? Object.keys(value) : []
    if (name === 'extensions' || name === 'experimental') return inner
    return inner.length ? inner.map((part) => name + '.' + part) : [name]
  })
}
const listed = (names) => names.slice(0, MOST_SHOWN).join(', ') + (names.length > MOST_SHOWN ? ', …' : '')

function meansOf({ kind, code, status, why, ended, first }) {
  if (why === 'auth' && ended) return (first ? FIRST : ENDED)[ended] || ''
  if (why === 'scope') return ''
  if (WHY[why]) return WHY[why]
  if (kind === 'answer') return 'errAnswerMeans'
  if (MEANS[code]) return MEANS[code]
  /* A server that ended the session answers 404, with a code of its own or with no message at all. */
  if (status === 404) return 'errHttpLost'
  if (kind === 'server') return 'errOwn'
  if (!status) return ''
  return status === 403 ? 'errHttpDenied' : status === 429 || status >= 500 ? 'errHttpLater' : 'errHttp'
}

export function failureWords(failure, ui) {
  const { kind, code, data, status, why } = failure
  const hasEnded = why === 'auth' && !!failure.ended
  const title =
    why === 'scope'
      ? fillWords(ui.scopeNeeded, { v: scopeShown(failure.scope) })
      : hasEnded
        ? failure.first
          ? ui.authFirst
          : ui.authEnded
        : { server: ui.errServer, answer: ui.errAnswer }[kind] || ui.errWay
  const tags = [
    code != null ? [code, ERROR_NAMES[code]].filter(Boolean).join(' ') : '',
    EARLIER_CODES.includes(code) ? ui.errEarlier : '',
    status ? 'HTTP ' + status : '',
  ].filter(Boolean)
  const means = meansOf(failure)
  const held = why === 'scope' && typeof failure.held === 'string' && failure.held ? fillWords(ui.scopeHave, { v: scopeShown(failure.held) }) : ''
  const supported = code === -32022 && data && Array.isArray(data.supported) ? data.supported.filter((version) => typeof version === 'string') : []
  /* What a server asks for in the middle of a call is named by its method (roots/list), which is all the SDK keeps of it. */
  const asksFor = failure.why === 'capability' && data && typeof data.method === 'string' ? [data.method] : []
  const capabilities = code === -32021 && failure.why !== 'task' ? capabilityNames(data && data.requiredCapabilities) : asksFor
  const asked = code === -32042 && data && Array.isArray(data.elicitations) ? data.elicitations : []
  return {
    title,
    tags,
    means: means ? ui[means] : held,
    ...(why === 'forbidden' ? { help: 'sign-in' } : {}),
    ...(why === 'scope' || why === 'forbidden' || hasEnded ? { signIn: true } : {}),
    needs: supported.length
      ? fillWords(ui.errSpeaks, { v: listed(supported) })
      : capabilities.length
        ? fillWords(ui.errNeeds, { v: listed(capabilities) })
        : '',
    addresses: asked
      .filter((one) => one && typeof one.url === 'string')
      .slice(0, MOST_SHOWN)
      .map((one) => ({ address: addressToOpen(one.url), said: typeof one.message === 'string' ? one.message : '' })),
  }
}
