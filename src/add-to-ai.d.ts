/* Types for mcp-inspector-web/add-to-ai: the Add to AI component. */

/** A server to add. Give `url`, or `id` alone to read the rest from the MCP Registry. */
export interface AddToAiServer {
  url?: string
  name?: string
  /** Its MCP Registry name, such as com.microsoft/microsoft-learn-mcp. */
  id?: string
  /** The name of the header token it needs. */
  header?: string
  /** The names of every header token it needs, when it needs more than one. */
  headerNames?: string[]
  /**
   * What goes in a header when it is not the token alone, `{ name: 'Key <token>' }`, or as the registry writes it, `Key {token}`.
   * Without one, `Authorization` gets `Bearer <token>`.
   */
  headerExamples?: Record<string, string>
  /** The token itself, `{ name: value }`, for a server you set up. Put in unless `opts.secret` is false. */
  headers?: Record<string, string>
  /** It signs in with OAuth. */
  oauth?: boolean
}

export type ClientGroup = 'agent' | 'editor' | 'app'
/** The shell the commands are written for: sh (bash, zsh) or PowerShell. */
export type Shell = 'sh' | 'powershell'
export type ClientKind = 'link' | 'command' | 'file' | 'settings'

/** How one AI client adds the server. */
export interface AiClient {
  id: string
  label: string
  group: ClientGroup
  kind: ClientKind
  /** One-click install link (kind link). */
  link?: string
  /** The config file to edit (kind link or file). */
  file?: string
  /** What to run, put in the file, or paste. */
  code: string
  /** Key of the steps text (kind settings). */
  steps?: string
  /** The app's settings page (kind settings). */
  settings?: string
  /** Key of the note shown under it, or ''. */
  note: string
  /** Where to get the client. */
  get?: string
  /** The environment variable that holds the token (Codex). */
  env?: string
  /** Where, in the client, to see that the server is connected: a command (/mcp), or the key of a string that says. */
  check?: string
  /** The link carries the server's own token. */
  secretInLink?: boolean
  /** The headers this app leaves out: it takes one header, or only Authorization. */
  dropped?: string[]
  /** Key of the note that says why, when it is not that the app takes one header. */
  droppedNote?: string
}

/** A link the page using the component offers under a client. Without a label it is the connect link. */
export interface ShareLink {
  url: string
  label?: string
  hint?: string
  /** What the share sheet says with the link, on a phone. */ sheetHint?: string
  icon?: 'plug' | 'flask' | 'copy'
}

export interface AddToAiOptions {
  /**
   * The page shares the server its own way. Share Add to AI then stands by the title (called with null: whoever gets it picks their AI app)
   * and Share Add to … by each app's name (called with that client), in place of shareLink's links and the install link.
   */
  onShare?: (client: AiClient | null) => void
  /** With onShare: why sharing is not possible yet. Its buttons then stand turned off, with this as their tooltip. */
  shareOff?: string
  /** A link your page makes for this server and client, drawn as a copy button under it in place of the install link. */
  shareLink?: (client: AiClient) => string | ShareLink | Array<string | ShareLink> | null | undefined
  lang?: 'en' | 'ko'
  /** Replaces any built-in string. */
  ui?: Record<string, string | string[]>
  /** Where the popup goes, and the tree its styles and those of the button go to when that is a shadow tree. Default document.body. */
  root?: Element
  /** The button text. */
  label?: string
  /** The button class (replaces mcpi-addto-trigger). */
  class?: string
  /** Another registry API. Default the official one. */
  registryApi?: string
  /** false leaves icons out; { clientId: url } replaces some. */
  icons?: false | Record<string, string>
  /** Overrides the phone or tablet check. */
  mobile?: boolean
  /** The shell the commands are written for at first, on any computer: sh (bash, zsh) unless given. A shell the person picks in the popup is kept and wins. */
  shell?: Shell
  /** false keeps the server's own token out of what is shown. */
  secret?: boolean
  /** The client to open on. */
  client?: string
  /** Say the server was checked and answers. */
  verified?: boolean
  /** Try that client's one-click link at once. */
  autoOpen?: boolean
  /** The server came by a link, and your page does not list it: a line says to add it only when the person knows it, and autoOpen waits for a press. */
  unlisted?: boolean
  /** Your page did not connect to the server: a line says so and to look at its address first, in place of verified's, and nothing is opened without a press. */
  untried?: boolean
}

export interface RegistryServer {
  url: string
  name: string
  id: string
  header: string
  /** Every required or secret header the registry names; header is the first. */
  headerNames: string[]
  /** What the registry says goes in a header, for those it says: `{ 'X-Key': 'Key {api_key}' }`. */
  headerExamples?: Record<string, string>
}

export const REGISTRY_API: string
export const GROUPS: ClientGroup[]
export const ICONS: Record<string, { src: string; mono?: boolean }>
export const STRINGS: { en: Record<string, string | string[]>; ko: Record<string, string | string[]> }

export function addToAiButton(server: AddToAiServer, opts?: AddToAiOptions): HTMLButtonElement
/** The popup. A Promise when the server is given by registry name alone. */
export function openAddToAi(server: AddToAiServer & { url: string }, opts?: AddToAiOptions): HTMLDialogElement
export function openAddToAi(server: AddToAiServer, opts?: AddToAiOptions): HTMLDialogElement | Promise<HTMLDialogElement>
/** Rejects when the name is not there, has no usable remote, or is not active (`err.inactive`). */
export function fromRegistry(name: string, opts?: { registryApi?: string }): Promise<RegistryServer>
export function clientsFor(server: AddToAiServer & { url: string }, opts?: { secret?: boolean; shell?: Shell }): AiClient[]
export function defineAddToAi(tag?: string): void
export function slugOf(server: AddToAiServer): string
export function worksOnPhone(client: AiClient): boolean
export function isMobileDevice(nav?: Partial<Navigator> & { userAgentData?: { mobile?: boolean } }): boolean
/** A phone or tablet with a share sheet (navigator.share). */
export function hasShareSheet(nav?: Partial<Navigator> & { userAgentData?: { mobile?: boolean } }, mobile?: boolean): boolean
/** Passes a link on through the share sheet (sheet true) or the clipboard. */
export function passOn(url: string, sheet: boolean, nav?: Partial<Navigator>): Promise<'shared' | 'copied' | 'cancelled'>
export function initialsOf(label: string): string
export function hueOf(label: string): number
export function watchOpen(missed: () => void, ms?: number, win?: Window | null): void
