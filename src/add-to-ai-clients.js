/*
 * What each AI client needs to add an MCP server, as plain data (no DOM): the registry lookup, the client list and their formats,
 * and the phone check. The popup (add-to-ai.js) draws this; tests read it directly.
 */
import { withoutEndSlashes } from './end-slashes.js'

export const REGISTRY_API = 'https://registry.modelcontextprotocol.io/v0.1/servers'
const lookups = new Map()

/*
 * Reads one server from the registry (GET {api}/{name}/versions/latest) and keeps the remote a browser and these clients can use:
 * Streamable HTTP over https, with no template variables in the address. Every required or secret header of the remote is
 * kept by name, in headerNames, and header is the first; headerExamples has what the registry says goes in one, when it does.
 * Each name is asked once per page.
 */
export function fromRegistry(name, opts = {}) {
  const api = withoutEndSlashes(opts.registryApi || REGISTRY_API)
  const key = api + ' ' + name
  if (!lookups.has(key)) {
    lookups.set(
      key,
      fetch(api + '/' + encodeURIComponent(name) + '/versions/latest').then(async (res) => {
        /* missing: the registry answered that it has no such server (not worth asking again); other failures can be tried again. */
        if (!res.ok)
          throw Object.assign(new Error((res.status === 404 ? 'Not in the MCP Registry: ' : 'The MCP Registry did not answer (' + res.status + '): ') + name), {
            missing: res.status === 404,
          })
        const body = await res.json()
        /* The latest version can be a deprecated or deleted one; only an active server is offered to add. */
        const status = ((body._meta || {})['io.modelcontextprotocol.registry/official'] || {}).status
        if (status && status !== 'active') throw Object.assign(new Error('Not active in the MCP Registry: ' + name + ' (' + status + ')'), { inactive: true })
        const entry = body.server || body
        const remote = (entry.remotes || []).find(
          (candidate) => candidate && candidate.type === 'streamable-http' && /^https:\/\//.test(candidate.url || '') && !/[{}]/.test(candidate.url),
        )
        if (!remote) throw Object.assign(new Error('No remote address for ' + name), { missing: true })
        const needed = (remote.headers || []).filter((header) => header && header.name && (header.isRequired || header.isSecret))
        const headerNames = needed.map((header) => header.name)
        const examples = needed.filter((header) => header.value).map((header) => [header.name, String(header.value)])
        return {
          url: remote.url,
          name: entry.title || entry.name,
          id: entry.name,
          header: headerNames[0] || '',
          headerNames,
          ...(examples.length ? { headerExamples: Object.fromEntries(examples) } : {}),
        }
      }),
    )
    /* A failed lookup is not kept, so a later try asks again. */
    lookups.get(key).catch(() => lookups.delete(key))
  }
  return lookups.get(key)
}

/** Looked up in the registry when only the server's name (id) is given. */
export const withAddress = (server, opts) =>
  server.url ? Promise.resolve(server) : fromRegistry(server.id || server.registry, opts).then((found) => Object.assign({}, found, server, { url: found.url }))

export const hostOf = (url) => {
  try {
    return new URL(url).host
  } catch (error) {
    return String(url)
  }
}

/* A name MCP clients accept as a key: lower case letters, digits and dashes. */
export function slugOf(server) {
  const from = server.id ? server.id.split('/').pop() : server.name || hostOf(server.url)
  return (
    String(from)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'mcp-server'
  )
}

/* Base64 of UTF-8 text, in the browser and in Node (the tests). */
const base64OfUtf8 = (text) => {
  /* One byte at a time: handed over all at once, a long text is more arguments than a call takes. */
  let bytes = ''
  for (const byte of new TextEncoder().encode(text)) bytes += String.fromCharCode(byte)
  return btoa(bytes)
}
const json = (value) => JSON.stringify(value, null, 2)

/*
 * Client icons, from public packages on jsDelivr at fixed versions: LobeHub's AI brand icons (MIT), vscode-icons (MIT) for
 * VS Code and Visual Studio, and Simple Icons (CC0) for Zed, JetBrains and Warp. A client with none shows its initials.
 * Mono icons are drawn as a mask in the text color, so they show in light and dark pages alike.
 * opts.icons: false leaves them out, or { id: url } replaces some.
 */
const LOBE = 'https://cdn.jsdelivr.net/npm/@lobehub/icons-static-svg@1.106.0/icons/'
const VSCODE_ICONS = 'https://cdn.jsdelivr.net/gh/vscode-icons/vscode-icons@v13.0.0/icons/'
const SIMPLE = 'https://cdn.jsdelivr.net/npm/simple-icons@16.38.1/icons/'
const color = (src) => ({ src })
const mono = (src) => ({ src, mono: true })
export const ICONS = {
  'claude-code': color(LOBE + 'claudecode-color.svg'),
  codex: color(LOBE + 'codex-color.svg'),
  gemini: color(LOBE + 'geminicli-color.svg'),
  'copilot-cli': mono(LOBE + 'githubcopilot.svg'),
  opencode: mono(LOBE + 'opencode.svg'),
  openclaw: color(LOBE + 'openclaw-color.svg'),
  hermes: mono(LOBE + 'nousresearch.svg'),
  goose: mono(LOBE + 'goose.svg'),
  amp: color(LOBE + 'amp-color.svg'),
  qwen: color(LOBE + 'qwen-color.svg'),
  warp: mono(SIMPLE + 'warp.svg'),
  vscode: color(VSCODE_ICONS + 'file_type_vscode.svg'),
  'vscode-insiders': color(VSCODE_ICONS + 'file_type_vscode-insiders.svg'),
  cursor: mono(LOBE + 'cursor.svg'),
  windsurf: mono(LOBE + 'windsurf.svg'),
  'visual-studio': color(VSCODE_ICONS + 'file_type_sln.svg'),
  kiro: color(LOBE + 'kiro-color.svg'),
  zed: mono(SIMPLE + 'zedindustries.svg'),
  jetbrains: mono(SIMPLE + 'jetbrains.svg'),
  junie: color(LOBE + 'junie-color.svg'),
  cline: mono(LOBE + 'cline.svg'),
  kilo: mono(LOBE + 'kilocode.svg'),
  lmstudio: mono(LOBE + 'lmstudio.svg'),
  trae: color(LOBE + 'trae-color.svg'),
  claude: color(LOBE + 'claude-color.svg'),
  chatgpt: mono(LOBE + 'openai.svg'),
  'gemini-app': color(LOBE + 'gemini-color.svg'),
  lechat: color(LOBE + 'mistral-color.svg'),
  perplexity: color(LOBE + 'perplexity-color.svg'),
  'copilot-studio': color(LOBE + 'copilot-color.svg'),
  manus: mono(LOBE + 'manus.svg'),
  replit: color(LOBE + 'replit-color.svg'),
  roo: mono(LOBE + 'roocode.svg'),
  kimi: color(LOBE + 'kimi-color.svg'),
  antigravity: color(LOBE + 'antigravity-color.svg'),
  openhands: color(LOBE + 'openhands-color.svg'),
  openwebui: mono(LOBE + 'openwebui.svg'),
  vibe: color(LOBE + 'mistral-color.svg'),
  'amazon-q': color(LOBE + 'aws-color.svg'),
}

/**
 * The header tokens a server needs, by name, once each: given, or from the headers it is set up with, or from what the registry says.
 * Named apart from headerNamesOf in lib.js (every header the inspector sends), since the component stands alone and keeps its own.
 */
export function tokenHeadersOf(server) {
  const names = []
  const given = [server.header, ...(server.headerNames || []), ...Object.keys(server.headers || {}), server.authHeader, server.hint]
  for (const name of given) if (name && !names.some((known) => known.toLowerCase() === String(name).toLowerCase())) names.push(String(name))
  /* A name goes into commands and config files, where $ ` ' and the like would be read by a shell: only plain names are put in. */
  return names.filter((name) => PLAIN_HEADER.test(name))
}
/* It starts with a letter or a digit: a name that starts with - would be read as an option of the command it is put into. */
const PLAIN_HEADER = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const headerOf = (server) => tokenHeadersOf(server)[0] || ''
/** The token itself, when the server came with one (a server set up and tested in the inspector). */
export const secretOf = (server, name = headerOf(server)) => (server.headers && server.headers[name]) || ''

/*
 * The words around the token in a header's value: those the registry gives ("Key {api_key}", in server.headerExamples), else Bearer for
 * Authorization. Several blanks ("Basic {user}:{pass}") are one token. The words go into commands and config files too, so only plain
 * ones are taken: with others, the token stands for the whole value.
 */
const BLANKS = /<[^<>]+>|\$?\{[^{}]+\}/g
const PLAIN_WORDS = /^[A-Za-z0-9 _.:=/-]{0,64}$/
function aroundToken(server, name) {
  const example = String((server.headerExamples || {})[name] || '')
  const blanks = [...example.matchAll(BLANKS)]
  if (!blanks.length) return name.toLowerCase() === 'authorization' ? ['Bearer ', ''] : ['', '']
  const last = blanks[blanks.length - 1]
  const around = [example.slice(0, blanks[0].index), example.slice(last.index + last[0].length)]
  return around.every((words) => PLAIN_WORDS.test(words)) ? around : ['', '']
}

/*
 * The address as a setup holds it. What a shell or a config file would read in it is written as a percent code, which a server takes
 * as the same character: $ and { } (some apps fill ${VAR} from the environment), quotes, ` \ ! ^ | < > and spaces, and a % that
 * starts no code. Every character outside printable ASCII is written as its UTF-8 percent codes too: PowerShell reads curly quotes
 * (U+2018 to U+201E) as quotes, and an address from the registry is not cleaned before it gets here.
 * cmd.exe fills %VAR%, %VAR:~0% and %VAR:a=b% inside quotes too, and a name may start as a code does (%DEEPSEEK_API_KEY%). So what
 * stands between a code and the next % is written as codes as well: its letters, digits and . _ ~ -, not the marks that part an
 * address (/ ? & and the like), and not where an = stands before any colon, which no name has. Between two % there is then one code
 * and no letter after it: %CD%, a code and a name at once, cannot be written another way and stays.
 * An address from a link can then end no quote in any shell, and name no variable but %CD% in cmd.exe.
 */
const asPercentCode = (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')
export const setupUrl = (url) =>
  String(url)
    .replace(/%(?![0-9A-Fa-f]{2})/g, '%25')
    .replace(/[$`'"\\!^|<>{}\s]/g, asPercentCode)
    .replace(/[^\x21-\x7E]/gu, (char) => (/[\uD800-\uDFFF]/.test(char) && char.length === 1 ? '%EF%BF%BD' : encodeURIComponent(char)))
    .replace(/(%[0-9A-Fa-f]{2})([^%]+)(?=%)/g, (whole, code, between) => (/^[^:]*=/.test(between) ? whole : code + between.replace(/[\w.~-]/g, asPercentCode)))

/*
 * One shell word, for the commands below: as it is when nothing in it is special to a shell, in double quotes when it only has
 * spaces, <, >, ?, & and the like, and in single quotes when it has $ ` " \ ! or ' (inside single quotes nothing is special).
 * always: quote it even when it is safe as it is (the token in an export, so it reads as a value).
 * shell 'powershell': a quote inside single quotes is written twice (sh closes, escapes and opens again), \ and ! are plain, and
 * a comma or @ is quoted, since PowerShell reads a list or a variable in them. Double quotes are kept where they do, as cmd.exe reads those too.
 * PowerShell also reads curly quotes as quotes: a text with one goes in single quotes, with each single one (straight or curly) twice.
 */
export function shq(value, always = false, shell = 'sh') {
  const text = String(value)
  if (shell === 'powershell') {
    if (!always && /^[A-Za-z0-9_%+=:./-]+$/.test(text)) return text
    if (!/[$`"'\u2018-\u201E]/.test(text)) return '"' + text + '"'
    return "'" + text.replace(/['\u2018-\u201B]/g, (quote) => quote + quote) + "'"
  }
  if (!always && /^[A-Za-z0-9_@%+=:,./-]+$/.test(text)) return text
  if (!/[$`"\\!']/.test(text)) return '"' + text + '"'
  return "'" + text.replace(/'/g, "'\\''") + "'"
}

/* A small YAML writer for the few shapes below: maps, lists of maps, and strings (quoted when they need it). */
function yaml(map, indent = '') {
  const scalar = (text) =>
    /^[A-Za-z_][\w./:@-]*$/.test(String(text)) && !/^(true|false|null|yes|no|on|off)$/i.test(String(text)) ? String(text) : JSON.stringify(String(text))
  const lines = []
  for (const [key, value] of Object.entries(map)) {
    if (value == null) continue
    if (Array.isArray(value)) {
      lines.push(indent + key + ':')
      for (const item of value) {
        const itemLines = yaml(item, indent + '    ').split('\n')
        lines.push(indent + '  - ' + itemLines[0].trimStart(), ...itemLines.slice(1))
      }
    } else if (typeof value === 'object') lines.push(indent + key + ':', yaml(value, indent + '  '))
    else lines.push(indent + scalar(key) + ': ' + (typeof value === 'boolean' ? String(value) : scalar(value)))
  }
  return lines.join('\n')
}

/* The groups the popup shows, in order. On a phone, apps come first. */
export const GROUPS = ['agent', 'editor', 'app']

/*
 * Per AI client, how to add this server: [{ id, label, group, kind, link?, file?, code, steps?, settings?, note, get?, check? }]
 *   check  where to see it is connected: a command to type (/mcp), or the key of a string that says where to look
 *   group  agent (terminal agents), editor (editors and IDEs), app (chat apps, set up on their websites)
 *   kind   link (one click, with the file to edit by hand), command, file, or settings (steps, with what to paste)
 *   note   a key of the strings, said under it (a token to put in, OAuth, or why it may not work there)
 *
 * opts.secret: put the server's own token in (only when it has one), so what is copied works as it is.
 * Without it, <token> (or the client's own secret input) stands where the token goes, and a note says to put yours in.
 * Links to share never call this with secret: they go to other people.
 * opts.shell: 'sh' (bash, zsh, and the rest; when left out) or 'powershell', the shell the commands are written for.
 */
export function clientsFor(server, opts = {}) {
  const name = slugOf(server)
  const title = server.name || name
  const url = setupUrl(server.url)
  const names = tokenHeadersOf(server)
  const header = names[0] || ''
  const around = Object.fromEntries(names.map((name) => [name, aroundToken(server, name)]))
  /* By the words around the token, or by the token itself when it was typed with them. */
  const isBearer = (name) =>
    name.toLowerCase() === 'authorization' && ((around[name][0].toLowerCase() === 'bearer ' && !around[name][1]) || /^Bearer\s/i.test(valueOf(name)))
  const placeholderOf = (name) => around[name].join('<token>')
  const valueOf = (name) => (opts.secret && secretOf(server, name)) || placeholderOf(name)
  const secret = opts.secret ? secretOf(server) : ''
  const bearer = isBearer(header)
  const mapOf = (valueFor) => (names.length ? Object.fromEntries(names.map((name) => [name, valueFor(name)])) : undefined)
  const headers = mapOf(valueOf)
  /* An app that takes one header gets the first, and is told which others are left out. */
  const others = names.slice(1)
  /* A shell variable name cannot start with a digit (a server at 10.0.0.5 has the slug 10-0-0-5). */
  const env = (/^[0-9]/.test(name) ? 'MCP_' : '') + name.toUpperCase().replace(/-/g, '_') + '_TOKEN'
  const tokenNote = !header ? (server.oauth ? 'oauth' : '') : names.some((name) => opts.secret && secretOf(server, name)) ? 'secretIn' : 'token'
  /* Codex adds "Bearer " itself, so the variable holds the token alone. */
  const bare = secret.replace(/^Bearer\s+/i, '')
  const mcpServers = (entry) => json({ mcpServers: { [name]: entry } })
  const quoted = (text) => JSON.stringify(text)
  /* In a command, the address and the header are shell words: an address with ?a=1&b=2, or a token with $, stays as it is. */
  const shell = opts.shell === 'powershell' ? 'powershell' : 'sh'
  const shellUrl = shq(url, false, shell)
  const shellHeader = (separator) => names.map((name) => shq(name + separator + valueOf(name), false, shell)).join(' --header ')
  const setEnv = (value) => (shell === 'powershell' ? `$env:${env} = ${shq(value, true, shell)}` : `export ${env}=${shq(value, true)}`)

  /* VS Code asks for the token itself (a password input), so without the token its config holds a reference, not a placeholder. */
  const inputId = (name) => 'token' + (names.indexOf(name) ? '-' + (names.indexOf(name) + 1) : '')
  const asked = names.filter((name) => !(opts.secret && secretOf(server, name)))
  const vsHeaders = mapOf((name) => (opts.secret && secretOf(server, name)) || around[name].join('${input:' + inputId(name) + '}'))
  const vsInputs = asked.length ? asked.map((name) => ({ type: 'promptString', id: inputId(name), description: name, password: true })) : undefined
  const vscode = { name, type: 'http', url, headers: vsHeaders, inputs: vsInputs }
  const vscodeFile = json({ servers: { [name]: { type: 'http', url, headers: vsHeaders } }, inputs: vsInputs })
  const codex = `codex mcp add ${name} --url ${shellUrl}` + (header && bearer ? ' --bearer-token-env-var ' + env : '')
  const plain = { url, headers }
  /* A link to a web page (Kiro) passes through that site, so it never carries the token: <token> stands in its place. */
  const unsent = { url, headers: mapOf(placeholderOf) }
  const base64Json = (value) => encodeURIComponent(base64OfUtf8(JSON.stringify(value)))

  const list = [
    /* ---- Terminal agents ---- */
    {
      id: 'claude-code',
      group: 'agent',
      check: '/mcp',
      get: 'https://code.claude.com',
      label: 'Claude Code',
      kind: 'command',
      code: `claude mcp add --transport http ${name} ${shellUrl}` + (header ? ` --header ${shellHeader(': ')}` : ''),
      note: tokenNote,
    },
    /* Codex sends a token only as Authorization: Bearer, read from an environment variable it is given the name of. */
    {
      id: 'codex',
      group: 'agent',
      check: '/mcp',
      get: 'https://developers.openai.com/codex',
      label: 'Codex CLI',
      kind: 'command',
      code: secret && bearer ? `${setEnv(bare)}\n${codex}` : codex,
      note: !header ? tokenNote : !bearer ? 'noHeader' : secret ? (shell === 'powershell' ? 'codexSecretPowershell' : 'codexSecret') : 'codexToken',
      env,
    },
    {
      id: 'gemini',
      group: 'agent',
      check: '/mcp',
      get: 'https://github.com/google-gemini/gemini-cli',
      label: 'Gemini CLI',
      kind: 'command',
      code: `gemini mcp add --transport http ${name} ${shellUrl}` + (header ? ` --header ${shellHeader(': ')}` : ''),
      note: tokenNote,
    },
    {
      id: 'copilot-cli',
      group: 'agent',
      check: '/mcp',
      get: 'https://github.com/features/copilot/cli',
      label: 'GitHub Copilot CLI',
      kind: 'command',
      code: `copilot mcp add --transport http` + (header ? ` --header ${shellHeader(': ')}` : '') + ` ${name} ${shellUrl}`,
      note: tokenNote,
    },
    /* opencode takes a header as KEY=VALUE, and --global keeps it for every project. */
    {
      id: 'opencode',
      group: 'agent',
      check: 'opencode mcp list',
      get: 'https://opencode.ai',
      label: 'opencode',
      kind: 'command',
      code: `opencode mcp add ${name} --url ${shellUrl} --global` + (header ? ` --header ${shellHeader('=')}` : ''),
      note: tokenNote,
    },
    /* OpenClaw takes a header as KEY=VALUE, and signs in with OAuth through its own login command. */
    {
      id: 'openclaw',
      group: 'agent',
      get: 'https://docs.openclaw.ai',
      label: 'OpenClaw',
      kind: 'command',
      code:
        `openclaw mcp add ${name} --url ${shellUrl} --transport streamable-http` +
        (header ? ` --header ${shellHeader('=')}` : '') +
        (server.oauth && !header ? ` --auth oauth\nopenclaw mcp login ${name}` : ''),
      note: tokenNote,
    },
    /* Hermes Agent's add command has no header option, so a server with a token goes in its config file. */
    header
      ? {
          id: 'hermes',
          group: 'agent',
          get: 'https://hermes-agent.nousresearch.com',
          label: 'Hermes Agent',
          kind: 'file',
          file: '~/.hermes/config.yaml',
          code: yaml({ mcp_servers: { [name]: { url, headers } } }),
          note: tokenNote,
        }
      : {
          id: 'hermes',
          group: 'agent',
          get: 'https://hermes-agent.nousresearch.com',
          label: 'Hermes Agent',
          kind: 'command',
          code: `hermes mcp add ${name} --url ${shellUrl}` + (server.oauth ? ' --auth oauth' : ''),
          note: tokenNote,
        },
    /* Goose: its desktop app takes a goose:// link (a header makes it open the form to check first). */
    {
      id: 'goose',
      group: 'agent',
      get: 'https://goose-docs.ai',
      label: 'Goose',
      kind: 'link',
      link:
        `goose://extension?url=${encodeURIComponent(url)}&type=streamable_http&id=${encodeURIComponent(name)}&name=${encodeURIComponent(title)}` +
        names.map((name) => '&header=' + encodeURIComponent(name + '=' + valueOf(name))).join(''),
      file: '~/.config/goose/config.yaml',
      code: yaml({ extensions: { [name]: { name: title, type: 'streamable_http', uri: url, headers, enabled: true } } }),
      note: tokenNote,
    },
    /* Amp's add command has no header option either; with a token it goes in settings.json. */
    header
      ? {
          id: 'amp',
          group: 'agent',
          get: 'https://ampcode.com',
          label: 'Amp',
          kind: 'file',
          file: '~/.config/amp/settings.json',
          code: json({ 'amp.mcpServers': { [name]: plain } }),
          note: tokenNote,
        }
      : { id: 'amp', group: 'agent', get: 'https://ampcode.com', label: 'Amp', kind: 'command', code: `amp mcp add ${name} ${shellUrl}`, note: tokenNote },
    {
      id: 'qwen',
      group: 'agent',
      check: '/mcp',
      get: 'https://github.com/QwenLM/qwen-code',
      label: 'Qwen Code',
      kind: 'command',
      code: `qwen mcp add --transport http --scope user ${name} ${shellUrl}` + (header ? ` --header ${shellHeader(': ')}` : ''),
      note: tokenNote,
    },
    /* Factory Droid tries OAuth unless told not to; a header token means it is not needed. */
    {
      id: 'droid',
      group: 'agent',
      check: '/mcp',
      get: 'https://factory.ai',
      label: 'Factory Droid',
      kind: 'command',
      code: `droid mcp add ${name} ${shellUrl} --type http` + (header ? ` --header ${shellHeader(': ')} --no-oauth` : ''),
      note: tokenNote,
    },
    {
      id: 'augment',
      group: 'agent',
      get: 'https://www.augmentcode.com',
      label: 'Augment (auggie)',
      kind: 'command',
      code: `auggie mcp add ${name} --transport http --url ${shellUrl}` + (header ? ` --header ${shellHeader(':')}` : ''),
      note: tokenNote,
    },
    /* Crush is set up in crushrc, where mcp add takes a header as two words. */
    {
      id: 'crush',
      group: 'agent',
      get: 'https://github.com/charmbracelet/crush',
      label: 'Crush',
      kind: 'file',
      file: '~/.config/crush/crushrc',
      code: `mcp add ${name} --type http --url ${shq(url, true)}` + names.map((name) => ` --header ${shq(name)} ${shq(valueOf(name), true)}`).join(''),
      note: tokenNote,
    },
    /* Kimi Code CLI: an entry with a url and no transport is an HTTP server. */
    {
      id: 'kimi',
      group: 'agent',
      check: '/mcp',
      get: 'https://github.com/MoonshotAI/kimi-code',
      label: 'Kimi Code CLI',
      kind: 'file',
      file: '~/.kimi-code/mcp.json',
      code: mcpServers(plain),
      note: tokenNote,
    },
    /* Mistral Vibe: without a header its add command signs in with OAuth when the server asks; a header token goes in config.toml. */
    header
      ? {
          id: 'vibe',
          group: 'agent',
          check: '/mcp',
          get: 'https://mistral.ai/products/vibe/',
          label: 'Mistral Vibe',
          kind: 'file',
          file: '~/.vibe/config.toml',
          code: `[[mcp_servers]]\nname = ${quoted(name)}\ntransport = "streamable-http"\nurl = ${quoted(url)}\n\n[mcp_servers.auth]\ntype = "static"\nheaders = { ${names.map((name) => quoted(name) + ' = ' + quoted(valueOf(name))).join(', ')} }`,
          note: tokenNote,
        }
      : {
          id: 'vibe',
          group: 'agent',
          check: '/mcp',
          get: 'https://mistral.ai/products/vibe/',
          label: 'Mistral Vibe',
          kind: 'command',
          code: `vibe mcp add ${name} --url ${shellUrl}`,
          note: tokenNote,
        },
    {
      id: 'openhands',
      group: 'agent',
      check: 'chkOpenhands',
      get: 'https://docs.openhands.dev',
      label: 'OpenHands',
      kind: 'settings',
      steps: 'openhands',
      code: url,
      note: header ? 'tokenField' : server.oauth ? 'oauth' : '',
    },
    { id: 'warp', group: 'agent', get: 'https://www.warp.dev', label: 'Warp', kind: 'settings', steps: 'warp', code: mcpServers(plain), note: tokenNote },

    /* ---- Editors and IDEs ---- */
    {
      id: 'vscode',
      group: 'editor',
      check: 'chkVscode',
      get: 'https://code.visualstudio.com/download',
      label: 'VS Code',
      kind: 'link',
      link: 'vscode:mcp/install?' + encodeURIComponent(JSON.stringify(vscode)),
      file: '.vscode/mcp.json',
      code: vscodeFile,
      note: header && !secret ? 'vscodeToken' : tokenNote,
    },
    {
      id: 'cursor',
      group: 'editor',
      get: 'https://cursor.com/downloads',
      label: 'Cursor',
      kind: 'link',
      link: 'cursor://anysphere.cursor-deeplink/mcp/install?name=' + encodeURIComponent(name) + '&config=' + base64Json(plain),
      file: '~/.cursor/mcp.json',
      code: mcpServers(plain),
      note: tokenNote,
    },
    /* Windsurf names the address serverUrl. */
    {
      id: 'windsurf',
      group: 'editor',
      get: 'https://windsurf.com/download',
      label: 'Windsurf',
      kind: 'file',
      file: '~/.codeium/windsurf/mcp_config.json',
      code: mcpServers({ serverUrl: url, headers }),
      note: tokenNote,
    },
    {
      id: 'vscode-insiders',
      group: 'editor',
      check: 'chkVscode',
      get: 'https://code.visualstudio.com/insiders',
      label: 'VS Code Insiders',
      kind: 'link',
      link: 'vscode-insiders:mcp/install?' + encodeURIComponent(JSON.stringify(vscode)),
      file: '.vscode/mcp.json',
      code: vscodeFile,
      note: header && !secret ? 'vscodeToken' : tokenNote,
    },
    /* Visual Studio's install link is a web page that hands it on; its docs show no headers, so a token may need its settings. */
    {
      id: 'visual-studio',
      group: 'editor',
      get: 'https://visualstudio.microsoft.com/downloads/',
      label: 'Visual Studio',
      kind: 'link',
      link: 'https://vs-open.link/mcp-install?' + encodeURIComponent(JSON.stringify({ name, type: 'http', url })),
      file: '%USERPROFILE%\\.mcp.json',
      code: json({ servers: { [name]: { type: 'http', url, headers } } }),
      note: header ? 'headerUnsure' : tokenNote,
    },
    /* Kiro's install link is a web page too: name, and the server as URL-encoded JSON. */
    {
      id: 'kiro',
      group: 'editor',
      get: 'https://kiro.dev',
      label: 'Kiro',
      kind: 'link',
      link: `https://kiro.dev/launch/mcp/add?name=${encodeURIComponent(name)}&config=${encodeURIComponent(JSON.stringify(unsent))}`,
      file: '~/.kiro/settings/mcp.json',
      code: mcpServers(plain),
      note: tokenNote,
    },
    /* Google Antigravity names the address serverUrl, and takes Streamable HTTP only. */
    {
      id: 'antigravity',
      group: 'editor',
      check: 'chkAntigravity',
      get: 'https://antigravity.google/download',
      label: 'Google Antigravity',
      kind: 'file',
      file: '~/.gemini/config/mcp_config.json',
      code: mcpServers({ serverUrl: url, headers }),
      note: tokenNote,
    },
    {
      id: 'roo',
      group: 'editor',
      check: 'chkRoo',
      get: 'https://github.com/RooCodeInc/Roo-Code',
      label: 'Roo Code',
      kind: 'file',
      file: '.roo/mcp.json',
      code: mcpServers({ type: 'streamable-http', url, headers }),
      note: tokenNote,
    },
    {
      id: 'amazon-q',
      group: 'editor',
      check: 'chkAmazonQ',
      get: 'https://aws.amazon.com/q/developer/',
      label: 'Amazon Q Developer',
      kind: 'settings',
      steps: 'amazonQ',
      code: url,
      note: header ? 'tokenField' : tokenNote,
    },
    {
      id: 'zed',
      group: 'editor',
      get: 'https://zed.dev/download',
      label: 'Zed',
      kind: 'file',
      file: '~/.config/zed/settings.json',
      code: json({ context_servers: { [name]: plain } }),
      note: tokenNote,
    },
    {
      id: 'jetbrains',
      group: 'editor',
      get: 'https://www.jetbrains.com/ai-assistant/',
      label: 'JetBrains AI Assistant',
      kind: 'settings',
      steps: 'jetbrains',
      code: mcpServers({ url }),
      note: header ? 'headerUnsure' : tokenNote,
    },
    {
      id: 'junie',
      group: 'editor',
      get: 'https://www.jetbrains.com/junie/',
      label: 'Junie',
      kind: 'file',
      file: '~/.junie/mcp/mcp.json',
      code: mcpServers(plain),
      note: tokenNote,
    },
    {
      id: 'cline',
      group: 'editor',
      get: 'https://cline.bot',
      label: 'Cline',
      kind: 'command',
      code: `cline mcp add ${name} ${shellUrl} --transport http` + (header ? ` --header ${shellHeader(': ')}` : '') + ' --yes',
      note: tokenNote,
    },
    {
      id: 'kilo',
      group: 'editor',
      get: 'https://kilo.ai',
      label: 'Kilo Code',
      kind: 'file',
      file: '~/.config/kilo/kilo.jsonc',
      code: json({ mcp: { [name]: { type: 'remote', url, headers, enabled: true } } }),
      note: tokenNote,
    },
    {
      id: 'continue',
      group: 'editor',
      get: 'https://continue.dev',
      label: 'Continue',
      kind: 'file',
      file: `.continue/mcpServers/${name}.yaml`,
      code: yaml({
        name: title,
        version: '0.0.1',
        schema: 'v1',
        mcpServers: [{ name: title, type: 'streamable-http', url, requestOptions: headers ? { headers } : undefined }],
      }),
      note: tokenNote,
    },
    /* LM Studio and Trae take the server object as Base64 JSON in their links. */
    {
      id: 'lmstudio',
      group: 'editor',
      get: 'https://lmstudio.ai/download',
      label: 'LM Studio',
      kind: 'link',
      link: `lmstudio://add_mcp?name=${encodeURIComponent(name)}&config=${base64Json(plain)}`,
      file: 'mcp.json',
      code: mcpServers(plain),
      note: tokenNote,
    },
    {
      id: 'trae',
      group: 'editor',
      get: 'https://www.trae.ai/download',
      label: 'Trae',
      kind: 'link',
      link: `trae://trae.ai-ide/mcp-import?type=http&name=${encodeURIComponent(name)}&config=${base64Json(plain)}`,
      file: '.trae/mcp.json',
      code: mcpServers(plain),
      note: tokenNote,
    },

    /* ---- Chat apps, set up on their websites ---- */
    {
      id: 'claude',
      group: 'app',
      label: 'Claude',
      kind: 'settings',
      settings: 'https://claude.ai/customize/connectors',
      steps: 'claude',
      code: url,
      note: header ? 'claudeHeader' : server.oauth ? 'oauth' : '',
    },
    {
      id: 'chatgpt',
      group: 'app',
      label: 'ChatGPT',
      kind: 'settings',
      settings: 'https://chatgpt.com/plugins',
      steps: 'chatgpt',
      code: url,
      note: header ? 'noHeader' : server.oauth ? 'oauth' : '',
    },
    {
      id: 'gemini-app',
      group: 'app',
      label: 'Gemini app',
      kind: 'settings',
      settings: 'https://gemini.google.com/apps',
      steps: 'geminiApp',
      code: url,
      note: header ? 'noHeader' : 'geminiOauth',
    },
    {
      id: 'lechat',
      group: 'app',
      label: 'Mistral Le Chat',
      kind: 'settings',
      settings: 'https://chat.mistral.ai',
      steps: 'lechat',
      code: url,
      note: header ? 'tokenField' : server.oauth ? 'oauth' : '',
    },
    {
      id: 'perplexity',
      group: 'app',
      label: 'Perplexity',
      kind: 'settings',
      settings: 'https://www.perplexity.ai/computer/plugins',
      steps: 'perplexity',
      code: url,
      note: header ? 'tokenField' : server.oauth ? 'oauth' : '',
    },
    {
      id: 'copilot-studio',
      group: 'app',
      label: 'Copilot Studio',
      kind: 'settings',
      settings: 'https://copilotstudio.microsoft.com',
      steps: 'copilotStudio',
      code: url,
      note: header ? 'tokenField' : server.oauth ? 'oauth' : '',
    },
    /* Replit's install link is a web page: the server as Base64 JSON. It passes through replit.com, so it never carries the token. */
    {
      id: 'replit',
      group: 'app',
      check: 'chkReplit',
      get: 'https://replit.com',
      label: 'Replit',
      kind: 'link',
      link:
        'https://replit.com/integrations?mcp=' +
        base64Json({ displayName: title, baseUrl: url, headers: names.length ? names.map((name) => ({ key: name, value: placeholderOf(name) })) : undefined }),
      file: 'Settings → Integrations → Add custom → Add personal MCP server',
      code: url,
      note: header ? 'tokenField' : server.oauth ? 'oauth' : '',
    },
    {
      id: 'librechat',
      group: 'app',
      check: 'chkLibrechat',
      get: 'https://www.librechat.ai',
      label: 'LibreChat',
      kind: 'settings',
      steps: 'librechat',
      code: url,
      note: header ? 'tokenField' : server.oauth ? 'oauth' : '',
    },
    {
      id: 'openwebui',
      group: 'app',
      get: 'https://openwebui.com',
      label: 'Open WebUI',
      kind: 'settings',
      steps: 'openwebui',
      code: url,
      note: header ? 'tokenField' : server.oauth ? 'oauth' : '',
    },
    {
      id: 'manus',
      group: 'app',
      label: 'Manus',
      kind: 'settings',
      settings: 'https://manus.im',
      steps: 'manus',
      code: url,
      note: header ? 'tokenField' : server.oauth ? 'oauth' : '',
    },
  ]
  /* App links (not web pages) carry the token and open an app on this computer, so they are not ones to send anyone. */
  const anySecret = opts.secret && names.some((name) => secretOf(server, name))
  if (anySecret) for (const client of list) if (client.kind === 'link' && !/^https:/.test(client.link)) client.secretInLink = true
  /* What each app leaves out: Codex sends only Authorization, and an app with one token field takes one header. */
  for (const client of list) {
    if (client.id === 'codex' && bearer) {
      client.dropped = names.filter((name) => !isBearer(name))
      client.droppedNote = 'onlyAuthorization'
    } else if (client.note === 'tokenField') client.dropped = others
    if (client.dropped && !client.dropped.length) {
      delete client.dropped
      delete client.droppedNote
    }
  }
  return list
}

/* Clients set up in a website's settings work from any device. The rest (CLIs, editors) run on a computer. */
export const worksOnPhone = (client) => client.group === 'app'

/*
 * A phone or tablet, where a CLI or an editor cannot be set up. Client Hints when the browser has them, otherwise the user agent.
 * iPadOS reports itself as a Mac, so a Mac with touch counts as a tablet.
 */
export function isMobileDevice(nav = typeof navigator !== 'undefined' ? navigator : {}) {
  if (nav.userAgentData && typeof nav.userAgentData.mobile === 'boolean' && nav.userAgentData.mobile) return true
  const userAgent = nav.userAgent || ''
  if (/Android|iPhone|iPad|iPod|Mobile|Windows Phone|Silk|Kindle/i.test(userAgent)) return true
  return /Macintosh/.test(userAgent) && (nav.maxTouchPoints || 0) > 1
}

/* A phone or tablet with a share sheet (navigator.share), where a link is better sent to a chat app than copied. */
export const hasShareSheet = (nav = typeof navigator !== 'undefined' ? navigator : {}, mobile = isMobileDevice(nav)) =>
  !!mobile && typeof nav.share === 'function'

/*
 * Passes a link on: through the share sheet when sheet is true, otherwise to the clipboard. Answers 'shared', 'copied',
 * or 'cancelled' when the share sheet was closed without sending. A share sheet that fails for another reason falls back to copying.
 */
export async function passOn(url, sheet, nav = typeof navigator !== 'undefined' ? navigator : {}) {
  if (sheet) {
    try {
      await nav.share({ url })
      return 'shared'
    } catch (error) {
      if (error && error.name === 'AbortError') return 'cancelled'
    }
  }
  await nav.clipboard.writeText(url)
  return 'copied'
}
