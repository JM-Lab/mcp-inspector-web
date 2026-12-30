/*
 * A local MCP server for the tests, made with the official server SDK: tools, a prompt with completion, a resource,
 * elicitation, progress and list_changed, plus a small OAuth authorization server. No outside network.
 *   startMcpServer({ cors, host, fixtures, route }) → { base, loopback, oauth, close() }
 * cors: true answers browsers from any origin (and exposes Mcp-Session-Id), for the page test in a real browser.
 * host: the name in base (default 127.0.0.1). The page test gives a name its browser sends here, so the server is not on
 * localhost to the page, which shares no link to localhost; loopback is the same server by 127.0.0.1.
 * fixtures, route: what one test file adds for itself, with no change to this file (see McpFixture and Route).
 * `/hidden-session-mcp` leaves Mcp-Session-Id out of what it exposes, and `/hidden-mcp` does the same behind a sign-in.
 *
 * The same tools are served the ways a server can speak the protocol:
 *   /mcp (and any other path)   the 2025 way only: initialize, a session, 2025-11-25
 *   /modern-mcp                 2026-07-28 only: server/discover, no initialize, no session
 *   /both-mcp                   both: 2026-07-28 to a client that asks, the 2025 way (stateless) to one that does not
 *   /rev-2025-06-18-mcp, /rev-2025-03-26-mcp   the 2025 way, at that older revision only
 *   /rich-mcp                   the 2025 way, plus a resource template and resource subscriptions
 *   /subscribe-modern-mcp       2026-07-28, and it says it takes resource subscriptions: a listen stream for one stays open. On
 *                               /modern-mcp, which does not say so, the server ends such a stream at once
 *   /visit-mcp, /visit-modern-mcp   plus tools that ask to open an address, or for a secret in a form (the 2025 way, 2026-07-28)
 *   /slow-mcp                   the 2025 way, each POST answered 800 ms late
 *   /sample-mcp, /sample-modern-mcp   plus tools that ask for a model's reply (sampling): ask_model answers with what came back,
 *                               ask_model_withdrawn asks and takes the request back after `later` milliseconds (the 2025 way only)
 *   a path in fixtures          what the test file gave for it (test/browser-apps.test.ts serves its tools with a screen so)
 */
import http from 'node:http'
import {
  McpServer,
  ResourceTemplate,
  WebStandardStreamableHTTPServerTransport,
  completable,
  createMcpHandler,
  inputRequired,
} from '@modelcontextprotocol/server'
import type { ServerNotifier } from '@modelcontextprotocol/server'
import { z } from 'zod/v4'

/*
 * What a test file serves on a path of its own: startMcpServer({ fixtures: { '/notes-mcp': { add } } }).
 * add registers its tools, prompts and resources on the server made for that path, ahead of the ones every path has (echo,
 * wipe, ask_name, slow, add_tool, greet, test://clock), so they come first in the lists. A capability it needs goes in with
 * mcpServer.server.registerCapabilities().
 * way: 'session' (the default) is the 2025 way, 'modern' is 2026-07-28 only, 'both' answers a 2025 client too (stateless).
 * notify is given on 'modern' and 'both', where a server is made for each request: nothing kept on that server is there
 * for the next one, and a change is told to whoever listens by notify (toolsChanged(), resourceUpdated(uri), ...). With a
 * session there is none, and the server tells its own client (mcpServer.sendToolListChanged(), ...).
 */
export type McpFixture = { add: (mcpServer: McpServer, notify?: ServerNotifier) => void; way?: 'session' | 'modern' | 'both' }
/*
 * An HTTP path of a test file's own, asked before the server's own paths: it answers and says true, or says false and the
 * request goes on. On the MCP server with cors, the CORS headers are set by then and a preflight is already answered.
 */
export type Route = (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => boolean | Promise<boolean>

let visits = 0
/* A visit told to wait (held) is done when the test says so, whichever of the two comes first: no step then races a timer. */
const heldVisits: (() => void)[] = []
let visitsFinishedAhead = 0
const visitFinished = () =>
  new Promise<void>((resolve) => {
    if (visitsFinishedAhead) {
      visitsFinishedAhead--
      resolve()
    } else heldVisits.push(resolve)
  })
const finishVisit = () => {
  const waiting = heldVisits.shift()
  if (waiting) waiting()
  else visitsFinishedAhead++
}
const SILENT_WAV = silentWav()

/* A tenth of a second of silence: 8-bit mono at 8 kHz. */
function silentWav() {
  const samples = 800
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + samples, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(8000, 24)
  header.writeUInt32LE(8000, 28)
  header.writeUInt16LE(1, 32)
  header.writeUInt16LE(8, 34)
  header.write('data', 36)
  header.writeUInt32LE(samples, 40)
  return Buffer.concat([header, Buffer.alloc(samples, 128)]).toString('base64')
}
/* What ask_model sends: a conversation with an image part, a system prompt, and the model preferences a client may follow. */
export const SAMPLE_REQUEST = {
  messages: [
    { role: 'user', content: { type: 'text', text: 'Sum up this issue in one sentence: the dashboard is blank after sign-in.' } },
    { role: 'assistant', content: { type: 'text', text: 'Which browser?' } },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Safari 18' },
        { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
      ],
    },
  ],
  systemPrompt: 'You write one-line summaries of bug reports.',
  maxTokens: 200,
  temperature: 0.2,
  stopSequences: ['\n\n'],
  modelPreferences: { hints: [{ name: 'claude-sonnet' }], intelligencePriority: 0.8, speedPriority: 0.5, costPriority: 0.3 },
  includeContext: 'thisServer',
}
/* Tools that ask the client for a model's reply. ask_model is written once for both ways, as ask_name is. */
function addSamplingTools(mcpServer: McpServer, modern: boolean) {
  mcpServer.registerTool('ask_model', { description: 'sampling', inputSchema: z.object({}) }, async (_, ctx) => {
    const reply = ctx.mcpReq.inputResponses && ctx.mcpReq.inputResponses.reply
    if (!reply) return inputRequired({ inputRequests: { reply: inputRequired.createMessage(SAMPLE_REQUEST as never) } })
    return { content: [{ type: 'text', text: JSON.stringify(reply) }] }
  })
  if (modern) return
  mcpServer.registerTool(
    'ask_model_withdrawn',
    { description: 'sampling the server takes back', inputSchema: z.object({ later: z.number().optional() }) },
    async ({ later }, ctx) => {
      const withdraw = new AbortController()
      const timer = setTimeout(() => withdraw.abort(), later || 0)
      try {
        const reply = await ctx.mcpReq.requestSampling(
          { messages: [{ role: 'user', content: { type: 'text', text: 'Still there?' } }], maxTokens: 10 },
          { signal: AbortSignal.any([withdraw.signal, ctx.mcpReq.signal]) },
        )
        return { content: [{ type: 'text', text: JSON.stringify(reply) }] }
      } catch {
        return { content: [{ type: 'text', text: 'withdrawn' }] }
      } finally {
        clearTimeout(timer)
      }
    },
  )
}
/*
 * Tools that ask a person to open an address (URL mode). visit: url is the address, finish says the server is done that many
 * milliseconds after the answer (or, with early, while the question is still open). secrets: a form that asks for them.
 */
function addAddressTools(mcpServer: McpServer, modern: boolean) {
  mcpServer.registerTool(
    'visit',
    {
      description: 'url elicitation',
      inputSchema: z.object({ url: z.string().optional(), finish: z.number().optional(), early: z.boolean().optional(), held: z.boolean().optional() }),
    },
    async ({ url, finish, early, held }, ctx) => {
      const message = 'Confirm on the page.'
      const address = url || 'https://pay.example.com/connect?session=1'
      if (modern) {
        const given = ctx.mcpReq.inputResponses && ctx.mcpReq.inputResponses.visit
        if (!given) return inputRequired({ inputRequests: { visit: inputRequired.elicitUrl({ message, url: address }) } })
        return { content: [{ type: 'text', text: JSON.stringify(given) }] }
      }
      const elicitationId = 'visit-' + ++visits
      const sayDone = mcpServer.server.createElicitationCompletionNotifier(elicitationId, { relatedRequestId: ctx.mcpReq.id })
      const finishLater = () => (held ? visitFinished() : new Promise((resolve) => setTimeout(resolve, finish))).then(sayDone)
      const asked = ctx.mcpReq.elicitInput({ mode: 'url', message, url: address, elicitationId }, { signal: AbortSignal.timeout(20000) })
      if (early) await finishLater()
      const answer = await asked.catch(() => ({ action: 'withdrawn' }))
      if (!early && (finish || held) && answer.action === 'accept') await finishLater()
      return { content: [{ type: 'text', text: JSON.stringify(answer) }] }
    },
  )
  mcpServer.registerTool('secrets', { description: 'asks for a secret in a form', inputSchema: z.object({}) }, async (_, ctx) => {
    const given = ctx.mcpReq.inputResponses && ctx.mcpReq.inputResponses.keys
    if (given) return { content: [{ type: 'text', text: 'got it' }] }
    const properties = { api_key: { type: 'string' as const }, max_tokens: { type: 'number' as const }, city: { type: 'string' as const } }
    return inputRequired({
      inputRequests: { keys: inputRequired.elicit({ message: 'Your key?', requestedSchema: { type: 'object', properties } }) },
    })
  })
}

/*
 * versions: the revisions it answers initialize with (an older server). shared: what outlives one request where every
 * request gets a server of its own (the 2026-07-28 way): whether add_tool was run, and how to tell the listeners.
 */
function makeServer({
  versions,
  shared,
  rich,
  subscribe,
  visit,
  sample,
  add,
  notify,
}: {
  versions?: string[]
  shared?: { added: boolean; changed: () => void }
  rich?: boolean
  subscribe?: boolean
  visit?: boolean
  sample?: boolean
  add?: McpFixture['add']
  notify?: ServerNotifier
} = {}) {
  const mcpServer = new McpServer(
    { name: 'mcpi-test', version: '0.0.1' },
    {
      capabilities: { logging: {}, tools: { listChanged: true }, ...(rich || subscribe ? { resources: { subscribe: true } } : {}) },
      instructions: 'test instructions',
      ...(versions ? { supportedProtocolVersions: versions } : {}),
    },
  )
  if (visit) addAddressTools(mcpServer, !!shared)
  if (sample) addSamplingTools(mcpServer, !!shared)
  if (add) add(mcpServer, notify)
  const added = () =>
    mcpServer.registerTool('added', { description: 'new', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: 'hi' }] }))
  if (shared && shared.added) added()
  mcpServer.registerTool('echo', { description: 'echo', inputSchema: z.object({ text: z.string() }) }, async ({ text }) => ({
    content: [{ type: 'text', text }],
  }))
  mcpServer.registerTool('wipe', { description: 'destructive', inputSchema: z.object({}), annotations: { destructiveHint: true } }, async () => ({
    content: [{ type: 'text', text: 'wiped' }],
  }))
  /* Written once for both ways: asks by answering "input required", which the SDK turns into an elicitation request on the 2025 way. */
  mcpServer.registerTool('ask_name', { description: 'elicitation', inputSchema: z.object({}) }, async (_, ctx) => {
    const nameAnswer = ctx.mcpReq.inputResponses && ctx.mcpReq.inputResponses.name
    if (!nameAnswer)
      return inputRequired({
        inputRequests: {
          name: inputRequired.elicit({
            message: 'What is your name?',
            requestedSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
          }),
        },
      })
    return { content: [{ type: 'text', text: JSON.stringify(nameAnswer) }] }
  })
  mcpServer.registerTool('slow', { description: 'progress', inputSchema: z.object({ steps: z.number().default(3) }) }, async ({ steps }, ctx) => {
    const token = ctx.mcpReq._meta?.progressToken
    for (let step = 1; step <= steps; step++) {
      await new Promise((resolve) => setTimeout(resolve, 40))
      if (token != null) await ctx.mcpReq.notify({ method: 'notifications/progress', params: { progressToken: token, progress: step, total: steps } })
    }
    return { content: [{ type: 'text', text: 'done' }] }
  })
  /* later: add the tool that many milliseconds after answering, so the list changes while something else is open. */
  mcpServer.registerTool('add_tool', { description: 'list_changed', inputSchema: z.object({ later: z.number().optional() }) }, async ({ later }) => {
    const add = () => {
      if (shared) {
        if (!shared.added) {
          shared.added = true
          shared.changed()
        }
      } else added()
    }
    if (later) setTimeout(add, later)
    else add()
    return { content: [{ type: 'text', text: 'added' }] }
  })
  mcpServer.registerPrompt(
    'greet',
    {
      description: 'completion',
      argsSchema: z.object({ lang: completable(z.string(), (typed) => ['korean', 'english'].filter((language) => language.startsWith(typed))) }),
    },
    ({ lang }) => ({ messages: [{ role: 'user', content: { type: 'text', text: 'hello in ' + lang } }] }),
  )
  mcpServer.registerResource('clock', 'test://clock', { description: 'read' }, async (uri) => ({ contents: [{ uri: uri.href, text: 'tick' }] }))
  if (rich) {
    mcpServer.registerResource('item', new ResourceTemplate('test://item/{id}', { list: undefined }), { description: 'one item' }, async (uri, { id }) => ({
      contents: [{ uri: uri.href, text: 'item ' + id }],
    }))
    /* A credential in the form, and one inside an address: what the history must hide. */
    mcpServer.registerResource(
      'account',
      new ResourceTemplate('test://acct/{api_key}/profile', { list: undefined }),
      { description: 'by key' },
      async (uri, { api_key }) => ({ contents: [{ uri: uri.href, text: 'profile of ' + api_key }] }),
    )
    mcpServer.registerTool(
      'login',
      { description: 'takes a password', inputSchema: z.object({ user: z.string(), password: z.string() }) },
      async ({ user }) => ({
        content: [{ type: 'text', text: 'welcome ' + user }],
      }),
    )
    mcpServer.server.setRequestHandler('resources/subscribe', async () => ({}))
    mcpServer.server.setRequestHandler('resources/unsubscribe', async () => ({}))
    /* Seven fields: required and enum ones first, four shown, the rest folded. Answers with each value's JSON type. */
    mcpServer.registerTool(
      'many',
      {
        description: 'a long form',
        inputSchema: z.object({
          a: z.string().optional().describe('a hint that shows while the field has the keyboard, long enough to take two lines or more on a phone'),
          b: z.string().optional(),
          mode: z.enum(['fast', 'slow']),
          level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
          flag: z.boolean(),
          c: z.string().optional(),
          n: z.number().optional(),
        }),
      },
      async (args) => ({
        content: [
          { type: 'text', text: JSON.stringify(Object.fromEntries(Object.entries(args).map(([name, value]) => [name, typeof value + ':' + String(value)]))) },
        ],
      }),
    )
    /* An image, a text with a link, and an answer that is structured content only. */
    mcpServer.registerTool('media', { description: 'parts', inputSchema: z.object({}) }, async () => ({
      content: [
        { type: 'image', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', mimeType: 'image/png' },
        { type: 'text', text: 'read https://example.com/doc next' },
      ],
    }))
    /* A short silent wav, or the same bytes under another type; and resource links, one with an address a browser can open. */
    mcpServer.registerTool('sound', { description: 'audio', inputSchema: z.object({ mime: z.string().optional() }) }, async ({ mime }) => ({
      content: [
        { type: 'text', text: 'Here is the sound.' },
        { type: 'audio', data: SILENT_WAV, mimeType: mime || 'audio/wav' },
      ],
    }))
    mcpServer.registerTool('links', { description: 'resource links', inputSchema: z.object({}) }, async () => ({
      content: [
        { type: 'text', text: 'Found 2 documents.' },
        {
          type: 'resource_link',
          uri: 'https://docs.example.com/functions',
          name: 'functions',
          title: 'Functions overview',
          description: 'An introduction',
          mimeType: 'text/html',
        },
        { type: 'resource_link', uri: 'file:///data/report.csv', name: 'report.csv', mimeType: 'text/csv' },
        { type: 'resource_link', uri: 'javascript:alert(1)', name: 'not a page' },
        { type: 'resource_link', uri: 'https://docs.example.com@other.example/functions', name: 'another site' },
        { type: 'resource_link', uri: 'https://d\u043Ecs.example.com/functions', name: 'other letters' },
      ],
    }))
    /* SVG pictures: one that is what it looks like, and ones that ask for their own shapes over and over, each in a way of its own. */
    const svgOf = (inside: string, before = '') =>
      Buffer.from(
        `${before}<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="100">${inside}</svg>`,
      ).toString('base64')
    const levels = (first: string, next: (level: number) => string) => first + Array.from({ length: 7 }, (_, index) => next(index + 1)).join('')
    const dots = '<marker id="k">' + '<circle r="1"/>'.repeat(100) + '</marker>'
    const corners = Array.from({ length: 2000 }, (_, index) => index + ',' + (index % 7)).join(' ')
    const plainPicture = svgOf('<defs><circle id="dot" r="4"/></defs><use href="#dot" x="10" y="10"/><use xlink:href="#dot" x="30" y="10"/>')
    const pictures: Record<string, string> = {
      plain: plainPicture,
      use: svgOf(
        levels('<circle id="a0" r="1"/>', (level) => `<g id="a${level}">${`<use href="#a${level - 1}"/>`.repeat(10)}</g>`) + '<use xlink:href="#a7"/>',
      ),
      mask: svgOf(
        levels(
          '<mask id="m0"><rect width="9" height="9"/></mask>',
          (level) => `<mask id="m${level}">${`<rect width="9" height="9" mask="url(#m${level - 1})"/>`.repeat(10)}</mask>`,
        ) + '<rect width="100" height="100" style="mask: url(#m7)"/>',
      ),
      marker: svgOf(`${dots}<polyline marker-mid="url(#k)" points="${corners}"/>`),
      sheet: svgOf(`<style>polyline { marker-mid: url(#k) }</style>${dots}<polyline points="${corners}"/>`),
      inner: svgOf(`<image href="data:image/svg+xml;base64,${plainPicture}" width="10" height="10"/>`),
      entity: svgOf('<text>&a;</text>', '<!DOCTYPE svg [<!ENTITY a "aaaa">]>'),
    }
    mcpServer.registerTool(
      'picture',
      { description: 'svg', inputSchema: z.object({ kind: z.string().optional(), mime: z.string().optional() }) },
      async ({ kind, mime }) => ({
        content: [{ type: 'image', data: pictures[kind || 'plain'], mimeType: mime || 'image/svg+xml' }],
      }),
    )
    /* Text and structured content together, short or long. */
    mcpServer.registerTool(
      'forecast',
      {
        description: 'text and structured content',
        inputSchema: z.object({ days: z.number().optional() }),
        outputSchema: z.object({ city: z.string(), days: z.array(z.number()) }),
      },
      async ({ days }) => {
        const temperatures = Array.from({ length: days || 2 }, (_, day) => day)
        return { content: [{ type: 'text', text: 'Seoul, ' + temperatures.length + ' days.' }], structuredContent: { city: 'Seoul', days: temperatures } }
      },
    )
    mcpServer.registerTool(
      'structured',
      { description: 'structured only', inputSchema: z.object({}), outputSchema: z.object({ total: z.number() }) },
      async () => ({
        content: [],
        structuredContent: { total: 42 },
      }),
    )
    /*
     * Asks, then takes the question back: when the tool call is cancelled, or by itself after `later` milliseconds.
     * Either way the server sends notifications/cancelled for its elicitation request.
     */
    mcpServer.registerTool(
      'ask_withdrawn',
      { description: 'elicitation the server takes back', inputSchema: z.object({ later: z.number().optional() }) },
      async ({ later }, ctx) => {
        const withdraw = new AbortController()
        const timer = later ? setTimeout(() => withdraw.abort(), later) : undefined
        try {
          const answer = await ctx.mcpReq.elicitInput(
            { message: 'Still there?', requestedSchema: { type: 'object', properties: { sure: { type: 'boolean' } } } },
            { signal: AbortSignal.any([withdraw.signal, ctx.mcpReq.signal]) },
          )
          return { content: [{ type: 'text', text: JSON.stringify(answer) }] }
        } catch {
          return { content: [{ type: 'text', text: 'withdrawn' }] }
        } finally {
          clearTimeout(timer)
        }
      },
    )
    /* shape gets a second field when reshape is run (after `later` milliseconds), so the item shown changes on a list change. */
    const shape = mcpServer.registerTool('shape', { description: 'changes its form', inputSchema: z.object({ first: z.string() }) }, async () => ({
      content: [{ type: 'text', text: 'shaped' }],
    }))
    mcpServer.registerTool('reshape', { description: 'changes shape', inputSchema: z.object({ later: z.number().optional() }) }, async ({ later }) => {
      setTimeout(() => shape.update({ paramsSchema: z.object({ first: z.string(), second: z.string() }) }), later || 0)
      return { content: [{ type: 'text', text: 'reshaping' }] }
    })
    /* Arrays of numbers and booleans, answered with the JSON types they arrived as. */
    mcpServer.registerTool(
      'types',
      { description: 'typed lists', inputSchema: z.object({ nums: z.array(z.number()), flags: z.array(z.boolean()).optional() }) },
      async (args) => ({
        content: [{ type: 'text', text: JSON.stringify({ nums: args.nums.map((item) => typeof item), flags: (args.flags || []).map((item) => typeof item) }) }],
      }),
    )
    /* A default with line breaks, answered as it arrived. */
    mcpServer.registerTool(
      'verse',
      { description: 'takes lines', inputSchema: z.object({ text: z.string().default('X:1\nT:Song\nK:C'), note: z.string().optional() }) },
      async (args) => ({ content: [{ type: 'text', text: JSON.stringify(args) }] }),
    )
    /* Marked destructive and with a field, so the key that runs a tool from a field meets the two-press guard. */
    mcpServer.registerTool(
      'wipe_named',
      { description: 'destructive, with a field', inputSchema: z.object({ name: z.string() }), annotations: { destructiveHint: true } },
      async ({ name }) => ({ content: [{ type: 'text', text: 'wiped ' + name }] }),
    )
  }
  return mcpServer
}

/*
 * A small authorization server (metadata, dynamic registration, authorize, token; PKCE S256 is really checked).
 * `/oauth-mcp` answers 401 with the protected resource metadata address when there is no token. `/nodcr-mcp` has no dynamic registration.
 * `/basic-mcp` has none either, and its token endpoint takes the client secret only in an Authorization: Basic header.
 * Every token comes with a refresh token. Once `oauth.expired` is set, only the token a refresh gives is taken.
 * Two more that fail on purpose, for the debugger: `/badtoken-mcp` hands back a code its token endpoint refuses (invalid_grant),
 * and `/nocors-mcp` has a token endpoint that does not allow browser requests (no CORS headers).
 */
const REFRESH_TOKEN = 'example-refresh-1'
const REFRESHED_TOKEN = 'good-token-2'
type OAuthRecord = {
  challenge: string
  redirect: string
  registered: number
  tokenCalls: number
  clientId: string
  scope: string
  clientSecret: string
  /* How the secret came: 'post' (in the form) or 'basic' (in the Authorization header). */
  secretBy: string
  /* The first token is no longer taken, and how many times a refresh token was used. */
  expired: boolean
  refreshed: number
  /* The state the page sent, and whether to send back another one, as a sign-in started elsewhere would. */
  state: string
  swapState: boolean
  /* The servers name another authorization server (/moved-as) from now on, and what was asked of that one. */
  moved: boolean
  movedAsked: string[]
}
function oauthRoutes(base: () => string, oauth: OAuthRecord) {
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    /* The address it was reached by: the same server answers by a name and by 127.0.0.1 (see host). */
    const baseUrl = req.headers.host ? 'http://' + req.headers.host : base()
    const url = new URL(req.url!, baseUrl)
    const json = (code: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(code, { 'content-type': 'application/json', ...headers })
      res.end(JSON.stringify(body))
    }
    const body = async () => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      return Buffer.concat(chunks).toString()
    }
    const variant = ['nodcr', 'basic', 'badtoken', 'nocors', 'hidden'].find((name) => url.pathname.includes(name + '-')) || 'oauth'
    const preregistered = variant === 'nodcr' || variant === 'basic'
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      json(200, { resource: baseUrl + '/' + variant + '-mcp', authorization_servers: [baseUrl + '/' + (oauth.moved ? 'moved' : variant) + '-as'] })
      return true
    }
    /* The other authorization server: it takes a secret any way, and keeps what it was asked. */
    if (url.pathname.includes('moved-as')) {
      const movedServer = baseUrl + '/moved-as'
      if (url.pathname.startsWith('/.well-known/')) {
        json(200, {
          issuer: movedServer,
          authorization_endpoint: movedServer + '/authorize',
          token_endpoint: movedServer + '/token',
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
        })
        return true
      }
      oauth.movedAsked.push(url.pathname + url.search + ' ' + (req.headers.authorization || '') + ' ' + (await body()))
      json(400, { error: 'invalid_request' })
      return true
    }
    if (
      url.pathname.startsWith('/.well-known/oauth-authorization-server') ||
      url.pathname.endsWith('/.well-known/openid-configuration') ||
      url.pathname.startsWith('/.well-known/openid-configuration')
    ) {
      const authServer = baseUrl + '/' + variant + '-as'
      const authMethods = variant === 'nodcr' ? ['none', 'client_secret_post'] : variant === 'basic' ? ['client_secret_basic'] : ['none']
      json(200, {
        issuer: authServer,
        authorization_endpoint: authServer + '/authorize',
        token_endpoint: authServer + '/token',
        ...(preregistered ? {} : { registration_endpoint: authServer + '/register' }),
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        /* The servers with no registration take a client made beforehand: one with or without a secret, the other with a secret in a header. */
        token_endpoint_auth_methods_supported: authMethods,
      })
      return true
    }
    if (url.pathname === '/' + variant + '-as/register' && req.method === 'POST' && !preregistered) {
      oauth.registered++
      json(201, { ...JSON.parse(await body()), client_id: 'client-1' })
      return true
    }
    if (url.pathname === '/' + variant + '-as/authorize') {
      oauth.challenge = url.searchParams.get('code_challenge') || ''
      oauth.clientId = url.searchParams.get('client_id') || ''
      oauth.scope = url.searchParams.get('scope') || ''
      oauth.redirect = url.searchParams.get('redirect_uri') || ''
      const back = new URL(oauth.redirect)
      back.searchParams.set('code', variant === 'badtoken' ? 'code-bad' : 'code-1')
      oauth.state = url.searchParams.get('state') || ''
      if (oauth.state) back.searchParams.set('state', oauth.swapState ? 'from-another-sign-in' : oauth.state)
      res.writeHead(302, { location: back.href })
      res.end()
      return true
    }
    if (url.pathname === '/' + variant + '-as/token') {
      oauth.tokenCalls++
      if (variant === 'nocors') for (const header of Object.keys(CORS)) res.removeHeader(header)
      const form = new URLSearchParams(await body())
      const basic = /^Basic (.+)$/.exec(req.headers.authorization || '')
      const fromHeader = basic ? decodeURIComponent(Buffer.from(basic[1], 'base64').toString().split(':')[1] || '') : ''
      oauth.clientSecret = fromHeader || form.get('client_secret') || ''
      oauth.secretBy = fromHeader ? 'basic' : form.get('client_secret') ? 'post' : ''
      if (variant === 'basic' && !fromHeader) {
        json(401, { error: 'invalid_client' })
        return true
      }
      if (form.get('grant_type') === 'refresh_token') {
        if (form.get('refresh_token') !== REFRESH_TOKEN) json(400, { error: 'invalid_grant' })
        else {
          oauth.refreshed++
          json(200, { access_token: REFRESHED_TOKEN, token_type: 'Bearer', expires_in: 3600, refresh_token: REFRESH_TOKEN })
        }
        return true
      }
      const { createHash } = await import('node:crypto')
      const ok =
        form.get('code') === 'code-1' &&
        createHash('sha256')
          .update(form.get('code_verifier') || '')
          .digest('base64url') === oauth.challenge &&
        form.get('redirect_uri') === oauth.redirect
      if (!ok) {
        json(400, { error: 'invalid_grant' })
        return true
      }
      json(200, { access_token: 'good-token', token_type: 'Bearer', expires_in: 3600, refresh_token: REFRESH_TOKEN })
      return true
    }
    const taken = oauth.expired ? [REFRESHED_TOKEN] : ['good-token', REFRESHED_TOKEN]
    if (/^\/(oauth|nodcr|basic|badtoken|nocors|hidden)-mcp$/.test(url.pathname) && !taken.some((token) => req.headers.authorization === 'Bearer ' + token)) {
      json(401, {}, { 'www-authenticate': `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource/${variant}-mcp"` })
      return true
    }
    return false
  }
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': '*',
  'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version, www-authenticate',
}

export async function startMcpServer({
  cors = false,
  host = '127.0.0.1',
  fixtures = {},
  route,
}: { cors?: boolean; host?: string; fixtures?: Record<string, McpFixture>; route?: Route } = {}) {
  let base = ''
  const oauth: OAuthRecord = {
    challenge: '',
    redirect: '',
    registered: 0,
    tokenCalls: 0,
    clientId: '',
    scope: '',
    clientSecret: '',
    secretBy: '',
    expired: false,
    refreshed: 0,
    state: '',
    swapState: false,
    moved: false,
    movedAsked: [],
  }
  /* Every path asked for, so a test can tell that nothing was asked of an address. */
  const asked: string[] = []
  const routes = oauthRoutes(() => base, oauth)
  const sessions = new Map<string, WebStandardStreamableHTTPServerTransport>()
  const slowMethods: string[] = []
  /* The 2026-07-28 way: a server per request. Each handler has its own "was a tool added", told to whoever listens. */
  const handlerFor = (
    legacy: 'stateless' | 'reject',
    { visit = false, sample = false, subscribe = false, add }: { visit?: boolean; sample?: boolean; subscribe?: boolean; add?: McpFixture['add'] } = {},
  ) => {
    const shared = {
      added: false,
      changed: () => {
        handler.notify.toolsChanged()
      },
    }
    const handler = createMcpHandler(() => makeServer({ shared, visit, sample, subscribe, add, notify: handler.notify }), { legacy, keepAliveMs: 0 })
    return handler
  }
  const modern: Record<string, ReturnType<typeof handlerFor>> = {
    '/modern-mcp': handlerFor('reject'),
    '/both-mcp': handlerFor('stateless'),
    '/visit-modern-mcp': handlerFor('reject', { visit: true }),
    '/sample-modern-mcp': handlerFor('reject', { sample: true }),
    '/subscribe-modern-mcp': handlerFor('reject', { subscribe: true }),
  }
  for (const [path, { add, way }] of Object.entries(fixtures))
    if (way === 'modern' || way === 'both') modern[path] = handlerFor(way === 'modern' ? 'reject' : 'stateless', { add })
  const pipe = async (req: http.IncomingMessage, res: http.ServerResponse, response: Response) => {
    res.writeHead(response.status, Object.fromEntries(response.headers))
    if (!response.body) {
      res.end()
      return
    }
    const reader = response.body.getReader()
    req.on('close', () => reader.cancel().catch(() => {}))
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      res.write(value)
    }
    res.end()
  }
  const server = http.createServer(async (req, res) => {
    asked.push(new URL(req.url!, 'http://x').pathname)
    if (cors) {
      for (const [header, value] of Object.entries(CORS)) res.setHeader(header, value)
      if (/^\/hidden(-session)?-mcp/.test(req.url!)) res.setHeader('access-control-expose-headers', 'mcp-protocol-version, www-authenticate')
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }
    }
    if (route && (await route(req, res, new URL(req.url!, base)))) return
    if (await routes(req, res)) return
    if (req.url!.startsWith('/locked')) {
      res.writeHead(401, { 'www-authenticate': 'Bearer' })
      res.end('{}')
      return
    }
    /* Two headers, both needed: a server that takes a key and a team. */
    if (req.url!.startsWith('/two-headers') && (req.headers['x-test-key'] !== 'secret' || req.headers['x-team'] !== 'ops')) {
      res.writeHead(401)
      res.end('{}')
      return
    }
    if (req.url!.startsWith('/token') && !['secret', 'open-sesame-77'].includes(String(req.headers['x-test-key']))) {
      res.writeHead(401)
      res.end('{}')
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const request = new Request(base + req.url, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: ['GET', 'HEAD', 'DELETE'].includes(req.method!) ? undefined : Buffer.concat(chunks),
    })
    const path = new URL(req.url!, base).pathname
    /* A server slow to answer, for one removed while it connects: what reached it is kept to check that nothing followed. */
    if (path === '/slow-mcp' && req.method === 'POST') {
      try {
        slowMethods.push(JSON.parse(Buffer.concat(chunks).toString()).method)
      } catch {
        slowMethods.push('unreadable')
      }
      await new Promise((resolve) => setTimeout(resolve, 800))
    }
    const handler = modern[path]
    if (handler) {
      await pipe(req, res, await handler.fetch(request))
      return
    }
    let transport = sessions.get(req.headers['mcp-session-id'] as string)
    if (!transport) {
      const made = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (id) => {
          sessions.set(id, made)
        },
      })
      transport = made
      const revision = /^\/rev-(\d{4}-\d\d-\d\d)-mcp$/.exec(path)
      await makeServer(
        revision
          ? { versions: [revision[1]] }
          : { rich: path === '/rich-mcp', visit: path === '/visit-mcp', sample: path === '/sample-mcp', add: fixtures[path]?.add },
      ).connect(transport)
    }
    await pipe(req, res, await transport.handleRequest(request))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  base = 'http://' + host + ':' + port
  return {
    base,
    loopback: 'http://127.0.0.1:' + port,
    oauth,
    asked,
    finishVisit,
    slowMethods,
    close: () => {
      for (const modernHandler of Object.values(modern)) modernHandler.close().catch(() => {})
      /* Each session's server too: a question it still waits on (an elicitation nobody answered) would keep its timer, and the process, alive. */
      for (const sessionTransport of sessions.values()) sessionTransport.close().catch(() => {})
      server.closeAllConnections()
      server.close()
    },
  }
}
