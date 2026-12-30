/** The part of a browser's Storage that is used: localStorage, sessionStorage, or a stand-in. */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  /** With key(), what owners() goes by. */
  readonly length?: number
  key?(index: number): string | null
}
/**
 * How long a thing lives: 'browser' until it is removed (localStorage), 'tab' until the tab closes (sessionStorage), 'both' in both,
 * a tab going by its own, and 'check' for texts that each go where their Secret check says.
 */
export type Life = 'browser' | 'tab' | 'both' | 'check'
export interface TableEntry {
  life: Life
  /** The name in the browser after the prefix, when it is not the name in the table. */
  key?: string
  /** A plain string, not JSON. */
  text?: boolean
  /** One for each owner, such as a server. */
  each?: boolean
  /** Of life 'check': how many places are kept of one owner, those written to last. */
  most?: number
}
export interface Slot<Value = any> {
  get(): Value | null
  /** Returns whether it is kept. null and undefined remove it. */
  set(value: Value | null | undefined): boolean
  remove(): boolean
  change(next: (value: Value | null) => Value | null | undefined): boolean
}
export interface OwnedSlot<Value = any> {
  get(owner: string): Value | null
  set(owner: string, value: Value | null | undefined): boolean
  remove(owner: string): boolean
  change(owner: string, next: (value: Value | null) => Value | null | undefined): boolean
  /** Whoever something is kept for. Empty with a storage of your own that has no length and key(). */
  owners(): string[]
}
export interface CheckedEntry {
  name: string
  text: string
  /** Marked Secret: it goes with the tab. Not marked, it stays until its owner is forgotten. */
  isSecret: boolean
}
export interface CheckedSlot {
  read(owner: string, place?: string): { texts: Record<string, string>; plain: string[] }
  keep(owner: string, place: string, entries: CheckedEntry[]): void
  keepSoon(owner: string, place: string, entries: CheckedEntry[]): void
  flush(): void
  only(owners: string[]): void
  forget(owner: string): void
}
export type SlotOf<Entry extends TableEntry> = Entry extends { life: 'check' } ? CheckedSlot : Entry extends { each: true } ? OwnedSlot : Slot
export interface OpenedStorage<Table extends Record<string, TableEntry>> {
  kept: { [Name in keyof Table]: SlotOf<Table[Name]> }
  /** All that is kept of one owner goes, in the stores joined too. */
  forget(owner: string): void
  join(store: { forget(owner: string): unknown }): void
  /** Writes what still waits for the typing to pause: for pagehide. */
  flush(): void
  /** Runs when another tab changed what outlives a tab, with its name in the table. Returns what ends it. */
  watch(run: (name: keyof Table) => void): () => void
}
export function openStorage<const Table extends Record<string, TableEntry>>(opts: {
  prefix: string
  table: Table
  local?: StorageLike
  session?: StorageLike
}): OpenedStorage<Table>
/** The storage get() returns, or one in memory for this page where the browser refuses it. */
export function storageOr(get: () => Storage | null | undefined): Storage
