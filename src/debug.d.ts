/* Types for mcp-inspector-web/debug: the connection trace (no DOM) and the debugger that draws it. */

export const HIDE: string

export type EventLevel = 'ok' | 'fail' | 'warn' | 'info' | 'busy'
export type StepKey = 'unauth' | 'resource' | 'server' | 'register' | 'redirect' | 'return' | 'token' | 'ready'
export type StepStatus = 'ok' | 'warn' | 'fail' | 'skip' | 'none' | 'busy'
export type How = 'metadata' | 'saved' | 'given' | 'held' | 'otherIssuer' | 'otherAnswer'

/** One recorded thing, with the secrets known by then replaced. scrub() also hides one learned later. */
export interface TraceEvent {
  seq: number
  run: number
  at: number
  /** app: a message between the page and a tool's screen (MCP Apps). */
  type: 'http' | 'rpc' | 'note' | 'app'
  /** http: what the request is (revoke: any of signing out). note: start, register, redirect or return. app: error, for what went wrong inside the screen. */
  kind?: 'mcp' | 'resource' | 'server' | 'register' | 'token' | 'revoke' | 'other' | 'start' | 'redirect' | 'return' | 'error'
  method?: string
  url?: string
  /** null while waiting, 0 for no answer. */
  status?: number | null
  ok?: boolean
  ms?: number | null
  /** The sign-in this belongs to, when it happened during one. */
  flow?: number
  error?: string
  /**
   * For a request with no answer: 'cors' (the server is there), 'unreachable', 'local' (an address on this computer or a private
   * network that a public page did not reach, which the browser may have blocked), or 'mixed' (http from an https page).
   */
  reach?: 'cors' | 'unreachable' | 'local' | 'mixed'
  reqHeaders?: Record<string, string>
  /** http: the word before a hidden Authorization value (Bearer, Basic). */
  authScheme?: string
  resHeaders?: Record<string, string>
  request?: unknown
  response?: unknown
  /** http to the MCP server: the JSON-RPC messages it carried. */
  rpc?: { method: string; id?: string | number }[]
  /** rpc: which way, the message, the request that carried it, the answer. */
  dir?: 'out' | 'in'
  id?: string | number
  message?: unknown
  http?: number
  /** rpc: the seq of the answer. app: the page's answer to the screen's request. */
  reply?: number | unknown
  /** app: the ui:// address of the screen. */
  screen?: string
  /** app: the page or the person refused the request (a tool the screen may not call, a link), not the server. */
  refused?: boolean
  /**
   * app: why a link was refused, which its answer does not say. The person declined it, its address is not one that is opened, another
   * link was being asked about, links were declined too often in a row, or the screen went away before an answer.
   */
  why?: 'declined' | 'blocked' | 'asking' | 'stopped' | 'gone'
  to?: number
  params?: Record<string, string>
  /** note register: which client, or why there is none. note server, return: which name of the authorization server does not match. */
  how?: How
  /** rpc out: the page answering a request of the server's (an elicitation), not a request of its own. */
  answer?: boolean
  /** rpc out: when it was sent (performance.now()), to time the answer. */
  t0?: number
  /** note register: the client id used (a metadata document address, or a saved registration's id). */
  clientId?: string
  /** note redirect: the page did not leave for the authorization page (it waits for a press). */
  held?: boolean
  /** http: a redirect came back, which is not followed. */
  redirected?: boolean
  /** http: your page ended the request before it was answered (a time limit, a disconnect, a cancel). */
  aborted?: boolean
  /** Kept from before the trip to the authorization page (restore). */
  restored?: boolean
  /** http from the MCP server: whether its content type is one that MCP answers with. */
  isMcp?: boolean
  /** http: JSON-RPC sent to an address other than the MCP server's, left out of the log like message content. */
  content?: boolean
}

/** A trace as it is read: what debugView() and debugNotice() draw. A Trace is one, and so is what request() of an Inspector hands onTrace. */
export interface TraceView {
  readonly events: TraceEvent[]
  subscribe(fn: () => void): () => void
  /** The value with every secret hidden that has six characters or more. */
  scrub<T>(value: T): T
  /** A number that grows when there is more to hide than before: what was drawn is to be drawn again then. */
  readonly learned: number
}

export interface Trace extends TraceView {
  /** A fetch to give the SDK's transport ({ fetch: trace.fetch }). */
  fetch: typeof fetch
  /** Records what the transport sends and receives. Starts a new run. */
  tap<T extends { send: (...a: any[]) => any }>(transport: T, opts?: { signIn?: boolean; resume?: boolean }): T
  begin(opts?: { signIn?: boolean; resume?: boolean }): number
  /** Returns the events it made, one for each message. */
  sent(msg: unknown): TraceEvent[]
  received(msg: unknown): void
  /** A message between the page and a tool's screen: dir 'in' from it, 'out' to it. kind 'error': what went wrong inside it. */
  app(entry: { dir: 'in' | 'out'; method: string; id?: string | number; message?: unknown; kind?: 'error'; screen?: string }): TraceEvent
  /** The page's answer to a request of the screen's. refused: the page or the person said no, not the server. why: the reason, for a link. */
  appReply(event: TraceEvent, reply: unknown, refused?: boolean, why?: TraceEvent['why']): void
  /** held: the page did not leave (sign-in starts only from a press). */
  redirect(url: string | URL, opts?: { held?: boolean }): void
  /**
   * expected: the authorization server the page left for, when it is known. An answer that is not in its name (iss) fails the step, and what
   * it says is not recorded. always: that server says it always names itself.
   */
  returned(params: URLSearchParams, expected?: { issuer?: string; always?: boolean }): void
  clientHeld(was: string, now: string): void
  /** The metadata found at one address says its issuer is another, where the SDK stops. */
  issuerDiffers(expected: string, received: string): void
  export(): TraceEvent[]
  restore(list: TraceEvent[]): void
  clear(): void
  /** A value that is never shown, wherever it turns up, when it has six characters or more. */
  learn(secret: string): void
}

export interface Hint {
  code: string
  [k: string]: unknown
}
export interface Step {
  key: StepKey
  status: StepStatus
  events: number[]
  hint?: Hint
  how?: How
  at?: number
}
export interface Failure {
  step?: StepKey
  hint: Hint
  seq: number
}

export function createTrace(opts?: {
  url?: string
  fetch?: typeof fetch
  probe?: boolean
  max?: number
  /** The client ID of an OAuth client made beforehand, so its sign-in is told from one that registered itself. */
  givenClientId?(): string
}): Trace
export function judge(events: TraceEvent[]): {
  flow: { steps: Step[]; failed: Step | null; from: number; current: boolean } | null
  failure: Failure | null
  level(e: TraceEvent): EventLevel
  hintFor(e: TraceEvent): Hint | null
}
export function rowsOf(events: TraceEvent[]): {
  events: TraceEvent[]
  judged: ReturnType<typeof judge>
  list: TraceEvent[]
  carried: Map<number, TraceEvent[]>
  level(e: TraceEvent): EventLevel
  keep(e: TraceEvent, filter?: 'all' | 'rpc' | 'http' | 'app' | 'errors'): boolean
}
export const MODERN_REVISION: string
export const NEWEST_LEGACY_REVISION: string
export type RevisionLevel = 'current' | 'info' | 'warn'
/** 'current' (2026-07-28 or later), 'info' (2025-11-25), 'warn' (older), or null. */
export function revisionLevel(version: string | null | undefined): RevisionLevel | null
/** What the last connection settled on, read from its messages. */
export function protocolOf(events: TraceEvent[]): {
  era: 'modern' | 'legacy' | null
  version: string | null
  level: RevisionLevel | null
  /** The server/discover tried first, or null when the client did not probe. status 0 is no answer, and reach says why (see TraceEvent). */
  probe: { seq: number; ok: boolean; asked: string | null; status?: number; reach?: TraceEvent['reach']; error?: string } | null
  /** It probed, was not answered that way, and used initialize. */
  fellBack: boolean
}
export function toLog(events: TraceEvent[], opts?: { messages?: boolean }): string
export function masked<T>(value: T, names?: RegExp): T
export function maskedUrl(url: string | URL): string
export function kindOf(method: string, url: string, body?: string, mcpUrl?: string): string
export function tripStore(
  storage: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void },
  prefix: string,
): {
  save(url: string, list: TraceEvent[]): void
  take(url: string, maxAge?: number): TraceEvent[]
  drop(url: string): void
}

export interface DebugOptions {
  lang?: 'en' | 'ko'
  ui?: Record<string, unknown>
  url?: string
  /** Where "how to fix it" links go, a section id added. false shows none. */
  help?: string | false
  /** An element of the shadow tree the debugger is shown in: its styles go to that tree. Without one they go to the document. */
  root?: Element
}
export const STRINGS: { en: Record<string, unknown>; ko: Record<string, unknown> }
export function debugView(
  trace: TraceView,
  opts?: DebugOptions,
): { el: HTMLElement; show(seq: number): void; showFailure(): void; refresh(): void; setLang(lang: 'en' | 'ko'): void; destroy(): void }
export function debugNotice(
  trace: TraceView,
  opts?: DebugOptions & {
    onShow?(seq: number | null): void
    /** The notice shows only while this is true. */
    active?(): boolean
    /** What to say when the trace holds no failure. */
    fallback?(): string
    /** Why it failed, when your client alone knows (a time limit of its own passed): said in place of what the answers tell. '' for nothing. */
    reason?(): string
    /** A button to act on it, after Show in Debug. null for none. icon: a name in icons.js. text: one more sentence under the others. */
    act?(): { icon: string; words: string; press(): void; text?: string } | null
  },
): { el: HTMLElement; refresh(): void; setLang(lang: 'en' | 'ko'): void; destroy(): void }
export function failureText(failure: Failure | null, opts?: DebugOptions): { title: string; detail: string } | null
