/* Types for mcp-inspector-web. */

export interface PinnedServer {
  key: string
  name: string
  url: string
  desc?: string
  icon?: string
  counts?: Record<string, number>
  examples?: { tool: string; args: Record<string, unknown>; label: string | { en?: string; ko?: string } }[]
}

/** A server of the featured list. id is its registry name; a server not in the registry leaves it out. */
export interface FeaturedServer {
  id?: string
  name?: string
  url: string
  desc?: string
  icon?: string
  web?: string
  repo?: string
  /** Opens from a browser with no auth: listed under "No auth needed". */
  open?: boolean
  /** Picked by a chip of your own with that tag. */
  tags?: string[]
}

/** A featured.json. asOf is the day it was made; it is not shown. */
export interface FeaturedList {
  asOf?: string
  servers: FeaturedServer[]
}

export type FilterName = 'known' | 'open' | 'recent'

/** A chip of your own, showing the featured servers with that tag or those registry names; or a built-in one, with another label. */
export interface FilterChip {
  key: string
  label?: string | Record<string, string>
  tag?: string
  ids?: string[]
}

export interface MountOptions {
  lang?: 'en' | 'ko'
  ui?: Record<string, string>
  /** Pinned servers, shown under Featured servers: the list, or the address of a JSON file with it (an array, or { servers: [...] }). */
  servers?: PinnedServer[] | string
  /** Which blocks show, in this order. Default ['servers', 'add', 'mine', 'recent', 'registry']. A block left out does not show. Read when it mounts. */
  layout?: import('./lib').LayoutBlock[] | string
  /** The servers behind "Well known" and "No auth needed": a URL of a featured.json, its object, or the array of servers. Default: the built-in list. false turns them off. */
  featured?: string | FeaturedList | FeaturedServer[] | false | null
  /** The registry panel's filter chips, in order: 'known', 'open', 'recent', or chips of your own. The first is pressed at the start. Default ['known', 'open', 'recent']; [] leaves search only. A string splits on spaces. */
  filters?: (FilterName | FilterChip)[] | string | null
  /** Registry API base, or false to hide the registry panel. */
  registry?: string | false | null
  storagePrefix?: string
  clientInfo?: { name: string; version: string } | null
  oauth?: { clientName?: string; clientMetadataUrl?: string | Record<string, string> | null }
  syncUrl?: boolean
  pageUrl?: string | null
  /** A folder with badges of your own: try.svg, connect.svg and to/<client id>.svg, each with its -small.svg. Default: the package's badges/ on jsDelivr. */
  badgeBase?: string | null
  /** Replaces any string of the add-to-AI-client popup. */
  addToAiUi?: Record<string, string | string[]>
  /** What your site puts on the QR card: its address and logo at the top, the accent color (one too light to scan on white gives way to the project's green), and the word in the stud of the dokkaebi bangmangi in the middle of the QR code (default MIW; '' leaves the QR plain). The logo must be on the same origin or allow CORS. */
  card?: { site?: string; logo?: string; accent?: string; mark?: string }
  /** Replaces any string of the QR card (see CARD_STRINGS in src/qr-card.js): hero, heroTo, meta, scan, and the rest. */
  cardUi?: Record<string, string>
  /** Replaces any string of the debugger (the Debug tab and the failure notice). */
  debugUi?: Record<string, unknown>
  /** The page the debugger links to for how to fix a server, with a section id added (#blocked, #headers, #sign-in, #session-id, #https, #local). false shows no link. Default: docs/cors.md of the project. */
  debugHelp?: string | false
  /** Keep one server open. On a visit with no link: the first of servers. With a featured list given, or no servers: the first server of the first chip (when it lists the featured servers), or else the first in the lists. After removing the open one: the first one left, or else that first featured server. Default true. */
  openFirst?: boolean
  /** A link (?u=, ?r=) to an address on this computer or a private network waits for a press before connecting. Default: on a public page, yes; on a page that is itself on this computer or a private network, no. true or false sets it. */
  holdPrivate?: boolean
  /** Keep the calls you run (tools, prompts, resource reads) and their answers in this browser's IndexedDB. Default true. */
  history?: boolean
  /** The frame page that opens tools' screens (MCP Apps) under their answers: the address of dist/mcp-app-frame.html as your site serves it. Without it, or false, screens are not opened and the answer says the tool has one. Serve it with `Content-Security-Policy: sandbox allow-scripts allow-forms; frame-ancestors 'self'` (README: Show what your page needs). */
  appFrame?: string | false
}

export interface Inspector {
  /** Closes every connection and empties the element. Servers kept in this browser stay. */
  destroy(): void
}

/** Light or dark goes by the page the root is on. `data-mcpi-theme="light"` or `"dark"` on the root (or on the <mcp-inspector> tag) chooses one, at any time. */
export function mount(root: HTMLElement, options?: MountOptions): Inspector
/** Registers the <mcp-inspector> element (or another tag name). Attributes: lang, page-url, badge-base, registry, featured, filters, servers, layout, app-frame, storage-prefix, sync-url, open-first, hold-private, history; el.options takes any MountOptions. */
export function defineInspector(tag?: string): void

export const STRINGS: { en: Record<string, string>; ko: Record<string, string> }

export interface QrCardServer {
  /** What the QR code opens. */
  link: string
  name?: string
  url?: string
  /** How many tools it has, shown next to its name when known. */
  tools?: number | null
  /** The AI client a connect link goes on to, named in the headline. */
  client?: string
}
export interface QrCardOptions {
  lang?: 'en' | 'ko'
  /** Replaces any string of CARD_STRINGS. */
  ui?: Record<string, string>
  card?: MountOptions['card']
  /** Where the popup goes. Default document.body. */
  root?: Element
  /** The font the card is drawn in. Default the root's. */
  font?: string
  /** true or false to override the phone or tablet check (a phone shares the picture, a computer downloads or copies it). */
  mobile?: boolean
  /** Where the words typed for a link and the last picture picked (card or QR only) are kept. Default localStorage; null keeps nothing. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
}
/** The QR card popup: the card or the QR code alone, its words to change, and Share (phone) or Download and Copy image (computer). In a frame, Open image too. */
export function openQrCard(server: QrCardServer, opts?: QrCardOptions): HTMLDialogElement
/** Draws the card (1080×1350) on a canvas. */
export function drawCard(
  canvas: HTMLCanvasElement,
  server: QrCardServer,
  look?: {
    ui?: Record<string, string>
    hero?: string
    scan?: string
    accent?: string
    site?: string
    logo?: HTMLImageElement | null
    mark?: string
    font?: string
  },
): HTMLCanvasElement
/** The QR code alone with its mark, on white (1080×1080). */
export function drawQrImage(canvas: HTMLCanvasElement, link: string, look?: { accent?: string; mark?: string; font?: string }): HTMLCanvasElement
/** The words on the card, filled in. */
export function cardText(
  server: QrCardServer,
  opts?: { ui?: Record<string, string>; hero?: string; scan?: string },
): { hero: string; meta: string; scan: string }
export const CARD_STRINGS: { en: Record<string, string>; ko: Record<string, string> }
/** A QR code at level H, as rows of booleans (true is dark), with no quiet zone. */
export function qrMatrix(text: string): boolean[][]
export const CLIENT_INFO: { name: string; version: string }

export type ConnState = 'idle' | 'connecting' | 'connected' | 'failed'
/** One connection to an MCP server, through the official SDK. */
/** The server a Conn talks to. oauthClient is an OAuth client made beforehand, and clientSecret its secret when it has one. */
export type ConnServer = {
  url: string
  name?: string
  key?: string
  headers?: Record<string, string> | null
  oauthClient?: { id: string; scope?: string; secret?: boolean } | null
  clientSecret?: string
}
export class Conn {
  constructor(server: ConnServer, hooks?: Record<string, unknown>)
  server: ConnServer
  state: ConnState
  error: string
  needAuth: boolean
  log: unknown[]
  /** Every HTTP request and JSON-RPC message of this connection (see mcp-inspector-web/debug). */
  trace: import('./debug').Trace
  client: unknown
  lastMs?: number
  /** The protocol in use once connected: 'modern' (2026-07-28) or 'legacy' (the 2025 revisions). */
  era: 'modern' | 'legacy' | null
  /** Resource addresses subscribed to. */
  subs: Set<string>
  /** Debug rows not yet looked at. */
  unseen: number
  /** Rejects with an error whose superseded is true when close() or a newer connect() overtook it; the state is then left to that one. */
  connect(opts?: { oauth?: boolean; callback?: URLSearchParams }): Promise<Record<string, unknown>>
  /** Reads the lists again (every page): tools, prompts, resources and resource templates. */
  lists(): Promise<{ tools: unknown[]; prompts: unknown[]; resources: unknown[]; templates: unknown[] }>
  send(
    method: string,
    params?: Record<string, unknown>,
    opts?: {
      signal?: AbortSignal
      onprogress?: (p: { progress: number; total?: number; message?: string }) => void
      timeout?: number
      resetTimeoutOnProgress?: boolean
    },
  ): Promise<unknown>
  close(): void
}

export { addToAiButton, openAddToAi, clientsFor, fromRegistry, defineAddToAi } from './add-to-ai.js'
export { createTrace, debugView, debugNotice } from './debug.js'
export * from './lib.js'
