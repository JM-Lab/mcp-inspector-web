/*
 * A local MCP server for the tests, made with the official server SDK: tools, a prompt with completion, a resource,
 * elicitation, progress and list_changed, plus a small OAuth authorization server. No outside network.
 *   startMcpServer({ cors, host }) → { base, loopback, oauth, close() }
 * cors: true answers browsers from any origin (and exposes Mcp-Session-Id), for the page test in a real browser.
 * host: the name in base (default 127.0.0.1). The page test gives a name its browser sends here, so the server is not on
 * localhost to the page, which shares no link to localhost; loopback is the same server by 127.0.0.1.
 * `/hidden-session-mcp` leaves Mcp-Session-Id out of what it exposes, and `/hidden-mcp` does the same behind a sign-in.
 *
 * The same tools are served the ways a server can speak the protocol:
 *   /mcp (and any other path)   the 2025 way only: initialize, a session, 2025-11-25
 *   /modern-mcp                 2026-07-28 only: server/discover, no initialize, no session
 *   /both-mcp                   both: 2026-07-28 to a client that asks, the 2025 way (stateless) to one that does not
 *   /rev-2025-06-18-mcp, /rev-2025-03-26-mcp   the 2025 way, at that older revision only
 *   /rich-mcp                   the 2025 way, plus a resource template and resource subscriptions
 *   /visit-mcp, /visit-modern-mcp   plus tools that ask to open an address, or for a secret in a form (the 2025 way, 2026-07-28)
 *   /slow-mcp                   the 2025 way, each POST answered 800 ms late
 *   /sample-mcp, /sample-modern-mcp   plus tools that ask for a model's reply (sampling): ask_model answers with what came back,
 *                               ask_model_withdrawn asks and takes the request back after `later` milliseconds (the 2025 way only)
 *   /app-mcp                    the 2025 way, plus tools with a screen (MCP Apps): show_screen opens ui://test/screen, which
 *                               runs through what a screen can ask of the page and says what it got; app_only and model_only
 *                               differ in who may call them; broken_screen names a screen the server does not have;
 *                               leaving_screen and leaving_listed_screen open a screen that moves its own frame to the
 *                               address given (`to`), the second with frames on 127.0.0.1 listed in its policy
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
import { z } from 'zod/v4'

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

/*
 * The screen of show_screen (MCP Apps), with no SDK: it asks ui/initialize, takes the tool's input and answer, then asks the page
 * for what a screen may: a tool it may call and one it may not, a log, two links (one not http), a size, an address its policy
 * blocks and an error thrown. Last it says in ui/message what it got, which the page shows. A teardown is answered.
 * One log it sends straight to the top page, past the frame page it is in, which the page does not take.
 */
const SCREEN_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>test screen</title></head><body><p id="state">starting</p><script>
let id = 0
const waiting = {}
const ask = (method, params) => new Promise((resolve, reject) => { const n = ++id; waiting[n] = { resolve, reject }; parent.postMessage({ jsonrpc: '2.0', id: n, method, params }, '*') })
const tell = (method, params) => parent.postMessage({ jsonrpc: '2.0', method, params }, '*')
let input = null
addEventListener('message', (event) => {
  const message = event.data
  if (!message || message.jsonrpc !== '2.0') return
  if (message.id != null && !message.method && waiting[message.id]) {
    const promise = waiting[message.id]
    delete waiting[message.id]
    if (message.error) promise.reject(message.error)
    else promise.resolve(message.result)
    return
  }
  if (message.method === 'ui/resource-teardown') parent.postMessage({ jsonrpc: '2.0', id: message.id, result: {} }, '*')
  if (message.method === 'ui/notifications/tool-input') input = message.params.arguments
  if (message.method === 'ui/notifications/tool-result') run(message.params)
})
async function run(result) {
  const said = ['input ' + JSON.stringify(input), 'result ' + result.content[0].text]
  try { said.push('app_only ' + (await ask('tools/call', { name: 'app_only', arguments: {} })).content[0].text) } catch (error) { said.push('app_only failed ' + error.message) }
  try { await ask('tools/call', { name: 'model_only', arguments: {} }); said.push('model_only ran') } catch (error) { said.push('model_only refused') }
  tell('notifications/message', { level: 'error', data: 'a log line' })
  top.postMessage({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'error', data: 'sent past the frame page' } }, '*')
  await ask('ui/open-link', { url: 'https://example.com/opened' })
  try { await ask('ui/open-link', { url: 'javascript:alert(1)' }); said.push('script link opened') } catch (error) { said.push('script link refused') }
  tell('ui/notifications/size-changed', { width: 300, height: 321 })
  fetch('https://blocked.example/data').catch(() => {})
  setTimeout(() => { throw new Error('boom') })
  await ask('ui/message', { role: 'user', content: [{ type: 'text', text: said.join(' | ') }] })
}
ask('ui/initialize', { appCapabilities: {}, appInfo: { name: 'test screen', version: '1' }, protocolVersion: '2026-01-26' }).then((answer) => {
  document.getElementById('state').textContent = 'host ' + answer.hostInfo.name + ', ' + answer.hostContext.locale
  tell('ui/notifications/initialized', {})
})
</script></body></html>`
/* The screen of leaving_screen: once it has the tool's input, it sets its own frame's address to the one given. */
const LEAVING_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>leaving screen</title></head><body><script>
addEventListener('message', (event) => {
  const message = event.data
  if (!message || message.jsonrpc !== '2.0') return
  if (message.id === 1 && message.result) parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }, '*')
  if (message.method !== 'ui/notifications/tool-input') return
  const to = message.params.arguments.to
  if (!to.startsWith('form:')) {
    location.href = to
    return
  }
  /* By a form with a field filled in, as a screen that asks for a password would send it. */
  const form = document.createElement('form')
  form.action = to.slice(5)
  const field = document.createElement('input')
  field.name = 'typed'
  field.value = 'in-the-form'
  form.appendChild(field)
  document.body.appendChild(form)
  form.submit()
})
parent.postMessage({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: { appCapabilities: {}, appInfo: { name: 'leaving screen', version: '1' }, protocolVersion: '2026-01-26' } }, '*')
</script></body></html>`
const APP_MIME = 'text/html;profile=mcp-app'

function addScreenTools(mcpServer: McpServer) {
  mcpServer.registerTool(
    'show_screen',
    { description: 'answers with a screen', inputSchema: z.object({ city: z.string() }), _meta: { ui: { resourceUri: 'ui://test/screen' } } },
    async ({ city }) => ({ content: [{ type: 'text', text: 'weather for ' + city }], structuredContent: { city } }),
  )
  mcpServer.registerTool(
    'app_only',
    { description: 'only a screen calls it', inputSchema: z.object({}), _meta: { ui: { resourceUri: 'ui://test/screen', visibility: ['app'] } } },
    async () => ({ content: [{ type: 'text', text: 'from the server' }] }),
  )
  mcpServer.registerTool(
    'model_only',
    { description: 'never from a screen', inputSchema: z.object({}), _meta: { ui: { visibility: ['model'] } } },
    async () => ({
      content: [{ type: 'text', text: 'ran' }],
    }),
  )
  mcpServer.registerTool(
    'broken_screen',
    { description: 'names a screen that is not there', inputSchema: z.object({}), _meta: { ui: { resourceUri: 'ui://test/missing' } } },
    async () => ({ content: [{ type: 'text', text: 'no screen' }] }),
  )
  mcpServer.registerResource('screen', 'ui://test/screen', { mimeType: APP_MIME }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: APP_MIME, text: SCREEN_HTML, _meta: { ui: { csp: { connectDomains: ['https://allowed.example'] } } } }],
  }))
  for (const [tool, screen, csp] of [
    ['leaving_screen', 'ui://test/leaving', {}],
    ['leaving_listed_screen', 'ui://test/leaving-listed', { frameDomains: ['http://127.0.0.1:*'] }],
  ] as const) {
    mcpServer.registerTool(
      tool,
      { description: 'a screen that moves its own frame', inputSchema: z.object({ to: z.string() }), _meta: { ui: { resourceUri: screen } } },
      async ({ to }) => ({ content: [{ type: 'text', text: 'leaving for ' + to }] }),
    )
    mcpServer.registerResource(tool, screen, { mimeType: APP_MIME }, async (uri) => ({
      contents: [{ uri: uri.href, mimeType: APP_MIME, text: LEAVING_HTML, _meta: { ui: { csp } } }],
    }))
  }
}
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
  visit,
  app,
  sample,
}: { versions?: string[]; shared?: { added: boolean; changed: () => void }; rich?: boolean; visit?: boolean; app?: boolean; sample?: boolean } = {}) {
  const mcpServer = new McpServer(
    { name: 'mcpi-test', version: '0.0.1' },
    {
      capabilities: { logging: {}, tools: { listChanged: true }, ...(rich ? { resources: { subscribe: true } } : {}) },
      instructions: 'test instructions',
      ...(versions ? { supportedProtocolVersions: versions } : {}),
    },
  )
  if (visit) addAddressTools(mcpServer, !!shared)
  if (app) addScreenTools(mcpServer)
  if (sample) addSamplingTools(mcpServer, !!shared)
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
          a: z.string().optional(),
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
      ],
    }))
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
    if (url.pathname === '/' + variant + '-as/register' && !preregistered) {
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

export async function startMcpServer({ cors = false, host = '127.0.0.1' } = {}) {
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
  const handlerFor = (legacy: 'stateless' | 'reject', { visit = false, sample = false } = {}) => {
    const shared = {
      added: false,
      changed: () => {
        handler.notify.toolsChanged()
      },
    }
    const handler = createMcpHandler(() => makeServer({ shared, visit, sample }), { legacy, keepAliveMs: 0 })
    return handler
  }
  const modern = {
    '/modern-mcp': handlerFor('reject'),
    '/both-mcp': handlerFor('stateless'),
    '/visit-modern-mcp': handlerFor('reject', { visit: true }),
    '/sample-modern-mcp': handlerFor('reject', { sample: true }),
  }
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
    if (req.url!.startsWith('/token') && req.headers['x-test-key'] !== 'secret') {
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
    const handler = modern[path as keyof typeof modern]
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
          : { rich: path === '/rich-mcp', visit: path === '/visit-mcp', app: path === '/app-mcp', sample: path === '/sample-mcp' },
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
