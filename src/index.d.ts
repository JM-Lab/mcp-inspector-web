/* Types for mcp-inspector-web. */

/** Time limits in milliseconds, up to a day. One left out is the usual one, and 0 is no limit, except for connect, which always has one. */
export interface ServerTimeouts {
  /** From starting to connect to the end of the handshake. Default 60000. */
  connect?: number
  /** With no answer to a request. Progress from the server starts it over; for Conn.send(), when it is given onprogress and resetTimeoutOnProgress. Default 60000. */
  request?: number
  /** For a whole request, progress or not. Default 0. */
  total?: number
}

export interface PinnedServer {
  key: string
  name: string
  url: string
  desc?: string
  icon?: string
  counts?: Record<string, number>
  examples?: { tool: string; args: Record<string, unknown>; label: string | { en?: string; ko?: string } }[]
  /** How long to wait for this server, where the usual limits do not fit it. What a person changes of it on the page is kept in their browser and used in place of yours, until they press Back to defaults. */
  timeouts?: ServerTimeouts | null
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
  layout?: import('./lib.js').LayoutBlock[] | string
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
/** What connect() rejects with: an error of the SDK's or the browser's. */
export type ConnFailure = Error & {
  /**
   * 'REQUEST_TIMEOUT': one of the server's timeouts passed. 'STREAM_ENDED': the stream an answer was to come on ended with none in it, which
   * send() rejects with too. 'NOT_SUBSCRIBED' is of send(): a 2026-07-28 server left the resource out of the subscription.
   */
  code?: string | number
  /** REQUEST_TIMEOUT: which limit it was and how many milliseconds. 'request' and 'total' are of a list read after the handshake. */
  data?: { limit?: 'connect' | 'request' | 'total'; timeout?: number; [name: string]: unknown }
}
/** The server a Conn talks to. oauthClient is an OAuth client made beforehand, and clientSecret its secret when it has one. */
export type ConnServer = {
  url: string
  name?: string
  key?: string
  headers?: Record<string, string> | null
  oauthClient?: { id: string; scope?: string; secret?: boolean } | null
  clientSecret?: string
  timeouts?: ServerTimeouts | null
}
/** Items a server lists that are not as the MCP specification has them (resources: templates too). */
export interface LeftOut {
  count: number
  first: { name: string; at: string; why: string }
}

/** One connection to an MCP server, through the official SDK. */
export class Conn {
  constructor(server: ConnServer, hooks?: Record<string, unknown>)
  server: ConnServer
  state: ConnState
  /** Why the last connect() failed, as hooks.explain words it; '' when it did not. */
  error: string
  /** The error itself, null when it did not fail. */
  failure: ConnFailure | null
  needAuth: boolean
  /** The OAuth scope the last connect() was given to ask a sign-in for, '' when it was given none. */
  asksScope: string
  /** Whether the requests go out in the name of an OAuth sign-in, or for one. */
  signsIn: boolean
  /** The WWW-Authenticate header with which the server last refused a request for its sign-in after connecting, '' for none. */
  refusal: string
  log: unknown[]
  /** Every HTTP request and JSON-RPC message of this connection (see mcp-inspector-web/debug). */
  trace: import('./debug.js').Trace
  client: unknown
  /** What the requests of this connection go through: recorded in trace, and with the server's header tokens where they belong. */
  readonly fetch: typeof fetch
  lastMs?: number
  /** The protocol in use once connected: 'modern' (2026-07-28) or 'legacy' (the 2025 revisions). */
  era: 'modern' | 'legacy' | null
  /** The session ID a server of the 2025 revisions gave this connection, '' for none. It stays after disconnect(), until the next connect(). */
  sessionId: string
  /**
   * The stream that list changes come on, as the time of each (Date.now()), null for what has not happened: asked for, opened by the server, the
   * last notice, ended. A stream that says nothing cannot be told from one whose other end is gone.
   */
  stream: { asked: number | null; opened: number | null; last: number | null; ended: number | null }
  /** Ended with disconnect(), and not connected again since. */
  disconnected: boolean
  /** The tools as last listed. */
  tools: unknown[]
  /** Resource addresses subscribed to. */
  subs: Set<string>
  /** Addresses of the resources whose subscription ended by itself on this connection: no notice of a change comes for them any more. */
  endedSubs: Set<string>
  /** Debug rows not yet looked at. */
  unseen: number
  /** server.timeouts as the last connect() read them, with the usual ones for the rest. */
  timeouts: Required<ServerTimeouts>
  /**
   * The handshake, for which timeouts.connect is the limit, then the lists, each page with the limits of a request.
   * Rejects with a ConnFailure, kept in failure.
   * Rejects with an error whose superseded is true when close() or a newer connect() overtook it; the state is then left to that one.
   * Resolves to { info, tools, prompts, resources, templates, leftOut, unread }, the lists as lists() has them. info has serverInfo, instructions,
   * capabilities, protocolVersion and era, supportedVersions as the server named them (only when it did), clientCapabilities (what the server was told this client can do), and
   * connectedAt with connectMs: when the handshake was done, and how many milliseconds it took.
   * opts.scope is the OAuth scope a sign-in started by this connect asks for, in place of the one the server or its client names.
   * opts.anew, with opts.oauth, is a sign-in for one who is signed in: it goes on to the authorization server also where this server lets
   * anybody connect.
   */
  connect(opts?: { oauth?: boolean; callback?: URLSearchParams; scope?: string; anew?: boolean }): Promise<Record<string, unknown>>
  /**
   * Reads the lists again (every page): tools, prompts, resources and resource templates. An item that is not as the MCP specification has it
   * is left out, and counted in leftOut with the first of them: what is wrong stands at `at`, and why is '' when it is missing.
   * Prompts or resources that cannot be listed do not fail the rest: unread says why, and the ones read before stay. It rejects when the
   * tools cannot be listed, and when the server wants a sign-in for one of the lists.
   */
  lists(): Promise<{
    tools: unknown[]
    prompts: unknown[]
    resources: unknown[]
    templates: unknown[]
    leftOut: Record<'tools' | 'prompts' | 'resources', LeftOut | null>
    unread: { prompts?: string; resources?: string }
  }>
  /**
   * One request, answered with its result. A tool's result is handed over as it came: whether its structuredContent fits the outputSchema of the
   * tool is for whoever shows it to check. On a 2026-07-28 connection a tools/call also carries the Mcp-Param-* headers the tool asks for
   * (x-mcp-header in its schema, as last listed). When a browser stops the call because the server does not allow them (CORS), it rejects with
   * { code: 'HEADER_BLOCKED', headers: 'Mcp-Param-City' }.
   */
  send(
    method: string,
    params?: Record<string, unknown>,
    opts?: {
      signal?: AbortSignal
      onprogress?: (p: { progress: number; total?: number; message?: string }) => void
      /** Milliseconds with no answer before the request is stopped; 0 for no limit. Default: timeouts.request (60 seconds). */
      timeout?: number
      /** Milliseconds for the whole request, progress or not. Default: timeouts.total (no limit). */
      maxTotalTimeout?: number
      /** Progress starts the first of the two over. */
      resetTimeoutOnProgress?: boolean
    },
  ): Promise<unknown>
  close(): void
  /** As close(), and a session of the 2025 revisions is given back to the server (DELETE). */
  disconnect(): void
}

export { addToAiButton, openAddToAi, clientsFor, fromRegistry, defineAddToAi } from './add-to-ai.js'
export { createTrace, debugView, debugNotice } from './debug.js'
export * from './lib.js'
