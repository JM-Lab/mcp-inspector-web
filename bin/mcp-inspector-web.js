#!/usr/bin/env node
/*
 * Runs the inspector page on your own computer: npx mcp-inspector-web [--port 8787] [--no-open] [--version]
 *
 * For people who would rather not use a hosted copy. It is the same page: it serves the page
 * and the built files on 127.0.0.1 and nothing else, so the browser still talks to each MCP server directly,
 * and the same CORS rules apply (the page's origin is http://localhost:<port> here).
 */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const USAGE = `Usage: mcp-inspector-web [--port <n>] [--no-open]

Serves MCP Inspector Web on http://localhost and opens it in your browser.

  --port <n>     the port to serve on (8787, or the next free one, when left out)
  --no-open      do not open the browser
  -v, --version  print the version
  -h, --help     print this`
const args = process.argv.slice(2)
/* Before the options are read, so that --help added to any command line answers. */
if (args.includes('-h') || args.includes('--help')) {
  console.log(USAGE)
  process.exit(0)
}
/* An option this command does not have is said, not passed over: --version once started the server. */
let options
try {
  options = parseArgs({
    args,
    options: { port: { type: 'string' }, 'no-open': { type: 'boolean' }, version: { type: 'boolean', short: 'v' }, help: { type: 'boolean', short: 'h' } },
  }).values
} catch (error) {
  console.error(error.message + '\n\n' + USAGE)
  process.exit(1)
}
/* -hv and the like: the letters of one word, which the look above does not see. */
if (options.help) {
  console.log(USAGE)
  process.exit(0)
}
if (options.version) {
  console.log(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version)
  process.exit(0)
}
/* An empty PORT is no PORT. An empty --port is a mistake, and is said like any other. */
const requestedPort = options.port ?? (process.env.PORT || undefined)
/* --port 0 takes any free port (the tests use it). A port that is not one (abc, 70000) is said and stops, rather than another being used. */
if (requestedPort != null && !(/^\d+$/.test(requestedPort) && Number(requestedPort) <= 65535)) {
  console.error('Not a port: ' + requestedPort + ' (give 0 to 65535)')
  process.exit(1)
}
let port = requestedPort != null ? Number(requestedPort) : 8787
const opensBrowser = !options['no-open']

/*
 * The frame page opens with no origin even where a page of another site puts it in a frame of its own (sandbox), and only this
 * page may put it in a frame (frame-ancestors). The frame page checks for itself too (src/app-screen.js); this is the second layer.
 */
const FRAME_POLICY = "sandbox allow-scripts allow-forms; frame-ancestors 'self'"
/* The page is the demo page of the repository, so that what npm run demo shows and what this command shows are one file. */
const pageFile = join(root, 'demo/index.html')
const servedFiles = {
  '/': [pageFile, 'text/html; charset=utf-8'],
  '/index.html': [pageFile, 'text/html; charset=utf-8'],
  '/mcp-inspector.js': [join(root, 'dist/mcp-inspector.js'), 'text/javascript; charset=utf-8'],
  '/mcp-inspector.css': [join(root, 'dist/mcp-inspector.css'), 'text/css; charset=utf-8'],
  '/mcp-app-frame.html': [join(root, 'dist/mcp-app-frame.html'), 'text/html; charset=utf-8', FRAME_POLICY],
}
if (!existsSync(servedFiles['/mcp-inspector.js'][0])) {
  console.error('dist/ is missing. Run `npm run build` first.')
  process.exit(1)
}
if (!existsSync(pageFile)) {
  console.error('demo/index.html is missing, so there is no page to serve.')
  process.exit(1)
}

/* A file is read as the kind it is sent as, and never as a page because its bytes look like one. */
const AS_SENT = { 'x-content-type-options': 'nosniff' }
const server = createServer(async (req, res) => {
  /* The files are only read: any other method gets a no, so nothing mistakes this for a server that takes what it is sent. */
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain', allow: 'GET, HEAD', ...AS_SENT })
    res.end('method not allowed')
    return
  }
  try {
    /* Inside the try: a request line that is no address (//) throws here, and outside it that would end the process. */
    const path = new URL(req.url, 'http://localhost').pathname
    const servedFile = servedFiles[path]
    if (!servedFile) throw new Error('not found')
    const [filePath, contentType, policy] = servedFile
    const body = await readFile(filePath)
    res.writeHead(200, policy ? { 'content-type': contentType, 'content-security-policy': policy, ...AS_SENT } : { 'content-type': contentType, ...AS_SENT })
    res.end(body)
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain', ...AS_SENT })
    res.end('not found')
  }
})

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE' && options.port == null && port < 65535) {
    port++
    server.listen(port, '127.0.0.1')
  } else {
    console.error(error.message)
    process.exit(1)
  }
})
server.on('listening', () => {
  const url = 'http://localhost:' + server.address().port
  console.log('MCP Inspector Web: ' + url + '\nThe browser connects to each MCP server directly, so a server must allow this origin (CORS). Ctrl+C to stop.')
  if (!opensBrowser) return
  const [opener, ...openerArgs] = process.platform === 'darwin' ? ['open'] : process.platform === 'win32' ? ['cmd', '/c', 'start', ''] : ['xdg-open']
  spawn(opener, [...openerArgs, url], { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref()
})
server.listen(port, '127.0.0.1')
