/*
 * An example MCP server for the README pictures of scripts/screenshots-showcase.js: a weather service with readable names and
 * answers, where the test server (test/support/mcp-server.ts) has names made for asserts. It is never published or run elsewhere.
 * It serves https with a certificate made for the run, so the picture shows an address people would have; the browser
 * that takes the pictures is told to send these names here and to take the certificate (scripts/chrome.js, args).
 *
 *   startShowcase() → { port, resolverRules, close() }   resolverRules: the Chrome --host-resolver-rules that send the names here
 *     https://weather.example/mcp         the server: a key in X-Api-Key, tools with rich answers, one with a screen (MCP Apps),
 *                                         one that asks to open an address and one that asks for a model's reply (sampling)
 *     https://weather.example/sso/mcp     the same behind an OAuth sign-in whose authorization server registers no clients by itself
 *     https://registry.example/v0.1/servers   an MCP Registry API with this one server in it (website, repository, header help)
 *     https://calendar.example/connect    the address the weather server asks to open
 *   SHOWCASE_HOSTS, REGISTRY_NAME, API_KEY   the names it answers for, the registry name of the server, and the key it takes
 */
import https from 'node:https'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server'
import { z } from 'zod/v4'

export const SHOWCASE_HOSTS = ['weather.example', 'registry.example', 'calendar.example']
export const REGISTRY_NAME = 'com.example/weather'
export const API_KEY = 'example-key'

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': '*',
  'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version, www-authenticate',
}

const DAYS = [
  { date: '2026-12-04', sky: 'sunny', high: 6, low: -3 },
  { date: '2026-12-05', sky: 'cloudy', high: 4, low: -2 },
  { date: '2026-12-06', sky: 'snow', high: 1, low: -5 },
  { date: '2026-12-07', sky: 'sunny', high: 3, low: -6 },
  { date: '2026-12-08', sky: 'cloudy', high: 5, low: -1 },
]

/* Two seconds of a quiet tone, so the player shows a length: 16-bit mono at 8 kHz. */
function toneWav() {
  const rate = 8000
  const samples = rate * 2
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  for (let sample = 0; sample < samples; sample++) wav.writeInt16LE(Math.round(Math.sin((sample / rate) * 2 * Math.PI * 440) * 1200), 44 + sample * 2)
  return wav.toString('base64')
}
const SPOKEN = toneWav()

/* The screen of week_chart: the days it is given as bars from low to high. It starts with ui/initialize and says its height. */
const CHART_URI = 'ui://weather/week'
const CHART_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Week</title><style>
body{margin:0;padding:14px 16px;font:13px system-ui,sans-serif;color:#1c2b3a;background:#fff}
h1{margin:0 0 10px;font-size:15px}
#days{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:10px}
.day{text-align:center}
.plot{position:relative;height:150px;border-radius:8px;background:#eef4fb}
.bar{position:absolute;left:50%;width:22px;margin-left:-11px;border-radius:11px;background:linear-gradient(#f4a340,#4a90d9)}
.temp{position:absolute;left:0;right:0;font-size:12px;font-weight:600}
.name{margin-top:6px;font-weight:600}
.sky{color:#5d7185}
</style></head><body><h1 id="title"></h1><div id="days"></div><script>
const send = (message) => parent.postMessage(Object.assign({ jsonrpc: '2.0' }, message), '*')
const TOP = 10, BOTTOM = -10, at = (degrees) => ((TOP - degrees) / (TOP - BOTTOM)) * 150
const add = (parent, name, text) => { const element = document.createElement('div'); element.className = name; element.textContent = text || ''; parent.append(element); return element }
addEventListener('message', ({ data }) => {
  if (data.id === 1) send({ method: 'ui/notifications/initialized', params: {} })
  if (data.method === 'ui/resource-teardown') send({ id: data.id, result: {} })
  if (data.method !== 'ui/notifications/tool-result') return
  const { city, days } = data.params.structuredContent
  document.querySelector('#title').textContent = city + ', the days ahead'
  for (const day of days) {
    const column = add(document.querySelector('#days'), 'day')
    const plot = add(column, 'plot')
    Object.assign(add(plot, 'bar').style, { top: at(day.high) + 'px', height: at(day.low) - at(day.high) + 'px' })
    add(plot, 'temp', day.high + '\u00b0').style.top = at(day.high) - 20 + 'px'
    add(plot, 'temp', day.low + '\u00b0').style.top = at(day.low) + 4 + 'px'
    add(column, 'name', new Date(day.date + 'T00:00Z').toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' }))
    add(column, 'sky', day.sky)
  }
  send({ method: 'ui/notifications/size-changed', params: { height: document.documentElement.offsetHeight } })
})
send({ id: 1, method: 'ui/initialize', params: { protocolVersion: '2026-01-26', appInfo: { name: 'week', version: '1.0.0' }, appCapabilities: {} } })
</script></body></html>`

function weatherServer() {
  const mcpServer = new McpServer(
    { name: 'weather', title: 'Weather', version: '1.4.0' },
    {
      capabilities: { tools: {}, prompts: {}, resources: {} },
      instructions:
        "Weather forecasts and alerts for cities worldwide. Use forecast for the days ahead, with the city in English. Temperatures are in Celsius. Use connect_calendar once to add forecasts to the person's calendar.",
    },
  )
  mcpServer.registerTool(
    'forecast',
    {
      title: 'Forecast',
      description: 'The forecast for a city: the sky and the high and low of each day, a spoken summary and a link to the hourly page.',
      inputSchema: z.object({ city: z.string().describe('City name in English'), days: z.number().int().min(1).max(5).default(3).describe('How many days') }),
      annotations: { readOnlyHint: true },
    },
    async ({ city, days }) => {
      const shown = DAYS.slice(0, days)
      const slug = city.toLowerCase().replace(/[^a-z]+/g, '-')
      return {
        content: [
          { type: 'text', text: `${city}: ${shown.map((day) => `${day.sky}, ${day.high} / ${day.low} °C`).join('; ')}.` },
          { type: 'audio', data: SPOKEN, mimeType: 'audio/wav' },
          {
            type: 'resource_link',
            uri: 'https://weather.example/' + slug,
            name: slug,
            title: `${city}, hour by hour`,
            description: 'Hourly temperatures, wind and radar',
            mimeType: 'text/html',
          },
        ],
        structuredContent: { city, unit: 'celsius', days: shown },
      }
    },
  )
  mcpServer.registerTool(
    'connect_calendar',
    {
      title: 'Connect calendar',
      description: "Connects the person's calendar, to add forecasts to their events. They sign in on the calendar's own page.",
      inputSchema: z.object({}),
    },
    async (_, ctx) => {
      const elicitationId = 'calendar-' + Date.now()
      const answer = await ctx.mcpReq
        .elicitInput({
          mode: 'url',
          message: 'Sign in to your calendar to let Weather add forecasts to your events.',
          url: 'https://calendar.example/connect?client=weather&state=7f3a',
          elicitationId,
        })
        .catch(() => ({ action: 'cancel' }))
      return { content: [{ type: 'text', text: answer.action === 'accept' ? 'Calendar connected.' : 'Not connected.' }] }
    },
  )
  mcpServer.registerTool(
    'week_chart',
    {
      title: 'Week chart',
      description: 'The days ahead for a city, as a chart.',
      inputSchema: z.object({ city: z.string().describe('City name in English') }),
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: CHART_URI } },
    },
    async ({ city }) => ({
      content: [{ type: 'text', text: `${city}: ${DAYS.length} days, from ${DAYS[0].date}.` }],
      structuredContent: { city, days: DAYS },
    }),
  )
  mcpServer.registerResource('week', CHART_URI, { title: 'Week chart', mimeType: 'text/html;profile=mcp-app' }, async () => ({
    contents: [{ uri: CHART_URI, mimeType: 'text/html;profile=mcp-app', text: CHART_HTML }],
  }))
  mcpServer.registerTool(
    'packing_tip',
    { title: 'Packing tip', description: "One line on what to pack, written by your AI app's model from the forecast.", inputSchema: z.object({}) },
    async (_, ctx) => {
      const reply = await ctx.mcpReq
        .requestSampling({
          messages: [{ role: 'user', content: { type: 'text', text: 'Seoul, three days: sunny 6 / -3, cloudy 4 / -2, snow 1 / -5. What should I pack?' } }],
          systemPrompt: 'Answer in one short line.',
          maxTokens: 60,
          modelPreferences: { hints: [{ name: 'claude-haiku' }], speedPriority: 0.8 },
        })
        .catch(() => null)
      return {
        content: [
          {
            type: 'text',
            text: reply
              ? []
                  .concat(reply.content)
                  .map((part) => part.text)
                  .join(' ')
              : 'No tip this time.',
          },
        ],
      }
    },
  )
  mcpServer.registerPrompt(
    'trip_brief',
    { title: 'Trip brief', description: 'What to pack for a trip, from the forecast', argsSchema: { city: z.string() } },
    ({ city }) => ({ messages: [{ role: 'user', content: { type: 'text', text: `Look at the forecast for ${city} and say what to pack.` } }] }),
  )
  mcpServer.registerResource('cities', 'weather://cities', { title: 'Cities', mimeType: 'text/plain' }, async (uri) => ({
    contents: [{ uri: uri.href, text: 'Seoul\nBusan\nTokyo\nLondon' }],
  }))
  return mcpServer
}

function registryEntry(base) {
  return {
    server: {
      $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
      name: REGISTRY_NAME,
      title: 'Weather',
      description: 'Weather forecasts and alerts for cities worldwide, with spoken summaries.',
      version: '1.4.0',
      websiteUrl: 'https://weather.example',
      repository: { url: 'https://github.com/example/weather-mcp', source: 'github' },
      remotes: [
        {
          type: 'streamable-http',
          url: base + '/mcp',
          headers: [
            {
              name: 'X-Api-Key',
              description: 'Your Weather API key. Create one free at weather.example/account, under API keys.',
              isRequired: true,
              isSecret: true,
            },
          ],
        },
      ],
    },
    _meta: {
      'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true, publishedAt: '2026-11-20T09:00:00Z', updatedAt: '2026-11-28T09:00:00Z' },
    },
  }
}

/* A certificate for these names, made with openssl for this run only. */
function certificate() {
  const dir = mkdtempSync(join(tmpdir(), 'mcpi-showcase-'))
  try {
    const keyFile = join(dir, 'key.pem')
    const certFile = join(dir, 'cert.pem')
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=weather.example',
        '-addext',
        'subjectAltName=' + SHOWCASE_HOSTS.map((host) => 'DNS:' + host).join(','),
        '-keyout',
        keyFile,
        '-out',
        certFile,
      ],
      { stdio: 'ignore' },
    )
    return { key: readFileSync(keyFile), cert: readFileSync(certFile) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function startShowcase() {
  const sessions = new Map()
  const base = 'https://weather.example'
  const json = (res, code, body, headers = {}) => {
    res.writeHead(code, { 'content-type': 'application/json', ...headers })
    res.end(JSON.stringify(body))
  }
  const server = https.createServer(certificate(), async (req, res) => {
    for (const [header, value] of Object.entries(CORS)) res.setHeader(header, value)
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }
    const host = (req.headers.host || '').split(':')[0]
    const url = new URL(req.url, 'https://' + host)
    if (host === 'registry.example') {
      const named = /^\/v0\.1\/servers\/(.+)\/versions\/latest$/.exec(url.pathname)
      if (named && decodeURIComponent(named[1]) === REGISTRY_NAME) return json(res, 200, registryEntry(base))
      if (url.pathname === '/v0.1/servers') return json(res, 200, { servers: [registryEntry(base)], metadata: { count: 1 } })
      return json(res, 404, { title: 'Not Found', status: 404 })
    }
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource'))
      return json(res, 200, { resource: base + '/sso/mcp', authorization_servers: [base + '/sso'] })
    if (url.pathname.startsWith('/.well-known/oauth-authorization-server') || url.pathname.startsWith('/.well-known/openid-configuration')) {
      /* No registration_endpoint: a client has to be made beforehand, here at weather.example/account. */
      return json(res, 200, {
        issuer: base + '/sso',
        authorization_endpoint: base + '/sso/authorize',
        token_endpoint: base + '/sso/token',
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
      })
    }
    if (url.pathname === '/sso/mcp')
      return json(res, 401, {}, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/sso/mcp"` })
    if (url.pathname !== '/mcp') return json(res, 404, {})
    if (req.headers['x-api-key'] !== API_KEY) return json(res, 401, { error: 'An X-Api-Key header is needed.' })
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const request = new Request(base + req.url, {
      method: req.method,
      headers: req.headers,
      body: ['GET', 'HEAD', 'DELETE'].includes(req.method) ? undefined : Buffer.concat(chunks),
    })
    let transport = sessions.get(req.headers['mcp-session-id'])
    if (!transport) {
      const made = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (id) => sessions.set(id, made),
      })
      transport = made
      await weatherServer().connect(transport)
    }
    const response = await transport.handleRequest(request)
    res.writeHead(response.status, Object.fromEntries(response.headers))
    if (!response.body) return res.end()
    const reader = response.body.getReader()
    req.on('close', () => reader.cancel().catch(() => {}))
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      res.write(value)
    }
    res.end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return {
    port,
    /* For Chrome: these names, on the default https port, go to this server. */
    resolverRules: SHOWCASE_HOSTS.map((host) => `MAP ${host}:443 127.0.0.1:${port}`).join(', '),
    close: () => {
      for (const transport of sessions.values()) transport.close().catch(() => {})
      server.closeAllConnections()
      server.close()
    },
  }
}
