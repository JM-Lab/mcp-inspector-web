#!/usr/bin/env node
/*
 * Runs the inspector page on your own computer: npx mcp-inspector-web [--port 8787] [--no-open]
 *
 * For people who would rather not use a hosted copy. It is the same page: it serves the built
 * files on 127.0.0.1 and nothing else, so the browser still talks to each MCP server directly,
 * and the same CORS rules apply (the page's origin is http://localhost:<port> here).
 */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
if (args.includes('-h') || args.includes('--help')) {
  console.log('Usage: mcp-inspector-web [--port <n>] [--no-open]\n\nServes MCP Inspector Web on http://localhost and opens it in your browser.')
  process.exit(0)
}
const portArg = args.indexOf('--port')
const requestedPort = portArg >= 0 ? args[portArg + 1] : process.env.PORT
/* --port 0 takes any free port (the tests use it). A port that is not one (abc, 70000) is said and stops, rather than another being used. */
if (requestedPort != null && requestedPort !== '' && !(/^\d+$/.test(requestedPort) && Number(requestedPort) <= 65535)) {
  console.error('Not a port: ' + requestedPort + ' (give 0 to 65535)')
  process.exit(1)
}
let port = requestedPort != null && requestedPort !== '' ? Number(requestedPort) : 8787
const opensBrowser = !args.includes('--no-open')

/*
 * The frame page opens with no origin even where a page of another site puts it in a frame of its own (sandbox), and only this
 * page may put it in a frame (frame-ancestors). The frame page checks for itself too (src/app-screen.js); this is the second layer.
 */
const FRAME_POLICY = "sandbox allow-scripts allow-forms; frame-ancestors 'self'"
const servedFiles = {
  '/mcp-inspector.js': [join(root, 'dist/mcp-inspector.js'), 'text/javascript; charset=utf-8'],
  '/mcp-inspector.css': [join(root, 'dist/mcp-inspector.css'), 'text/css; charset=utf-8'],
  '/mcp-app-frame.html': [join(root, 'dist/mcp-app-frame.html'), 'text/html; charset=utf-8', FRAME_POLICY],
}
if (!existsSync(servedFiles['/mcp-inspector.js'][0])) {
  console.error('dist/ is missing. Run `npm run build` first.')
  process.exit(1)
}

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MCP Inspector Web</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 120'%3E%3Crect width='120' height='120' rx='27' fill='%231f6253'/%3E%3Cg transform='translate(57,63) rotate(45) scale(.93)' fill='%23fff'%3E%3Cpath d='M-5.5 48L-18-30Q-18-43-6-43H6Q18-43 18-30L5.5 48Z'/%3E%3Ccircle cx='0' cy='49' r='8'/%3E%3Ccircle cx='-17.7' cy='-28' r='5.6'/%3E%3Ccircle cx='17.7' cy='-28' r='5.6'/%3E%3Ccircle cx='-15.4' cy='-14' r='5.3'/%3E%3Ccircle cx='15.4' cy='-14' r='5.3'/%3E%3Ccircle cx='-13.2' cy='0' r='5'/%3E%3Ccircle cx='13.2' cy='0' r='5'/%3E%3Ccircle cx='-10.9' cy='14' r='4.6'/%3E%3Ccircle cx='10.9' cy='14' r='4.6'/%3E%3Ccircle cx='-6' cy='-44' r='5.6'/%3E%3Ccircle cx='6' cy='-44' r='5.6'/%3E%3Ccircle cx='-15.5' cy='-39.5' r='5.4'/%3E%3Ccircle cx='15.5' cy='-39.5' r='5.4'/%3E%3Cpath d='M-10 34H10' stroke='%231f6253' stroke-width='5'/%3E%3C/g%3E%3Cpath fill='%23fff' d='M29 17Q29 31 43 31Q29 31 29 45Q29 31 15 31Q29 31 29 17Z'/%3E%3C/svg%3E">
<link rel="stylesheet" href="mcp-inspector.css">
<style>
  :root{color-scheme:light dark}
  body{margin:0;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;background:Canvas;color:CanvasText}
  main{max-width:72rem;margin:0 auto;padding:1.5rem 1rem 3rem}
</style>
</head>
<body>
<main><div id="mcpi"><noscript>This page needs JavaScript.</noscript></div></main>
<script>window.MCP_INSPECTOR = { lang: navigator.language.startsWith('ko') ? 'ko' : 'en', appFrame: 'mcp-app-frame.html' }</script>
<script src="mcp-inspector.js" defer></script>
</body>
</html>
`

const server = createServer(async (req, res) => {
  try {
    /* Inside the try: a request line that is no address (//) throws here, and outside it that would end the process. */
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/' || path === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return res.end(page)
    }
    const servedFile = servedFiles[path]
    if (!servedFile) throw new Error('not found')
    const [filePath, contentType, policy] = servedFile
    const body = await readFile(filePath)
    res.writeHead(200, policy ? { 'content-type': contentType, 'content-security-policy': policy } : { 'content-type': contentType })
    res.end(body)
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('not found')
  }
})

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE' && portArg < 0) {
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
