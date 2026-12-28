/* Types for mcp-inspector-web/lib: logic with no UI. */

export interface Card {
  url: string
  name: string
  desc: string
  icon: string
  id?: string
  web?: string
  hint?: string
  hintValue?: string
  /** Every header the registry marks required or secret: its example value, what it says of it, and whether it is required. hint and hintValue are the first. */
  needs?: Need[]
  /** The source repository, https only. */
  repo?: string
  open?: boolean
}
export interface Need {
  name: string
  example: string
  note: string
  required: boolean
}
export interface Storage2 {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
  removeItem?(k: string): void
}

export const STORE_PREFIX: string
export const CAP: number
export const REG_FIRST: number
export const REGISTRY: string
export const FILTERS: string[]
export type LayoutBlock = 'servers' | 'add' | 'mine' | 'recent' | 'registry'
/** The blocks shown when options.layout is not given, in order. */
export const LAYOUT: LayoutBlock[]
/** The blocks to show, in order, from an array or a string split by spaces or commas. Unknown names and repeats are dropped. */
export function layoutOf(value?: LayoutBlock[] | string | null, opts?: { registry?: boolean }): LayoutBlock[]
/** Pinned servers from an array or { servers: [...] }: those with an http(s) address, each with a key and a name. */
export function pinnedServers(json: unknown): { key: string; name: string; url: string; [field: string]: unknown }[]
export function storeKeys(prefix?: string): { v2: string; v1: string; headers: string; secrets: string; opened: string }
export interface OAuthClient {
  id: string
  scope: string
  /** It needs a client secret, which each person types in. */
  secret: boolean
}
/** An OAuth client made beforehand, cleaned: null when there is no usable client ID. */
export function oauthClientOf(client: unknown): OAuthClient | null
export function hostOf(url: string): string
/** An address on this computer or a private network (localhost, 10.x, 192.168.x, .local, …). */
export function isPrivateAddress(url: string): boolean
/** An address on this computer alone (localhost, 127.x, 0.0.0.0, ::1), which opens on whoever else's own computer. */
export function isLoopbackAddress(url: string): boolean
export function cleanUrl(text: string): string | null
/** A server's address: cleanUrl without what follows #. */
export function serverUrl(text: string): string | null
/** The address line of each card: the host, and the path too where cards share a host. */
export function hostLines(urls: string[]): string[]
export function pickRemote(sv: object, opts?: { http?: boolean; listed?: { url: string; open?: boolean } | null }): { url: string; headers?: object[] } | null
export function isActive(entry: object): boolean
export function registryCard(
  sv: object,
  opts?: { http?: boolean; listed?: { url: string; open?: boolean } | null },
): (Card & { id: string; hint: string; web: string }) | null
/** The website and repository as links: https only, the repository left out when it is the same address. */
export function serverLinks(s: { web?: string; repo?: string }): { web: string; repo: string }
export function repositoryOf(repository?: { url?: string; subfolder?: string } | null): string
export function repositoryIcon(url: string): 'github' | 'gitlab' | 'code'
/** A header name as HTTP allows it. */
export const HEADER_NAME: RegExp
/** Every header a server is to send, by name, once each: those with values, those named by a link or a save, and those the registry names. */
export function headerNamesOf(s: {
  headers?: Record<string, string> | null
  authHeaders?: string[]
  authHeader?: string
  needs?: Need[]
  hint?: string
}): string[]
/** What the registry says about one header of a server, or null. */
export function needOf(s: { needs?: Need[]; hint?: string; hintValue?: string }, name: string): Need | null
export function registryCards(list: object[], max?: number): Card[]
export function iconCandidates(s: { url: string; icon?: string; web?: string }): string[]
export function pushFront<T extends { url: string }>(list: T[], item: T, cap?: number): T[]
export function filled<T extends object>(obj: T | null | undefined): Partial<T>
export function without<T extends { url: string }>(list: T[] | null | undefined, url: string): T[]
/** `session`: where header values marked Secret are kept (sessionStorage). `moved`: a value was found in the lists, from an earlier version; save again to take it out. */
export function loadStore(storage: Storage2, prefix?: string, session?: Storage2): { mine: object[]; recent: object[]; opened?: object[]; moved?: boolean }
/**
 * Header values and client secrets go to `session` only (not kept at all without it); `storage` gets the headers' names, and the values of
 * those a server names in `plainHeaders`, which are not marked Secret.
 */
export function saveStore(storage: Storage2, state: { mine: object[]; recent: object[]; opened?: object[] }, prefix?: string, session?: Storage2): void
export function countsText(n: Record<string, number> | null | undefined): string
export interface FilterChip {
  key: string
  label?: string | Record<string, string>
  tag?: string
  ids?: string[]
}
export function filtersOf(value: unknown, opts?: { featured?: boolean }): FilterChip[]
export function chipLabel(label: unknown, lang: string, fallback: string): string
export function featuredServers(featured: unknown): (Card & { id?: string; open?: boolean; tags?: string[] })[]
export function featuredFor(filter: string | FilterChip | null | undefined, featured: unknown): (Card & { id?: string; open?: boolean; tags?: string[] })[]
/** What to say about a negotiated protocol revision: 'current' (2026-07-28+), 'info' (2025-11-25), 'warn' (older, with what this inspector uses that it lacks). */
export function revisionNote(version: string | null | undefined): {
  level: 'current' | 'info' | 'warn' | null
  missing: ('elicitation' | 'titles' | 'annotations' | 'completions')[]
}
export function isAuthError(e: unknown): boolean
export function isNetError(e: unknown): boolean
export function kindOf(prop: object): string
export function parseValue(kind: string, raw: string, prop?: object): unknown
/** A storage to use: the one get() returns, or one kept in memory for this page when the browser refuses it. */
export function storageOr(get: () => Storage | null | undefined): Storage
/** The values a property can take, when it is a choice: enum, or anyOf / oneOf of constants. */
export function choicesOf(schema: object | null | undefined): unknown[] | null
export function missingRequired(schema: object, values: Record<string, unknown>): string[]
export function clientMetadataFor(setting: string | Record<string, string> | null | undefined, origin: string): string | undefined
export function partsOf(result: object): object[] | null
/** Words with their places filled: {name} becomes values.name, and a place with no value stays as written. */
export function fillWords(text: string, values: Record<string, unknown>): string
/** The code of the error when a client made beforehand is asked for by another authorization server than the one it was first used with: { code, was, now }. */
export const CLIENT_MOVED: 'CLIENT_MOVED'
/** The code of the error when the page does not leave for the authorization address a server names: { code, why: 'scheme' | 'named' | 'http' | 'private', address }. */
export const SIGN_IN_ADDRESS: 'SIGN_IN_ADDRESS'
export function explainError(e: unknown, oauth: boolean, ui: Record<string, string>): string
/** The JSON-RPC error the server sent, also out of the HTTP error the SDK wraps it in (then with its status), or null when the error is something else. */
export function serverErrorOf(e: unknown): { code: number; message: string; data?: unknown; status?: number } | null
/**
 * An address a server or a tool's screen asks to open, split so its host stands out. named: a name before @, which looks like a site and is not one.
 * punycode: the host has letters from outside a to z (xn--), which can look like another site's name.
 * Openable is https, and http on this computer alone (localhost, *.localhost, 127.x, [::1]).
 */
export function addressToOpen(url: string): {
  href: string
  openable: boolean
  before: string
  host: string
  after: string
  named: boolean
  punycode: boolean
}
/** Whether a field name looks like a password, token or key: for a warning only, never to hide or block. */
export function looksLikeCredential(name: string): boolean
