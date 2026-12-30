/*
 * What a page keeps in the browser, each thing for as long as it is meant to live. A table says that once, and every read, write and
 * removal goes through here. It knows nothing of the inspector and imports nothing, so it can be used on its own.
 *
 *   const storage = openStorage({ prefix: 'app', table: {
 *     theme:  { life: 'browser', text: true },    until it is removed (localStorage)
 *     draft:  { life: 'tab' },                    until the tab closes (sessionStorage)
 *     place:  { life: 'both' },                   in both: a tab goes by its own, a new one by the last
 *     tokens: { life: 'tab', each: true },        one for each owner, such as a server or an account
 *     fields: { life: 'check', most: 50 },        what a person writes: each value where its Secret check says
 *   } })
 *
 *   storage.kept.theme     { get(), set(value), remove(), change(next) }
 *   storage.kept.tokens    the same with the owner first: get(owner), set(owner, value), ... owners(), whoever something is kept for, is for the inspector itself
 *     get        null when there is nothing, or nothing that can be read
 *     set        writes only what changed. null and undefined remove it. Returns whether it is kept
 *     change     set to next(value), in each place it is in
 *   storage.kept.fields    one text for each name, by owner and by place (a form). In one storage at a time: marked Secret in
 *                          sessionStorage, not marked in localStorage
 *     read(owner, place)            { texts: { name: text }, plain: [name] }, plain being those not marked
 *     keep(owner, place, entries)   entries: [{ name, text, isSecret }], all there is of that place. One whose mark changed moves over
 *     keepSoon(...)                 the same, once the typing pauses
 *     only(owners)                  drops what is of any other owner
 *   storage.forget(owner)  all that is kept of one owner goes, in everything with an owner and in every store joined
 *   storage.join(store)    a store of another kind, such as one in IndexedDB: { forget(owner) }
 *   storage.flush()        writes what still waits: for pagehide
 *   storage.watch(run)     run(name) when another tab changed what outlives a tab, by its name in the table. Returns what ends it
 *
 * In a table: key is the name in the browser when it is another (<prefix>:<key>, and :<owner> for each), text a plain string and not JSON,
 * most how many places are kept of one owner, those written to last.
 * local and session are the browser's own unless given. Where it refuses them, what is kept lives in memory, as long as the page.
 */

const PAUSE = 300

/**
 * A storage to use: the one get() returns, or one kept in memory for this page when the browser refuses it (cookies blocked,
 * a sandboxed frame), where even reading localStorage throws. The page then works, and keeps nothing after it.
 */
export function storageOr(get) {
  try {
    const storage = get()
    if (storage) {
      storage.length
      return storage
    }
  } catch (error) {
    /* refused */
  }
  const memory = new Map()
  return {
    get length() {
      return memory.size
    },
    key: (i) => [...memory.keys()][i] ?? null,
    getItem: (key) => (memory.has(String(key)) ? memory.get(String(key)) : null),
    setItem: (key, value) => {
      memory.set(String(key), String(value))
    },
    removeItem: (key) => {
      memory.delete(String(key))
    },
    clear: () => {
      memory.clear()
    },
  }
}

const readText = (storage, key) => {
  try {
    return storage.getItem(key)
  } catch (error) {
    return null
  }
}
/* null removes it. A storage that is full or blocked keeps nothing, and the page goes on. */
const writeText = (storage, key, text) => {
  if (readText(storage, key) === text) return true
  try {
    if (text === null) storage.removeItem(key)
    else storage.setItem(key, text)
    return true
  } catch (error) {
    return false
  }
}
const readJson = (storage, key) => {
  try {
    return JSON.parse(readText(storage, key))
  } catch (error) {
    return null
  }
}
const keysOf = (storage) => {
  try {
    return Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key) => typeof key === 'string')
  } catch (error) {
    return []
  }
}
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

function oneSlot(places, key, isText) {
  const read = (storage) => (isText ? readText(storage, key) : readJson(storage, key))
  const write = (storage, value) => writeText(storage, key, value == null ? null : isText ? String(value) : JSON.stringify(value))
  const writeAll = (valueFor) => places.map((storage) => write(storage, valueFor(storage))).every(Boolean)
  return {
    get() {
      for (const storage of places) {
        const value = read(storage)
        if (value !== null) return value
      }
      return null
    },
    set: (value) => writeAll(() => value),
    remove: () => writeAll(() => null),
    change: (next) => writeAll((storage) => next(read(storage))),
  }
}

/* { owner: { place: { name: text } } } under one key, in each of the two storages. */
function checkedSlot({ local, session, key, most }) {
  const readAll = (storage) => {
    const all = readJson(storage, key)
    return new Map(isObject(all) ? Object.entries(all).filter(([, places]) => isObject(places)) : [])
  }
  const writeAll = (storage, all) => writeText(storage, key, all.size ? JSON.stringify(Object.fromEntries(all)) : null)
  const textsIn = (storage, owner, place) => {
    const texts = new Map(Object.entries(readAll(storage).get(owner) || {})).get(place)
    return isObject(texts) ? Object.entries(texts).filter(([, text]) => typeof text === 'string') : []
  }
  function put(storage, owner, place, texts) {
    const all = readAll(storage)
    const places = new Map(Object.entries(all.get(owner) || {}))
    if (JSON.stringify(places.get(place) || {}) === JSON.stringify(texts)) return true
    /* Taken out first, so that it is the last one written to. */
    places.delete(place)
    if (Object.keys(texts).length) places.set(place, texts)
    if (places.size) all.set(owner, Object.fromEntries([...places].slice(-most)))
    else all.delete(owner)
    return writeAll(storage, all)
  }

  const waiting = new Map()
  let timer = 0
  const waitingKey = (owner, place) => JSON.stringify([owner, place])
  function keep(owner, place, entries) {
    waiting.delete(waitingKey(owner, place))
    const textsOf = (isSecret) => Object.fromEntries(entries.filter((entry) => !!entry.isSecret === isSecret).map(({ name, text }) => [name, text]))
    const [plain, secret] = [textsOf(false), textsOf(true)]
    if (put(local, owner, place, plain)) return put(session, owner, place, secret)
    /* With no room to stay, a value is at least there until the tab closes, and the one it takes the place of is gone. */
    put(local, owner, place, {})
    return put(session, owner, place, { ...plain, ...secret })
  }
  function flush() {
    clearTimeout(timer)
    for (const args of [...waiting.values()]) keep(...args)
  }
  function dropOwners(isDropped) {
    for (const [key, args] of [...waiting]) if (isDropped(args[0])) waiting.delete(key)
    for (const storage of [local, session]) {
      const all = readAll(storage)
      const dropped = [...all.keys()].filter(isDropped)
      for (const owner of dropped) all.delete(owner)
      if (dropped.length) writeAll(storage, all)
    }
  }
  return {
    read(owner, place = '') {
      flush()
      const plain = textsIn(local, owner, place)
      /* In both when another tab took the mark off: then it is the one that stays, and this tab's own is not taken for it. */
      return { texts: Object.fromEntries([...textsIn(session, owner, place), ...plain]), plain: plain.map(([name]) => name) }
    },
    keep,
    keepSoon(owner, place, entries) {
      waiting.set(waitingKey(owner, place), [owner, place, entries])
      clearTimeout(timer)
      timer = setTimeout(flush, PAUSE)
    },
    flush,
    only: (owners) => dropOwners((owner) => !owners.includes(owner)),
    forget: (forgotten) => dropOwners((owner) => owner === forgotten),
  }
}

export function openStorage({ prefix, table, local = storageOr(() => localStorage), session = storageOr(() => sessionStorage) }) {
  const PLACES = { browser: [local], tab: [session], both: [session, local] }
  const kept = {}
  const owned = []
  const flushes = []
  for (const [name, { life, key: ownKey = name, text = false, each = false, most = Infinity }] of Object.entries(table)) {
    const key = prefix + ':' + ownKey
    if (life === 'check') {
      kept[name] = checkedSlot({ local, session, key, most })
      owned.push(kept[name])
      flushes.push(kept[name].flush)
      continue
    }
    const places = PLACES[life]
    if (!places) throw new Error('No life ' + life + ' for ' + name)
    if (!each) {
      kept[name] = oneSlot(places, key, text)
      continue
    }
    const of = (owner) => oneSlot(places, key + ':' + owner, text)
    kept[name] = {
      get: (owner) => of(owner).get(),
      set: (owner, value) => of(owner).set(value),
      remove: (owner) => of(owner).remove(),
      change: (owner, next) => of(owner).change(next),
      owners: () => [...new Set(places.flatMap(keysOf))].filter((full) => full.startsWith(key + ':')).map((full) => full.slice(key.length + 1)),
    }
    owned.push({ forget: kept[name].remove })
  }
  return {
    kept,
    join(store) {
      owned.push(store)
    },
    forget(owner) {
      for (const store of owned) store.forget(owner)
    },
    flush() {
      for (const flush of flushes) flush()
    },
    watch(run) {
      const names = Object.entries(table).filter(([, { life }]) => life !== 'tab')
      const onChange = ({ key: changed, storageArea }) => {
        if (storageArea !== local) return
        for (const [name, { key = name, each }] of names) {
          const full = prefix + ':' + key
          /* No key: all of it was cleared. */
          if (changed === null || changed === full || (each && changed.startsWith(full + ':'))) run(name)
        }
      }
      addEventListener('storage', onChange)
      return () => removeEventListener('storage', onChange)
    },
  }
}
