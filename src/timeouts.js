/*
 * The time limits of a connection, measured here (conn.js). The SDK has one for a request, but looks at a total only when progress
 * comes, has none for the last step of connecting (notifications/initialized), and counts the time a person takes to answer a
 * question of the server's.
 *   USUAL_TIMEOUTS                the three limits a server has when none is set for it (server.timeouts), in milliseconds
 *     connect   until the server has answered the handshake (server/discover, or initialize and notifications/initialized), with the
 *               token request of a sign-in before it. Never 0: a server that keeps the last step waiting would hold it for ever
 *     request   with no answer and no progress. 0 is no limit
 *     total     one request, progress or not. 0 is no limit
 *               The lists read after the handshake are requests: each page has these two, and connect does not count on. The time a
 *               person takes to answer the server counts toward none
 *   cleanTimeouts(value)          of anything (storage, a site's options), the limits that can be used and are not the usual ones, or null
 *   timeoutsOf(value)             the same with the usual ones for the rest
 *   changedLimits(value, usual)   the names of the limits that are not the same in both
 *   limitProblem(name, ms)        why a limit cannot be used: 'needed' (0, where there has to be one), 'bad' (no number of milliseconds
 *                                 up to a day), or ''
 *   timeLimits() → { run, ask, stop }
 *     run(limits, work, signal)   work(signal, heard) with limits { connect?, request?, total? } in milliseconds, 0 or absent for none.
 *                                 When one passes, run rejects with its limitError and the signal work was given is aborted with it.
 *                                 heard(): something came from the server, so request starts over. signal: the caller's own, passed on.
 *     ask(question)               question() → a person's answer: until it is there no limit of any run counts, and since the
 *                                 server was heard from, request then starts over
 *     stop()                      clears every timer, and forgets a question nobody answered (the connection is closed, or made anew)
 *   limitError(limit, ms)         { code: 'REQUEST_TIMEOUT', data: { limit, timeout } }, the SDK's own code with which limit it was
 *   NO_LIMIT                      what the SDK is given in place of its own limit (0 would end a request at once)
 */
export const NO_LIMIT = 2147483647

const USUAL_TIMEOUTS = { connect: 60000, request: 60000, total: 0 }
const LONGEST_LIMIT = 24 * 60 * 60 * 1000

export function limitProblem(name, ms) {
  if (typeof ms !== 'number' || !(ms >= 0 && ms <= LONGEST_LIMIT)) return 'bad'
  return name === 'connect' && Math.round(ms) === 0 ? 'needed' : ''
}

export function timeoutsOf(value) {
  const given = value && typeof value === 'object' ? value : {}
  const limitOf = (name) => {
    if (!Object.hasOwn(given, name) || limitProblem(name, given[name])) return USUAL_TIMEOUTS[name]
    /* Less than a millisecond is one: rounded to 0 it would be no limit at all. */
    return given[name] > 0 ? Math.max(1, Math.round(given[name])) : 0
  }
  return Object.fromEntries(Object.keys(USUAL_TIMEOUTS).map((name) => [name, limitOf(name)]))
}

export function changedLimits(value, usual) {
  const [mine, theirs] = [timeoutsOf(value), timeoutsOf(usual)]
  return Object.keys(USUAL_TIMEOUTS).filter((name) => mine[name] !== theirs[name])
}

export function cleanTimeouts(value) {
  const limits = timeoutsOf(value)
  const changed = changedLimits(limits, null)
  return changed.length ? Object.fromEntries(changed.map((name) => [name, limits[name]])) : null
}

const MESSAGES = { connect: 'Connecting timed out', request: 'Request timed out', total: 'Request took too long in all' }
export const limitError = (limit, ms) => Object.assign(new Error(MESSAGES[limit]), { code: 'REQUEST_TIMEOUT', data: { limit, timeout: ms } })

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

function countdown(ms, onEnd) {
  let left = ms
  let since = 0
  let timer = null
  const pause = () => {
    if (timer === null) return
    clearTimeout(timer)
    timer = null
    left -= now() - since
  }
  const go = () => {
    if (timer !== null) return
    since = now()
    timer = setTimeout(onEnd, Math.min(Math.max(left, 0), NO_LIMIT))
  }
  const refill = () => {
    const running = timer !== null
    pause()
    left = ms
    if (running) go()
  }
  return { pause, go, refill }
}

export function timeLimits() {
  /* The countdowns of each run under way, by limit. */
  const running = new Map()
  let questions = new Set()

  async function run(limits, work, signal) {
    const own = new AbortController()
    if (signal && signal.aborted) own.abort(signal.reason)
    else if (signal) signal.addEventListener('abort', () => own.abort(signal.reason), { once: true })
    let passed
    const limit = new Promise((_, reject) => {
      passed = reject
    })
    const timers = {}
    for (const name of Object.keys(MESSAGES))
      if (limits[name] > 0)
        timers[name] = countdown(limits[name], () => {
          const error = limitError(name, limits[name])
          passed(error)
          own.abort(error)
        })
    running.set(timers, () => {
      passed(new Error('Stopped'))
      own.abort()
    })
    if (!questions.size) for (const timer of Object.values(timers)) timer.go()
    const heard = () => {
      if (timers.request) timers.request.refill()
    }
    try {
      return await Promise.race([work(own.signal, heard), limit])
    } finally {
      running.delete(timers)
      for (const timer of Object.values(timers)) timer.pause()
    }
  }

  const every = (action) => {
    for (const timers of running.keys()) for (const timer of Object.values(timers)) timer[action]()
  }
  async function ask(question) {
    const open = questions
    const asked = {}
    open.add(asked)
    every('pause')
    try {
      return await question()
    } finally {
      open.delete(asked)
      if (open === questions && !open.size) {
        for (const timers of running.keys()) if (timers.request) timers.request.refill()
        every('go')
      }
    }
  }

  function stop() {
    every('pause')
    /* A connect may wait for something that is told of no end (the sign-in of the SDK), and what waits for the connect would with it. */
    for (const [timers, end] of running) if (timers.connect) end()
    running.clear()
    questions = new Set()
  }

  return { run, ask, stop }
}
