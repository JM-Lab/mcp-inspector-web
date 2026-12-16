/*
 * The command line side: bin/mcp-inspector-web.js (npx mcp-inspector-web) and scripts/featured.js.
 * Both run against servers on 127.0.0.1 only; nothing here reaches the internet.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FRAME_PAGE } from '../src/app-screen.js'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { FEATURED, featuredFile, lookup, opens } from '../scripts/featured.js'
import BUILT_IN from '../src/featured-list.js'

const bin = new URL('../bin/mcp-inspector-web.js', import.meta.url).pathname
const built = existsSync(new URL('../dist/mcp-inspector.js', import.meta.url))

function startCliAndWaitForAddress(args) {
  const child = spawn(process.execPath, [bin, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  return new Promise((resolve, reject) => {
    let out = ''
    child.stdout.on('data', (chunk) => {
      out += chunk
      const address = out.match(/http:\/\/localhost:(\d+)/)
      if (address) resolve({ child, base: address[0] })
    })
    child.on('exit', (code) => reject(new Error('exited ' + code + ': ' + out)))
    setTimeout(() => reject(new Error('no address printed: ' + out)), 10000)
  })
}

test('cli: --help says how to use it', async () => {
  const child = spawn(process.execPath, [bin, '--help'])
  let out = ''
  child.stdout.on('data', (chunk) => {
    out += chunk
  })
  const code = await new Promise((resolve) => child.on('exit', resolve))
  assert.equal(code, 0)
  assert.match(out, /Usage: mcp-inspector-web \[--port <n>\] \[--no-open\]/)
})

test('cli: serves the page and the built files on localhost, nothing else', { skip: !built && 'run npm run build first' }, async () => {
  const { child, base } = await startCliAndWaitForAddress(['--no-open', '--port', '0'])
  try {
    const page = await fetch(base + '/')
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /<div id="mcpi">/)
    assert.match(html, /<script src="mcp-inspector\.js" defer>/)
    assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,%3Csvg /, 'the small logo is its icon, in the page')
    const js = await fetch(base + '/mcp-inspector.js')
    assert.equal(js.status, 200)
    assert.match(js.headers.get('content-type'), /javascript/)
    assert.equal((await fetch(base + '/mcp-inspector.css')).status, 200)
    /* Tools' screens open, from the frame page served here, as it was built. */
    assert.match(html, /appFrame: 'mcp-app-frame\.html'/)
    const frame = await fetch(base + '/mcp-app-frame.html')
    assert.match(frame.headers.get('content-type') || '', /^text\/html/)
    /* With no origin even in another site's frame without a sandbox, and in no frame but this page's. */
    assert.equal(frame.headers.get('content-security-policy'), "sandbox allow-scripts allow-forms; frame-ancestors 'self'")
    assert.equal(await frame.text(), FRAME_PAGE)
    assert.equal(page.headers.get('content-security-policy'), null, 'the page itself is not sandboxed')
    for (const path of ['/package.json', '/../package.json', '/src/app.js', '/bin/mcp-inspector-web.js']) {
      assert.equal((await fetch(base + path)).status, 404, path + ' is not served')
    }
    /* A request line no address can be made of (any page in the browser can send one here) is answered, and the server goes on. */
    assert.equal((await fetch(base + '//')).status, 404)
    assert.equal((await fetch(base + '/')).status, 200, 'still serving')
  } finally {
    child.kill()
  }
})

test(
  'cli: a port that is not one is said and stops; a port in use moves on to the next unless --port asked for that one',
  { skip: !built && 'run npm run build first' },
  async () => {
    const run = (args: string[], env: Record<string, string> = {}) =>
      new Promise<{ code: number | null; err: string }>((resolve) => {
        const child = spawn(process.execPath, [bin, ...args, '--no-open'], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
        let err = ''
        child.stderr.on('data', (chunk) => {
          err += chunk
        })
        child.on('exit', (code) => resolve({ code, err }))
        setTimeout(() => child.kill(), 5000)
      })
    for (const bad of ['abc', '70000', '-1', '1.5']) {
      const result = await run(['--port', bad])
      assert.equal(result.code, 1, bad)
      assert.match(result.err, new RegExp('Not a port: ' + bad.replace('.', '\\.')), bad)
    }
    assert.equal((await run([], { PORT: 'abc' })).code, 1, 'PORT is checked the same way')
    /* A port already taken: PORT moves on to the next free one, --port stops with the reason. */
    const taken = http.createServer().listen(0, '127.0.0.1')
    await new Promise((resolve) => taken.once('listening', resolve))
    const busy = (taken.address() as { port: number }).port
    try {
      const { child, base } = await (async () => {
        const child = spawn(process.execPath, [bin, '--no-open'], { env: { ...process.env, PORT: String(busy) }, stdio: ['ignore', 'pipe', 'pipe'] })
        const base: string = await new Promise((resolve, reject) => {
          let out = ''
          child.stdout.on('data', (chunk) => {
            out += chunk
            const address = out.match(/http:\/\/localhost:(\d+)/)
            if (address) resolve(address[0])
          })
          child.on('exit', (code) => reject(new Error('exited ' + code)))
        })
        return { child, base }
      })()
      assert.notEqual(base, 'http://localhost:' + busy)
      child.kill()
      const result = await run(['--port', String(busy)])
      assert.equal(result.code, 1)
      assert.match(result.err, /EADDRINUSE|in use/)
    } finally {
      taken.close()
    }
  },
)

test('featured: the built-in list is in the order of FEATURED', () => {
  assert.deepEqual(
    BUILT_IN.servers.map((server: { id: string }) => server.id),
    FEATURED.map(([name]) => name).filter((name) => BUILT_IN.servers.some((server: { id: string }) => server.id === name)),
  )
})

test('featured: every entry is a registry name, listed once', () => {
  const names = FEATURED.map(([name]) => name)
  assert.equal(new Set(names).size, names.length)
  for (const [name, title, want, icon] of FEATURED) {
    assert.match(name, /^[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+$/, name)
    assert.ok(title, name + ' has a display name')
    if (want) assert.match(want, /^https:\/\//, name + ' remote')
    if (icon) assert.match(icon, /^https:\/\//, name + ' icon')
  }
})

test('featured: lookup keeps the active entry of that exact name; opens asks as a browser would, with no auth', async () => {
  /* Each path is a server that goes wrong in one way; /open is one a browser page can use. */
  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith('/v0/servers')) {
      res.setHeader('content-type', 'application/json')
      const entry = (name, status) => ({ server: { name, remotes: [] }, _meta: { 'io.modelcontextprotocol.registry/official': { status } } })
      return res.end(JSON.stringify({ servers: [entry('a/x-old', 'active'), entry('a/x', 'deprecated'), entry('a/x', 'active'), entry('a/gone', 'deleted')] }))
    }
    const path = req.url
    const origin = req.headers.origin
    if (path === '/other-origin') res.setHeader('access-control-allow-origin', 'https://elsewhere.example')
    else res.setHeader('access-control-allow-origin', origin || '*')
    if (req.method === 'OPTIONS') {
      if (path === '/preflight-refused') {
        res.statusCode = 403
        return res.end()
      }
      const asked = String(req.headers['access-control-request-headers'] || '')
      res.setHeader('access-control-allow-methods', 'POST, GET, DELETE')
      res.setHeader(
        'access-control-allow-headers',
        path === '/no-session-header' && asked.includes('mcp-session-id') ? 'content-type' : path === '/any-header' ? '*' : asked,
      )
      res.statusCode = 204
      return res.end()
    }
    let body = ''
    for await (const chunk of req) body += chunk
    const message = JSON.parse(body)
    if (path === '/locked') {
      res.statusCode = 401
      return res.end()
    }
    res.setHeader('mcp-session-id', 's-1')
    if (message.method === 'initialize') {
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { serverInfo: { name: 't' } } }))
    }
    if (message.method === 'notifications/initialized') {
      res.statusCode = 202
      return res.end()
    }
    if (path === '/key-after-hello') {
      res.statusCode = 401
      return res.end()
    }
    if (req.headers['mcp-session-id'] !== 's-1') {
      res.statusCode = 400
      return res.end()
    }
    res.setHeader('content-type', 'text/event-stream')
    res.end('event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [] } }) + '\n\n')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const hit = await lookup('a/x', base + '/v0/servers')
    assert.equal(hit.name, 'a/x')
    assert.equal(await lookup('a/gone', base + '/v0/servers'), null, 'a deleted entry is left out')
    assert.equal(await lookup('a/none', base + '/v0/servers'), null)
    assert.equal(await opens(base + '/open', 'https://example.com'), true)
    assert.equal(await opens(base + '/any-header', 'https://example.com'), true, 'allow-headers * allows them all')
    assert.equal(await opens(base + '/locked', 'https://example.com'), false)
    assert.equal(await opens(base + '/other-origin', 'https://example.com'), false, 'CORS must allow this origin')
    assert.equal(await opens(base + '/preflight-refused', 'https://example.com'), false, 'the browser asks first and stops at a refusal')
    assert.equal(await opens(base + '/no-session-header', 'https://example.com'), false, 'the session header must be allowed for the next requests')
    assert.equal(await opens(base + '/key-after-hello', 'https://example.com'), false, 'a key asked for after initialize')
    assert.equal(await opens('http://127.0.0.1:1/none', 'https://example.com'), false, 'no server is not an error')
  } finally {
    server.close()
  }
})

test('featured: featuredFile writes JSON, or for a .js file a module formatted like src/', async () => {
  const list = { asOf: '2026-12-13', servers: [{ id: 'a/b', url: 'https://a.example/mcp' }] }
  assert.deepEqual(JSON.parse(await featuredFile('out/featured.json', list)), list)
  const code = await featuredFile(new URL('../src/featured-list.js', import.meta.url).pathname, list)
  assert.match(code, /^\/\* The built-in featured list, written by scripts\/featured\.js/)
  assert.match(code, /export default \{\n {2}asOf: '2026-12-13',/)
  const { default: read } = await import('data:text/javascript,' + encodeURIComponent(code))
  assert.deepEqual(read, list)
})

test('dist holds only what the build writes', async () => {
  const { readdirSync } = await import('node:fs')
  assert.deepEqual(readdirSync(new URL('../dist/', import.meta.url)).sort(), [
    'THIRD-PARTY-LICENSES.txt',
    'mcp-add-to-ai.js',
    'mcp-app-frame.html',
    'mcp-inspector.css',
    'mcp-inspector.js',
  ])
})

test('every bundle starts with the MIT notice, since a bundle is often copied on its own', async () => {
  const { readFileSync } = await import('node:fs')
  for (const bundle of ['dist/mcp-inspector.js', 'dist/mcp-add-to-ai.js', 'dist/mcp-inspector.css']) {
    const head = readFileSync(new URL('../' + bundle, import.meta.url), 'utf8').slice(0, 300)
    assert.match(head, /^\/\*! mcp-inspector-web \d+\.\d+\.\d+ \| MIT License \| Copyright \(c\) 2026 Jemin Huh/, bundle)
  }
})

test('scripts/serve.js (npm run demo): serves demo/ to this computer only, and nothing outside demo/', async () => {
  const { createServer } = await import('node:net')
  const { networkInterfaces } = await import('node:os')
  /* A free port, so the test never meets a demo someone left running on 8787. */
  const port: number = await new Promise((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const freePort = (probe.address() as { port: number }).port
      probe.close(() => resolve(freePort))
    })
  })
  const serve = new URL('../scripts/serve.js', import.meta.url).pathname
  const child = spawn(process.execPath, [serve], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    await new Promise<void>((resolve, reject) => {
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('localhost:' + port)) resolve()
      })
      child.on('exit', (code) => reject(new Error('exited ' + code)))
    })
    const page = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(page.status, 200)
    assert.match(await page.text(), /MCP Inspector Web/)
    for (const path of ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json'])
      assert.equal((await fetch(`http://127.0.0.1:${port}${path}`)).status, 404, path)
    assert.equal((await fetch(`http://127.0.0.1:${port}//`)).status, 404, 'a request line that is no address')
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200, 'still serving')
    /* Another computer would come in on this one's network address: nothing listens there. */
    const lan = Object.values(networkInterfaces())
      .flat()
      .find((address) => address && address.family === 'IPv4' && !address.internal)
    if (lan) await assert.rejects(fetch(`http://${lan.address}:${port}/`, { signal: AbortSignal.timeout(3000) }))
  } finally {
    child.kill()
  }
})

test('featured.js runs as a script from a folder whose path has a space or Korean letters in it', async () => {
  const { cpSync, mkdtempSync, rmSync, symlinkSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const root = new URL('..', import.meta.url).pathname
  const dir = join(mkdtempSync(join(tmpdir(), 'mcpi-')), 'a b 폴더')
  try {
    for (const folder of ['scripts', 'src']) cpSync(join(root, folder), join(dir, folder), { recursive: true })
    cpSync(join(root, 'package.json'), join(dir, 'package.json'))
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'))
    /* An unknown option stops it before any network: reaching that check shows the script part ran (it once did nothing and exited 0). */
    const { spawnSync } = await import('node:child_process')
    const result = spawnSync(process.execPath, [join(dir, 'scripts/featured.js'), '--no-such-option'], { encoding: 'utf8' })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Unknown option '--no-such-option'/)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
  }
})
