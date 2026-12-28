/*
 * As much of IndexedDB as src/history.js uses, in memory, for the tests that run in Node: with it every way a database can fail is
 * played at will. That the real one does the same is tested in Chrome (browser-history.test.ts, browser-tabs.test.ts).
 *   const indexedDb = databases()
 *   indexedDb.records()        what is in the store, by id
 *   indexedDb.fails            'open' | 'blocked' | 'read' | 'write' | 'abort' | '' : what goes wrong from now on
 *   indexedDb.askToClose()     another tab upgrades or deletes the database
 *   indexedDb.closeAll()       the browser closes it by itself
 *   indexedDb.opened           how many times it was opened
 *   indexedDb.held()           how many connections to it are open
 */
type Id = number
type Stored = Record<string, unknown> & { id: Id }
type Handler = ((event: { target: Request }) => void) | null
type Request = { result: any; error: Error | null; onsuccess: Handler; onerror: Handler }

const request = (): Request => ({ result: undefined, error: null, onsuccess: null, onerror: null })
const same = (first: unknown, second: unknown) => JSON.stringify(first) === JSON.stringify(second)

const refuse = (why: string) => {
  throw new Error(why)
}

export function databases() {
  const stored = new Map<Id, Stored>()
  let lastId = 0
  let isMade = false
  let givesIds = false
  const connections = new Set<{ isClosed: boolean; onversionchange: (() => void) | null }>()

  function open(name: string, version: number) {
    const opening: any = Object.assign(request(), { onupgradeneeded: null, onblocked: null })
    queueMicrotask(() => {
      indexedDb.opened++
      indexedDb.names.push(name + ' ' + version)
      if (indexedDb.fails === 'open') return Object.assign(opening, { error: new Error('refused') }).onerror()
      if (indexedDb.fails === 'blocked') return opening.onblocked()
      opening.result = connection()
      if (!isMade) opening.onupgradeneeded()
      isMade = true
      opening.onsuccess()
    })
    return opening
  }

  const indexes: Record<string, string | string[]> = {}
  function connection() {
    const db = {
      isClosed: false,
      onversionchange: null as (() => void) | null,
      close: () => void (db.isClosed = true),
      createObjectStore: (_name: string, options: { autoIncrement?: boolean }) => (
        (givesIds = !!options.autoIncrement),
        { createIndex: (name: string, path: string | string[]) => void (indexes[name] = path) }
      ),
      transaction() {
        if (db.isClosed) throw Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' })
        return transaction()
      },
    }
    connections.add(db)
    return db
  }

  /* Its requests are answered one after another, and it is complete once none is left. */
  function transaction() {
    const waiting: (() => void)[] = []
    const change: any = { error: null, oncomplete: null, onerror: null, onabort: null }
    const before = new Map(stored)
    const undo = () => {
      stored.clear()
      for (const [id, record] of before) stored.set(id, record)
    }
    const ask = (isWrite: boolean, answer: () => unknown) => {
      const asked = request()
      waiting.push(() => {
        const fails = indexedDb.fails === (isWrite ? 'write' : 'read')
        if (fails) asked.error = change.error = new Error('failed')
        else asked.result = answer()
        const tell = fails ? asked.onerror : asked.onsuccess
        if (tell) tell({ target: asked })
      })
      return asked
    }
    const next = () => {
      const run = waiting.shift()
      if (run) run()
      if (indexedDb.fails === 'abort') return (undo(), change.onabort?.())
      if (change.error) return (undo(), change.onerror?.())
      if (waiting.length) queueMicrotask(next)
      else change.oncomplete?.()
    }
    queueMicrotask(next)
    const found = (index: string, range: unknown) => {
      const path = indexes[index]
      const valueOf = (record: Stored) => (Array.isArray(path) ? path.map((name) => record[name]) : record[path])
      return [...stored.values()].filter((record) => same(valueOf(record), range))
    }
    change.objectStore = () => ({
      add: (record: Record<string, unknown>) => ask(true, () => (givesIds || refuse('no key'), stored.set(++lastId, { ...record, id: lastId }), lastId)),
      delete: (id: Id) => ask(true, () => void stored.delete(id)),
      count: () => ask(false, () => stored.size),
      getAllKeys: (_range: null, most: number) => ask(false, () => [...stored.keys()].slice(0, most || undefined)),
      index: (name: string) => ({
        getAll: (range: unknown) => ask(false, () => found(name, range)),
        getAllKeys: (range: unknown) => ask(false, () => found(name, range).map((record) => record.id)),
      }),
    })
    return change
  }

  const indexedDb = {
    open,
    fails: '' as '' | 'open' | 'blocked' | 'read' | 'write' | 'abort',
    opened: 0,
    names: [] as string[],
    records: () => [...stored.values()],
    held: () => [...connections].filter((db) => !db.isClosed).length,
    askToClose: () => connections.forEach((db) => db.onversionchange?.()),
    closeAll: () => connections.forEach((db) => (db.isClosed = true)),
  }
  return indexedDb
}
/* What a page has as IDBKeyRange. Here a range is the one key it is for. */
export const KeyRange = { only: (key: unknown) => key }
