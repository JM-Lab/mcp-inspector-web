/*
 * The calls you ran (tools, prompts, resource reads) with their answers, kept in this browser's IndexedDB so they are
 * still there after a reload. Secrets never go in: values under credential names are hidden before anything is kept.
 *   historyStore(prefix, { indexedDb, perItem, inAll }) → { add(entry), list(server, kind, item), clear(server, kind, item), forget(server), persistent(), close() }
 *     indexedDb           the IndexedDB factory to use (default this browser's), null for memory only
 *     perItem, inAll      how many calls are kept of one item, and of all (the oldest go first)
 *     add(entry)          keeps one call: { server, kind, item, fill, params, result | error | tooBig, failure, ms, at }, returns the record kept
 *                         (tooBig: true stands in for an answer over MAX_ANSWER; failure is what is known of an error, see failure.js,
 *                         and is not there in a call kept before 0.1.5)
 *     list(...)           the calls of one tool, prompt or resource on one server, newest first
 *     clear(...)          drops them      forget(server)   drops every call to that server
 *     persistent()        false when the calls are only in memory
 *   historyEntry(call, scrub) → the record as it is kept (secrets hidden, an answer too big to keep left out)
 *   valuesToRestore(fill) → what a kept call puts back in the form (hidden values left out)
 * Where IndexedDB is missing or refused (a sandboxed frame, some private windows), the calls are kept in memory instead.
 */
import { hiddenIn, maskedMessage, HIDE } from './trace.js'

const CALLS_KEPT_PER_ITEM = 50
const CALLS_KEPT_IN_ALL = 1000
/* An answer bigger than this (images, long files) is not kept: only that it came, and how long it took. */
export const MAX_ANSWER = 200000
const DB_VERSION = 1
const CALLS = 'calls'

/* The values the form held under credential names: what masking by name hid in `values`, as they were typed. */
function secretsTyped(values, masked, found = []) {
  if (values && typeof values === 'object')
    for (const name of Object.keys(values)) {
      if (masked[name] === HIDE && values[name] !== HIDE && String(values[name]) !== '') found.push(String(values[name]))
      else if (masked[name] && typeof masked[name] === 'object') secretsTyped(values[name], masked[name], found)
    }
  return found
}

const everyString = (value, change) => {
  if (typeof value === 'string') return change(value)
  if (Array.isArray(value)) return value.map((one) => everyString(one, change))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, everyString(one, change)]))
  return value
}

export function historyEntry(call, scrub = (value) => value) {
  /*
   * A name marks a secret only where it is typed. Sent, it can sit inside another value with no name on it
   * (a resource template puts {api_key} into the address, and the server echoes that address back), so it is hidden by its value too.
   */
  const secrets = secretsTyped(call.fill, maskedMessage(call.fill == null ? null : call.fill) || {})
  const without = (text, found) =>
    found.reduce((hiddenSoFar, secret) => hiddenSoFar.replaceAll(secret, HIDE).replaceAll(encodeURIComponent(secret), HIDE), text)
  const withoutSecrets = (text) => without(text, secrets)
  /* In a number or the name of a field too, but not a short one: "1" is in every other number of an answer. */
  const longSecrets = secrets.filter((secret) => secret.length >= 6)
  const hideAnywhere = (text) => without(scrub(text), longSecrets)
  const hide = (value) => everyString(hiddenIn(maskedMessage(value), hideAnywhere), withoutSecrets)
  const record = {
    server: call.server,
    kind: call.kind,
    item: call.item,
    fill: hide(call.fill == null ? null : call.fill),
    params: hide(call.params),
    ms: call.ms == null ? null : call.ms,
    at: call.at || Date.now(),
  }
  if (call.error != null) {
    record.error = withoutSecrets(scrub(String(call.error)))
    const failure = hide(call.failure)
    /* An error's data can be as long as an answer: left out then, and the message and the code stay. */
    if (failure && JSON.stringify(failure).length > MAX_ANSWER) delete failure.data
    if (failure) record.failure = failure
  } else {
    const result = hide(call.result)
    if (JSON.stringify(result === undefined ? null : result).length > MAX_ANSWER) record.tooBig = true
    else record.result = result
  }
  return record
}

/* What a kept call puts back in the form: a hidden value is left out, so its field is empty to be typed again, and ••• is never sent as if it were the value. */
export function valuesToRestore(fill) {
  if (!fill || typeof fill !== 'object') return fill
  return Object.fromEntries(Object.entries(fill).filter(([, value]) => !JSON.stringify(value === undefined ? null : value).includes(HIDE)))
}

const sameItem = (record, server, kind, item) => record.server === server && record.kind === kind && record.item === item

function memoryCalls({ perItem, inAll }) {
  let records = []
  let nextId = 1
  return {
    persistent: false,
    async add(record) {
      const kept = Object.assign({ id: nextId++ }, record)
      records.push(kept)
      const ofItem = records.filter((other) => sameItem(other, record.server, record.kind, record.item))
      const dropped = new Set(ofItem.slice(0, Math.max(0, ofItem.length - perItem)))
      records = records.filter((other) => !dropped.has(other))
      records = records.slice(Math.max(0, records.length - inAll))
      return kept
    },
    async list(server, kind, item) {
      return records.filter((record) => sameItem(record, server, kind, item)).reverse()
    },
    async clear(server, kind, item) {
      records = records.filter((record) => !sameItem(record, server, kind, item))
    },
    async forget(server) {
      records = records.filter((record) => record.server !== server)
    },
    close() {},
  }
}

const resultOf = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
const completed = (transaction) =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error || new Error('aborted'))
  })

function openDatabase(indexedDb, name) {
  return new Promise((resolve, reject) => {
    const request = indexedDb.open(name, DB_VERSION)
    request.onupgradeneeded = () => {
      const calls = request.result.createObjectStore(CALLS, { keyPath: 'id', autoIncrement: true })
      calls.createIndex('item', ['server', 'kind', 'item'])
      calls.createIndex('server', 'server')
    }
    request.onsuccess = () => {
      /* A later version of this page, open in another tab, cannot upgrade the database while this one holds it. */
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('blocked'))
  })
}

function databaseCalls(db, { perItem, inAll }) {
  const itemRange = (server, kind, item) => IDBKeyRange.only([server, kind, item])
  const dropKeys = (store, keys) => {
    for (const key of keys) store.delete(key)
  }
  return {
    persistent: true,
    async add(record) {
      const transaction = db.transaction(CALLS, 'readwrite')
      const store = transaction.objectStore(CALLS)
      const kept = Object.assign({}, record)
      store.add(kept).onsuccess = (event) => {
        kept.id = event.target.result
        /* Keys of one item come oldest first (ids only grow), so what is past the limit is at the start. */
        store.index('item').getAllKeys(itemRange(record.server, record.kind, record.item)).onsuccess = (found) => {
          const keys = found.target.result
          dropKeys(store, keys.slice(0, Math.max(0, keys.length - perItem)))
          store.count().onsuccess = (counted) => {
            const over = counted.target.result - inAll
            if (over > 0) store.getAllKeys(null, over).onsuccess = (oldest) => dropKeys(store, oldest.target.result)
          }
        }
      }
      await completed(transaction)
      return kept
    },
    async list(server, kind, item) {
      const records = await resultOf(
        db
          .transaction(CALLS)
          .objectStore(CALLS)
          .index('item')
          .getAll(itemRange(server, kind, item)),
      )
      return records.reverse()
    },
    async clear(server, kind, item) {
      const transaction = db.transaction(CALLS, 'readwrite')
      const store = transaction.objectStore(CALLS)
      store.index('item').getAllKeys(itemRange(server, kind, item)).onsuccess = (found) => dropKeys(store, found.target.result)
      await completed(transaction)
    },
    async forget(server) {
      const transaction = db.transaction(CALLS, 'readwrite')
      const store = transaction.objectStore(CALLS)
      store.index('server').getAllKeys(IDBKeyRange.only(server)).onsuccess = (found) => dropKeys(store, found.target.result)
      await completed(transaction)
    },
    close() {
      db.close()
    },
  }
}

export function historyStore(prefix, { indexedDb, perItem = CALLS_KEPT_PER_ITEM, inAll = CALLS_KEPT_IN_ALL } = {}) {
  const limits = { perItem, inAll }
  let indexedDbFactory = indexedDb
  if (indexedDbFactory === undefined) {
    try {
      indexedDbFactory = globalThis.indexedDB
    } catch (_) {
      indexedDbFactory = null
    }
  }
  /* Opened once, on the first use; a refusal (or a database another tab holds at an older version) falls back to memory. */
  let backend = null
  const openBackend = () =>
    backend ||
    (backend = (async () => {
      if (!indexedDbFactory) return memoryCalls(limits)
      try {
        return databaseCalls(await openDatabase(indexedDbFactory, prefix + '-history'), limits)
      } catch (_) {
        return memoryCalls(limits)
      }
    })())
  /* A failed write or read must never stop a call or its pane: the history is a help, not part of running the tool. */
  const quietly =
    (work, fallback) =>
    async (...args) => {
      try {
        return await work(await openBackend(), ...args)
      } catch (_) {
        return fallback
      }
    }
  return {
    add: quietly((calls, record) => calls.add(record), null),
    list: quietly((calls, server, kind, item) => calls.list(server, kind, item), []),
    clear: quietly((calls, server, kind, item) => calls.clear(server, kind, item), undefined),
    forget: quietly((calls, server) => calls.forget(server), undefined),
    persistent: async () => (await openBackend()).persistent,
    close() {
      if (backend) backend.then((calls) => calls.close()).catch(() => {})
      backend = Promise.resolve(memoryCalls(limits))
    },
  }
}
