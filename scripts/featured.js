#!/usr/bin/env node
/*
 * Builds the featured list: the "Well known" and "No auth needed" servers of the registry panel.
 * The official MCP Registry has no popularity order, so each name below (a registry name) is looked up one by one
 * for its remote address, description and icon. Only official entries in namespaces the registry verified
 * (com.notion, app.linear, io.github.<org>) are listed.
 * Each server is asked as a browser would, with no auth: the CORS preflight, initialize, then tools/list. Whether all of that works is
 * written to `open`. Entries that left the registry or lost their remote are dropped with a warning. If none can be fetched the file is left alone.
 *
 * The built-in list is src/featured-list.js (written when --out ends in .js). A page can make its own featured.json the same way:
 *   node scripts/featured.js --out featured.json --origin https://example.com
 */
import { realpathSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { registryCard, REGISTRY, isActive } from '../src/lib.js'
import { CLIENT_INFO } from '../src/conn.js'

/**
 * [registry name, display name, remote to use when there are several, favicon of the company site when the registry has no icon]
 * Best known first, and among them the ones a browser page can sign in to. The first opens with no auth: it is the one opened at the start.
 */
export const FEATURED = [
  ['com.microsoft/microsoft-learn-mcp', 'Microsoft Learn'],
  ['co.huggingface/hf-mcp-server', 'Hugging Face', 'https://huggingface.co/mcp'],
  ['io.github.github/github-mcp-server', 'GitHub', '', 'https://github.com/favicon.ico'],
  ['com.notion/mcp', 'Notion', '', 'https://www.notion.so/images/favicon.ico'],
  ['app.linear/linear', 'Linear', 'https://mcp.linear.app/mcp'],
  ['com.figma.mcp/mcp', 'Figma', '', 'https://www.figma.com/favicon.ico'],
  ['com.atlassian/atlassian-mcp-server', 'Atlassian'],
  ['com.canva.mcp/mcp', 'Canva', '', 'https://www.canva.com/favicon.ico'],
  ['com.paypal.mcp/mcp', 'PayPal', '', 'https://www.paypal.com/favicon.ico'],
  ['com.postman/postman-mcp-server', 'Postman', 'https://mcp.postman.com/mcp', 'https://www.postman.com/favicon.ico'],
  ['io.github.miroapp/mcp-server', 'Miro', '', 'https://miro.com/favicon.ico'],
  ['io.github.grafana/mcp-grafana', 'Grafana', '', 'https://grafana.com/favicon.ico'],
  [
    'io.github.mapbox/mcp-server',
    'Mapbox',
    '',
    'https://cdn.prod.website-files.com/6050a76fa6a633d5d54ae714/6050ac000ff99b5cdba92d07_mapbox_favicon_32x32%202.png',
  ],
  ['com.wix/mcp', 'Wix', '', 'https://www.wix.com/favicon.ico'],
  ['com.amplitude/mcp-server', 'Amplitude', 'https://mcp.amplitude.com/mcp', 'https://amplitude.com/favicon.ico'],
  ['com.mermaidchart/mermaid-mcp', 'Mermaid Chart', '', 'https://www.mermaidchart.com/favicon.ico'],
  ['io.github.PagerDuty/pagerduty-mcp', 'PagerDuty', '', 'https://www.pagerduty.com/favicon.ico'],
  ['com.zapier/mcp', 'Zapier', '', 'https://zapier.com/favicon.ico'],
  ['io.github.upstash/context7', 'Context7'],
  ['ai.exa/exa', 'Exa'],
  ['dev.svelte/mcp', 'Svelte', '', 'https://svelte.dev/favicon.png'],
  ['com.wolfram/mcp', 'Wolfram', '', 'https://www.wolfram.com/favicon.ico'],
  ['com.stripe/mcp', 'Stripe', '', 'https://stripe.com/favicon.ico'],
  ['io.github.getsentry/sentry-mcp', 'Sentry'],
  ['com.gitlab/mcp', 'GitLab', '', 'https://gitlab.com/favicon.ico'],
  ['com.supabase/mcp', 'Supabase'],
  ['com.vercel/vercel-mcp', 'Vercel', '', 'https://vercel.com/favicon.ico'],
  ['com.stackoverflow.mcp/mcp', 'Stack Overflow', '', 'https://stackoverflow.com/favicon.ico'],
  ['com.airtable/mcp', 'Airtable', '', 'https://airtable.com/favicon.ico'],
  ['com.monday/monday.com', 'monday.com', '', 'https://monday.com/favicon.ico'],
  ['io.github.zoom/zoom-meetings', 'Zoom', '', 'https://zoom.us/favicon.ico'],
  ['com.neon/mcp', 'Neon', '', 'https://neon.com/favicon.ico'],
  ['io.prisma/mcp', 'Prisma', '', 'https://www.prisma.io/favicon.ico'],
  ['com.posthog/mcp', 'PostHog', '', 'https://posthog.com/favicon.ico'],
  ['com.digitalocean/mcp', 'DigitalOcean', '', 'https://avatars.githubusercontent.com/u/4650108?v=4'],
  ['com.webflow/mcp', 'Webflow', '', 'https://webflow.com/favicon.ico'],
]

const sleep = (ms) => new Promise((wake) => setTimeout(wake, ms))

export async function lookup(name, registry = REGISTRY) {
  const json = await (await fetch(`${registry}?version=latest&limit=20&search=${encodeURIComponent(name)}`)).json()
  /* Only an active entry: a deprecated or deleted one is left out of the list. */
  const match = (json.servers || [])
    .filter(isActive)
    .map((entry) => entry.server || entry)
    .find((server) => server.name === name)
  return match || null
}

/* What a browser asks first, before a request it cannot send as is: may this origin POST with these headers? */
async function preflight(url, origin, headers) {
  const response = await fetch(url, {
    method: 'OPTIONS',
    headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': headers.join(',') },
    signal: AbortSignal.timeout(15000),
  })
  const allowedOrigin = response.headers.get('access-control-allow-origin')
  const allowedHeaders = (response.headers.get('access-control-allow-headers') || '').toLowerCase().split(/\s*,\s*/)
  return (
    response.ok && (allowedOrigin === '*' || allowedOrigin === origin) && headers.every((name) => allowedHeaders.includes('*') || allowedHeaders.includes(name))
  )
}

async function post(url, origin, headers, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', origin }, headers),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  const allowedOrigin = response.headers.get('access-control-allow-origin')
  const text = await response.text()
  return { ok: response.ok && (allowedOrigin === '*' || allowedOrigin === origin), text, session: response.headers.get('mcp-session-id') }
}

/**
 * Whether a browser page on this origin can use the server with no auth: the preflight passes, initialize answers,
 * and tools/list answers too (some servers answer initialize and ask for a key only after).
 */
export async function opens(url, origin) {
  try {
    const protocolVersion = '2025-06-18'
    if (!(await preflight(url, origin, ['content-type']))) return false
    const hello = await post(
      url,
      origin,
      {},
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: CLIENT_INFO } },
    )
    if (!hello.ok || !/"serverInfo"/.test(hello.text)) return false
    const headers = Object.assign({ 'mcp-protocol-version': protocolVersion }, hello.session ? { 'mcp-session-id': hello.session } : {})
    if (!(await preflight(url, origin, ['content-type', ...Object.keys(headers)]))) return false
    await post(url, origin, headers, { jsonrpc: '2.0', method: 'notifications/initialized' })
    const tools = await post(url, origin, headers, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
    return tools.ok && /"tools"\s*:\s*\[/.test(tools.text)
  } catch {
    return false
  }
}

/** The file to write: JSON, or for a .js file (the built-in list) a module that exports it, formatted as the rest of src/. */
export async function featuredFile(outFile, list) {
  const json = JSON.stringify(list, null, 1)
  if (!outFile.endsWith('.js')) return json + '\n'
  const prettier = await import('prettier')
  const code = `/* The built-in featured list, written by scripts/featured.js (npm run featured). Do not edit by hand. */\nexport default ${json}\n`
  return prettier.format(code, Object.assign({}, await prettier.resolveConfig(outFile), { filepath: outFile }))
}

/* Run as a script (not imported by the tests). Compared as paths, so a checkout path with a space or non-ASCII letters works. */
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]))) {
  const { values } = parseArgs({
    options: { out: { type: 'string', default: 'src/featured-list.js' }, origin: { type: 'string', default: 'https://example.com' } },
  })
  const outFile = resolve(values.out)
  const servers = []
  for (const [name, title, wantedRemote, icon] of FEATURED) {
    try {
      const entry = await lookup(name)
      if (!entry) {
        console.warn(`[featured] ${name}: not in the registry, dropped`)
        continue
      }
      if (wantedRemote) entry.remotes = (entry.remotes || []).filter((remote) => remote.url === wantedRemote)
      const card = registryCard(entry)
      if (!card) {
        console.warn(`[featured] ${name}: no usable remote, dropped`)
        continue
      }
      card.name = title || card.name
      card.desc = card.desc.replace(/\s*[\u2013\u2014\u00b7]\s*/g, ', ') /* the demo site's text rules have no dashes or middle dots */
      card.icon = card.icon || icon || ''
      card.open = await opens(card.url, values.origin)
      if (card.open) Object.assign(card, { hint: '', hintValue: '', needs: [] })
      servers.push(card)
      console.log(`[featured] ${name}: ${card.url}${card.open ? ' (opens with no auth)' : ''}`)
    } catch (error) {
      console.warn(`[featured] ${name}: fetch failed, dropped. ${error.message}`)
    }
    await sleep(300)
  }
  if (!servers.length) {
    console.error('[featured] nothing fetched, file left alone')
    process.exit(2)
  }
  const asOf = new Date().toISOString().slice(0, 10)
  writeFileSync(outFile, await featuredFile(outFile, { asOf, servers }))
  console.log(`[featured] ${servers.length} servers (${servers.filter((server) => server.open).length} open with no auth) -> ${outFile}`)
  process.exit(servers.length === FEATURED.length ? 0 : 1)
}
