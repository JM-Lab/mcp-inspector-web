/*
 * The time limits of a connection by themselves (src/timeouts.js). How a connection uses them is in conn.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changedLimits, cleanTimeouts, limitError, limitProblem, timeLimits, timeoutsOf } from '../src/timeouts.js'

const after = (ms: number, value: unknown = 'done') => new Promise((resolve) => setTimeout(() => resolve(value), ms))
const never = () => new Promise(() => {})
const limitOf = (name: string) => (error: { data: { limit: string } }) => error.data.limit === name

const DAY = 24 * 60 * 60 * 1000

test('time limits: what can be used is taken, and the usual ones stand for the rest', () => {
  const usual = { connect: 60000, request: 60000, total: 0 }
  for (const nothing of [undefined, null, {}, 'text', 7, [], [1], { other: 5 }, { connect: 0 }, { connect: 0.2 }, usual]) {
    assert.deepEqual(timeoutsOf(nothing), usual, JSON.stringify(nothing))
    assert.equal(cleanTimeouts(nothing), null, JSON.stringify(nothing))
  }
  for (const bad of [-1, NaN, Infinity, DAY + 1, '5000', null, true, {}]) {
    assert.deepEqual(timeoutsOf({ connect: bad, request: bad, total: 5000 }), { ...usual, total: 5000 }, String(bad))
    assert.equal(limitProblem('request', bad), 'bad')
  }
  assert.deepEqual(cleanTimeouts({ connect: 1500.4, request: 0, total: 0, other: 1 }), { connect: 1500, request: 0 })
  assert.deepEqual(cleanTimeouts({ connect: DAY, total: 0.2 }), { connect: DAY, total: 1 }, 'less than a millisecond is not no limit')
  assert.deepEqual([limitProblem('connect', 0), limitProblem('request', 0), limitProblem('total', DAY)], ['needed', '', ''])
  assert.deepEqual(timeoutsOf(Object.create({ total: 5 })), usual, 'only its own')
  timeoutsOf(null).total = 5
  assert.deepEqual(timeoutsOf(null), usual, 'the usual ones are nobody else to change')
})

test('time limits: which are changed, against the usual ones or those a site gave', () => {
  assert.deepEqual(changedLimits(null, null), [])
  assert.deepEqual(changedLimits({ connect: 60000, total: 5000, request: 0 }, null), ['request', 'total'])
  assert.deepEqual(changedLimits(null, { request: 180000 }), ['request'])
  assert.deepEqual(changedLimits({ request: 180000 }, { request: 180000 }), [])
})

test('time limits: work that ends in time gives its answer, and work with no limit takes its time', async () => {
  const limits = timeLimits()
  assert.equal(await limits.run({ request: 200, total: 300 }, () => after(10)), 'done')
  assert.equal(await limits.run({ request: 0, total: undefined }, () => after(30)), 'done')
  assert.equal(await limits.run({}, async () => 'at once'), 'at once')
  await assert.rejects(
    limits.run({ request: 200 }, async () => {
      throw new Error('its own')
    }),
    /its own/,
  )
})

test('time limits: the first to pass ends the run, and the work is told with the same error', async () => {
  const limits = timeLimits()
  let stop: AbortSignal | null = null
  const error = await limits
    .run({ connect: 40, total: 500 }, (signal: AbortSignal) => {
      stop = signal
      return never()
    })
    .catch((failure: unknown) => failure)
  assert.deepEqual({ ...(error as object) }, { ...limitError('connect', 40) })
  assert.equal(stop!.aborted, true)
  assert.equal(stop!.reason, error)
  assert.notEqual(limitError('connect', 1).message, limitError('total', 1).message)
  assert.doesNotMatch(limitError('request', 401).message, /401/, 'no number that could be read as a status')
})

test('time limits: what is heard starts request over and not total', async () => {
  const limits = timeLimits()
  const talk = async (_: AbortSignal, heard: () => void) => {
    for (let i = 0; i < 6; i++) {
      await after(40)
      heard()
    }
    return 'done'
  }
  assert.equal(await limits.run({ request: 250 }, talk), 'done')
  await assert.rejects(limits.run({ request: 250, total: 150 }, talk), limitOf('total'))
  await assert.rejects(
    limits.run({ request: 200 }, () => after(500)),
    limitOf('request'),
  )
})

test('time limits: nothing counts while a question is open, in every run and in one that starts then', async () => {
  const limits = timeLimits()
  const first = limits.run({ request: 200, total: 300 }, () => after(450, 'first'))
  const asked = limits.ask(() => after(400, 'answer'))
  const second = limits.run({ total: 300 }, () => after(450, 'second'))
  assert.deepEqual(await Promise.all([first, asked, second]), ['first', 'answer', 'second'])
  /* Two questions at once: until the last is answered. */
  const both = limits.run({ request: 150 }, () => after(220))
  await Promise.all([limits.ask(() => after(50)), limits.ask(() => after(200))])
  assert.equal(await both, 'done')
  /* A question that fails ends too, and total goes on from where it stopped. */
  const failing = limits.run({ total: 80 }, never)
  await assert.rejects(
    limits.ask(async () => {
      await after(150)
      throw new Error('declined')
    }),
    /declined/,
  )
  await assert.rejects(failing, limitOf('total'))
})

test('time limits: once a person has answered, request starts over in full, and total goes on from where it stopped', async () => {
  const limits = timeLimits()
  const ended: string[] = []
  const runs = ['request', 'total'].map((name) => limits.run({ [name]: 600 }, never).catch(() => ended.push(name)))
  await after(200)
  await limits.ask(() => after(50))
  const answered = performance.now()
  await Promise.all(runs)
  assert.deepEqual(ended, ['total', 'request'])
  assert.ok(performance.now() - answered > 450)
})

test('time limits: a signal of the caller ends the work with its own reason', async () => {
  const limits = timeLimits()
  const seen: unknown[] = []
  const work = (signal: AbortSignal) =>
    new Promise((_, reject) => {
      const end = () => {
        seen.push(signal.reason)
        reject(signal.reason)
      }
      if (signal.aborted) end()
      else signal.addEventListener('abort', end)
    })
  const caller = new AbortController()
  const running = limits.run({ request: 5000 }, work, caller.signal)
  caller.abort('stop')
  await assert.rejects(running, (reason: unknown) => reason === 'stop')
  await assert.rejects(limits.run({ request: 5000 }, work, caller.signal), (reason: unknown) => reason === 'stop')
  assert.deepEqual(seen, ['stop', 'stop'])
})

test('time limits: stopped, no timer is left to end anything', async () => {
  const limits = timeLimits()
  let ended = false
  limits
    .run({ request: 40, total: 60 }, never)
    .catch(() => {})
    .finally(() => {
      ended = true
    })
  limits.stop()
  await after(120)
  assert.equal(ended, false)
  /* A question answered after that starts nothing again, and one nobody answers holds up none of what comes next. */
  await limits.ask(async () => 'late')
  let answer = () => {}
  const old = limits.ask(() => new Promise<void>((resolve) => (answer = resolve)))
  limits.stop()
  await assert.rejects(limits.run({ request: 40 }, never), limitOf('request'))
  const waiting = limits.run({ total: 100 }, () => after(200))
  const current = limits.ask(() => after(150))
  answer()
  await old
  await Promise.all([current, waiting])
})

test('time limits: stopped, a connect under way ends, whatever it waits for, and is told so', async () => {
  const limits = timeLimits()
  let isTold = false
  const running = limits.run({ connect: 5000 }, (signal: AbortSignal) => {
    signal.addEventListener('abort', () => (isTold = true))
    return never()
  })
  limits.stop()
  await assert.rejects(running, /Stopped/)
  assert.equal(isTold, true)
})
