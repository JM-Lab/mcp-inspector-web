/*
 * The calls you ran (tools, prompts, resource reads) with their answers, kept in this browser's IndexedDB so they are
 * still there after a reload. Secrets never go in: values under credential names are hidden before anything is kept, but for a
 * header value that the person unmarked.
 * A call with a value marked Secret in it (isForTab) goes with the tab instead, as that value does: into the tab's own storage.
 *   historyStore(prefix, { indexedDb, forTab, perItem, inAll }) → { add(entry), list(server, kind, item), clear(server, kind, item), forget(server), moveToTab(server, kind, item, name), persistent(), close() }
 *     indexedDb           the IndexedDB factory to use (default this browser's), null for memory only
 *     forTab              where the calls that go with the tab are: KEPT.calls of kept.js
 *     perItem, inAll      how many calls are kept of one item, and of all (the oldest go first)
 *     add(entry)          keeps one call: { server, kind, item, fill, params, result | error | tooBig, failure, ms, at }, returns the record kept
 *                         (tooBig: true stands in for an answer over MAX_ANSWER; failure is what is known of an error, see failure.js,
 *                         and is not there in a call kept before 0.1.5)
 *     list(...)           the calls of one tool, prompt or resource on one server, newest first
 *     clear(...)          drops them      forget(server)   drops every call to that server
 *     moveToTab(...)      name was marked Secret after all: the calls of that item with a value for it go with the tab from now on
 *     persistent()        false when the calls are only in memory
 *   historyEntry(call, scrub, { isPlain }) → the record as it is kept (secrets hidden, an answer too big to keep left out). scrub, isPlain: a trace's
 *   valuesToRestore(fill) → what a kept call puts back in the form (hidden values left out)
 * Where IndexedDB is missing or refused (a sandboxed frame, some private windows), the calls are kept in memory instead.
 */
import { encoded, hiddenIn, maskedMessage, orHidden, secretHider, HIDE } from './trace.js'

const CALLS_KEPT_PER_ITEM = 50
const CALLS_KEPT_IN_ALL = 1000
/* An answer bigger than this (images, long files) is not kept: only that it came, and how long it took. */
export const MAX_ANSWER = 200000
/* So much bigger that hiding what is secret in it would not bring it under that: it is not looked through first. */
const FAR_TOO_BIG = 10 * MAX_ANSWER
/* All that go with the tab together, in characters: sessionStorage has little room, and the tokens need some of it. */
const MAX_FOR_TAB = 2000000
const DB_VERSION = 1
const CALLS = 'calls'
/* What a hidden value is in a kept call: the second is what 0.1.5 and before wrote. */
const HIDDEN = [HIDE, '•••']

/* The values the form held under credential names: what masking by name hid in `values`, as they were typed. */
function secretsTyped(values, masked, found = []) {
  if (values && typeof values === 'object')
    for (const name of Object.keys(values)) {
      if (masked[name] === HIDE && values[name] !== HIDE && String(values[name]) !== '') found.push(String(values[name]))
      else if (masked[name] && typeof masked[name] === 'object') secretsTyped(values[name], masked[name], found)
    }
  return found
}

/* A short secret is hidden where it stands by itself: cat, not the start of category, and no number ("1" is in every other one of an answer). */
function shortHider(secrets) {
  if (!secrets.length) return (text) => text
  const any = secrets.map((secret) => secret.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|')
  const alone = new RegExp(`(^|[^A-Za-z0-9])(?:${any})(?![A-Za-z0-9])`, 'g')
  return (text) => text.replace(alone, '$1' + HIDE)
}

export function historyEntry(call, scrub = (value) => value, { isPlain } = {}) {
  /*
   * A name marks a secret only where it is typed. Sent, it can sit inside another value with no name on it
   * (a resource template puts {api_key} into the address, and the server echoes that address back), so it is hidden by its value too.
   */
  const fill = call.fill == null ? null : call.fill
  const secrets = secretsTyped(fill, maskedMessage(fill) || {})
  const typed = secretHider()
  typed.mark(secrets)
  const withoutShort = shortHider(secrets.filter((secret) => secret.trim() && secret.length < 6).flatMap((secret) => [secret, encoded(secret)]))
  const hideText = (text, isNumber) => (isNumber ? scrub(typed.scrub(text)) : withoutShort(scrub(typed.scrub(text))))
  const hide = (value, isShown) => maskedMessage(hiddenIn(value, hideText), isShown)
  const hideSaid = (value) => hide(value, isPlain)
  const record = {
    server: call.server,
    kind: call.kind,
    item: call.item,
    fill: hide(fill),
    params: hide(call.params),
    ms: call.ms == null ? null : call.ms,
    at: call.at || Date.now(),
    ...(call.isForTab ? { isForTab: true } : {}),
  }
  if (call.error != null) {
    record.error = hideSaid(String(call.error))
    const failure = hideSaid(call.failure)
    /* An error's data can be as long as an answer: left out then, and the message and the code stay. */
    if (failure && JSON.stringify(failure).length > MAX_ANSWER) delete failure.data
    if (failure) record.failure = failure
  } else {
    const lengthOf = (value) => orHidden(() => JSON.stringify(value === undefined ? null : value)).length
    const result = lengthOf(call.result) > FAR_TOO_BIG ? call.result : hideSaid(call.result)
    if (lengthOf(result) > MAX_ANSWER) record.tooBig = true
    else record.result = result
  }
  return record
}

/* What a kept call puts back in the form: a hidden value is left out, so its field is empty to be typed again, and what stands for it is never sent as if it were the value. */
export function valuesToRestore(fill) {
  if (!fill || typeof fill !== 'object') return fill
  const isHidden = (value) => HIDDEN.some((mark) => JSON.stringify(value === undefined ? null : value).includes(mark))
  return Object.fromEntries(Object.entries(fill).filter(([, value]) => !isHidden(value)))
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
    async drop(ids) {
      records = records.filter((record) => !ids.includes(record.id))
    },
    close() {},
  }
}

/* The calls that go with the tab. Past what fits, the oldest go first. */
function tabCalls(slot, { perItem }) {
  const read = () => {
    const records = slot.get()
    return Array.isArray(records) ? records : []
  }
  const write = (records) => {
    let length = 0
    const fitting = [...records].reverse().filter((record) => (length += JSON.stringify(record).length) <= MAX_FOR_TAB)
    slot.set(fitting.length ? fitting.reverse() : null)
  }
  const keepOnly = (isStaying) => {
    const records = read()
    const staying = records.filter(isStaying)
    if (staying.length < records.length) write(staying)
  }
  return {
    add(record) {
      const records = [...read(), record]
      const ofItem = records.filter((other) => sameItem(other, record.server, record.kind, record.item))
      const dropped = new Set(ofItem.slice(0, Math.max(0, ofItem.length - perItem)))
      write(records.filter((other) => !dropped.has(other)))
      return record
    },
    list: (server, kind, item) => read().filter((record) => sameItem(record, server, kind, item)),
    clear: (server, kind, item) => keepOnly((record) => !sameItem(record, server, kind, item)),
    forget: (server) => keepOnly((record) => record.server !== server),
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
      /* Another tab cannot upgrade or empty the database while this one holds it. */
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
    async drop(ids) {
      const transaction = db.transaction(CALLS, 'readwrite')
      dropKeys(transaction.objectStore(CALLS), ids)
      await completed(transaction)
    },
    close() {
      db.close()
    },
  }
}

export function historyStore(prefix, { indexedDb, forTab: slot, perItem = CALLS_KEPT_PER_ITEM, inAll = CALLS_KEPT_IN_ALL } = {}) {
  const limits = { perItem, inAll }
  const forTab = slot ? tabCalls(slot, limits) : null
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
  /*
   * A failed write or read must never stop a call or its pane: the history is a help, not part of running the tool.
   * The database can have been closed since it was opened, by the browser itself (Safari does) or for another tab: it is opened again, once.
   */
  const quietly =
    (work, fallback) =>
    async (...args) => {
      for (let tries = 0; tries < 2; tries++) {
        const opened = openBackend()
        const calls = await opened
        try {
          return await work(calls, ...args)
        } catch (_) {
          calls.close()
          if (backend === opened) backend = null
        }
      }
      return fallback
    }
  return {
    add: quietly((calls, record) => (forTab && record.isForTab ? forTab.add(record) : calls.add(record)), null),
    list: quietly(async (calls, server, kind, item) => {
      const records = await calls.list(server, kind, item)
      const ofTab = forTab ? forTab.list(server, kind, item) : []
      return ofTab.length ? [...records, ...ofTab].sort((first, second) => second.at - first.at).slice(0, perItem) : records
    }, []),
    clear: quietly((calls, ...where) => {
      if (forTab) forTab.clear(...where)
      return calls.clear(...where)
    }, undefined),
    forget: quietly((calls, server) => {
      if (forTab) forTab.forget(server)
      return calls.forget(server)
    }, undefined),
    moveToTab: quietly(async (calls, server, kind, item, name) => {
      const records = (await calls.list(server, kind, item)).filter((record) => record.fill && record.fill[name] !== undefined)
      if (!forTab || !records.length) return
      await calls.drop(records.map((record) => record.id))
      for (const record of records.reverse()) forTab.add({ ...record, isForTab: true })
    }, undefined),
    persistent: async () => (await openBackend()).persistent,
    close() {
      if (backend) backend.then((calls) => calls.close())
      backend = Promise.resolve(memoryCalls(limits))
    },
  }
}
