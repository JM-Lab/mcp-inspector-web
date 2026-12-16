/* Serves demo/ on http://localhost:8787 for trying the inspector locally. Only this computer can reach it (127.0.0.1). */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join, extname, dirname, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const demoDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'demo')
const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' }
const port = Number(process.env.PORT) || 8787
createServer(async (req, res) => {
  try {
    /* Inside the try: a request line that is no address (//) throws here, and outside it that would end the process. */
    const path = normalize(new URL(req.url, 'http://x').pathname).replace(/^(\.\.[/\\])+/, '')
    const file = join(demoDir, path === '/' ? 'index.html' : path)
    const body = await readFile(file)
    const headers = { 'content-type': contentTypes[extname(file)] || 'application/octet-stream' }
    /* The frame page with the header the README recommends, as npx mcp-inspector-web sends it. */
    if (path === '/mcp-app-frame.html') headers['content-security-policy'] = "sandbox allow-scripts allow-forms; frame-ancestors 'self'"
    res.writeHead(200, headers)
    res.end(body)
  } catch {
    res.writeHead(404)
    res.end('not found')
  }
}).listen(port, '127.0.0.1', () => console.log('MCP Inspector Web demo: http://localhost:' + port))
