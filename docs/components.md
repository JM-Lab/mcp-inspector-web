# Parts that work alone

Three parts of MCP Inspector Web are components of their own. Each works in any page, with or without the inspector on it.

- [The Add to AI button](#the-add-to-ai-button): `mcp-inspector-web/add-to-ai`, or one script tag
- [The debugger](#the-debugger): `mcp-inspector-web/debug`
- [The storage module](#the-storage-module): `mcp-inspector-web/storage`

For the whole inspector in a page of yours, see [MCP Inspector Web in your own page](embed.md).

<a id="the-add-to-ai-button"></a>

## The Add to AI button

**Add to AI** opens the list of AI apps and shows, for each, how to add a server to it: in one click where the app allows, and with the command, file or steps to copy where it does not.

The popup is a UI component of its own. It knows nothing about the inspector and brings its own styles, so any page that lists MCP servers (a catalog, docs, a README site) can offer the same button.

So it has no link to the inspector either. With `shareLink`, a function of yours gets the app picked and returns a link, which the popup shows as a **… connect link** button. With `onShare`, the popup calls your function and your page does the sharing, as the inspector does. To send people to an inspector page, see [Link forms](links.md).

Give it a server in either of two ways: by its [MCP Registry](https://registry.modelcontextprotocol.io) name alone, or by its address directly (any server, registered or not, public or private).

```html
<script src="https://cdn.jsdelivr.net/npm/mcp-inspector-web@0/dist/mcp-add-to-ai.js"></script>

<!-- By registry name alone: the address, title and needed header are read from the registry -->
<mcp-add-to-ai registry="com.microsoft/microsoft-learn-mcp"></mcp-add-to-ai>

<!-- Directly: any server, with the name of the header token it needs -->
<mcp-add-to-ai url="https://mcp.example.com/mcp" name="Our server" header="X-API-Key" lang="ko"></mcp-add-to-ai>
```

```js
import { addToAiButton, openAddToAi, fromRegistry, clientsFor } from 'mcp-inspector-web/add-to-ai'

card.append(addToAiButton({ id: 'com.microsoft/microsoft-learn-mcp' })) // registry name alone
card.append(addToAiButton({ url: 'https://mcp.example.com/mcp', name: 'Our server' })) // directly
openAddToAi({ url: 'https://mcp.example.com/mcp', header: 'X-API-Key' }, { lang: 'ko' })
await fromRegistry('com.microsoft/microsoft-learn-mcp') // { url, name, id, header, headerNames, headerExamples? }
clientsFor({ url: 'https://mcp.example.com/mcp' }) // as plain data: [{ id, label, kind, link?, file?, code, steps?, note }]
```

With the script tag, the same functions are on `window.MCPAddToAI`.

| `<mcp-add-to-ai>` attribute, server field or option | |
| --- | --- |
| `registry` (`id` in JS) | Its MCP Registry name. Alone, it is enough: the button reads the rest from the registry, and says so when the name is not there or has no remote address. |
| `url` | The server address (Streamable HTTP). Give it for any server not in the registry. |
| `name` | Shown in the popup, in place of the registry title when given with `registry`. Without `registry`, it is also the base of the name each app keeps the server under; with it, that comes from the registry name. |
| `header` | The name of the header token it needs. The setup gets `<token>` there and a note to put yours in. |
| `headerNames` (JS only) | The names of every header token it needs, when it needs more than one. `header` is then the first. |
| `headerExamples` (JS only) | What goes in a header when it is not the token alone, `{ name: 'Key <token>' }`. With `registry` it comes from the registry. Without one, `Authorization` gets `Bearer <token>` and any other header the token. |
| `headers` (JS only) | The token itself, `{ name: value }`, for a server you set up: it is put in (`opts.secret: false` keeps it out), with a checkbox in the popup to take it out. |
| `oauth` (JS only) | `true` when it signs in with OAuth, for the note that the app will ask. |
| `lang`, `label` | `'en'` or `'ko'`, and the button text. In JS, `opts.ui` replaces any string. |
| `registry-api` (`registryApi` in JS) | Another registry API. Default: the official one. |
| `shareLink` (JS only) | `(client) => url`: a link of your page, drawn as a **… connect link** button under each app, in place of the app's own install link. It can also return several, each `{ url, label, hint, icon }`. Without it or `onShare`, one-click apps show their install link to copy, unless it holds your token. |
| `onShare` (JS only) | `(client) => …`: your page shares the server its own way. **Share Add to AI** then stands by the title (called with `null`: whoever gets it picks their AI app) and **Share Add to …** beside each app's name (called with that app), in place of `shareLink`'s links and the install link. |
| `shareOff` (JS only) | With `onShare`, why sharing is not possible yet: its buttons then stand turned off, with this as their tooltip. |
| `shell` (JS only) | `'sh'` (bash, zsh) or `'powershell'`: the shell the commands are written for at first. Without it, bash, on any computer. A shell picked in the popup is kept and comes first. |
| `client`, `autoOpen`, `verified`, `unlisted`, `untried` (JS only) | For a page that opens the popup for a server it was handed, as the inspector does: the app to open it on (`client`, and `autoOpen` to try its one-click link at once), and the line under the title: that the server answered (`verified`), that it came from a link and your page does not list it (`unlisted`; `autoOpen` then waits for a press), or that your page did not connect to it (`untried`; nothing opens without a press). |

**Styling.** The button and popup take their colors, and the popup its fonts, from CSS custom properties with the names the inspector uses. The button keeps the font of the page around it. Set them on the page, and on the inspector's `.mcpi` too for one theme over both. The popup opens at the end of the page, so set on an element around the button alone, they do not reach it (in JS, `opts.root` opens it inside that element):

```css
:root,
:root .mcpi {
  --mcpi-ink: #0b1f3a; /* text, the selected tile, the main button */
  --mcpi-mute: #5b6b80; /* secondary text */
  --mcpi-rule: #d5dde8; /* borders */
  --mcpi-card: #ffffff; /* popup and tile background */
  --mcpi-tint: #eef3f9; /* hover, banners */
  --mcpi-inv: #ffffff; /* text on the main button */
  --mcpi-accent: #1f5fbf; /* links, and what is picked */
  --mcpi-accent3: #1f5fbf; /* Connected, Copied, and that the server answered */
  --mcpi-warn: #a15c00; /* notes to read first, and in the inspector sign-in needed */
  --mcpi-accent2: #c8102e; /* errors */
  --mcpi-sans: 'Inter', system-ui, sans-serif;
  --mcpi-mono: 'JetBrains Mono', monospace;
}
```

Every part has a class to style further: `.mcpi-addto-trigger` (the button), `.mcpi-addto` (the popup), `.mcpi-addto-tile`, `.mcpi-addto-detail`, `.mcpi-addto-go`, `.mcpi-addto-copy` and so on. `addToAiButton(server, { class: 'my-button', label: 'Install' })` uses your own button class and text, `opts.ui` replaces any text, and the element has no shadow DOM, so page styles reach it.

App icons load from jsDelivr at fixed versions: [LobeHub Icons](https://github.com/lobehub/lobe-icons) (MIT) for most apps, [vscode-icons](https://github.com/vscode-icons/vscode-icons) (MIT) for VS Code and Visual Studio, and [Simple Icons](https://simpleicons.org) (CC0) for Zed, JetBrains and Warp. They belong to their owners and are shown only to name each app; an app without one shows its initials. `opts.icons: false` leaves them out, and `{ clientId: url }` replaces some, for a page that must not reach a CDN.

In this repository, `demo/add-to-ai.html` is a page that uses only this component (`npm run demo`, then open `/add-to-ai.html`).

<a id="the-debugger"></a>

## The debugger

The debugger is a component of its own, like the Add to AI button. Give its trace's `fetch` to the SDK's transport, and draw it anywhere:

```js
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createTrace, debugView, debugNotice } from 'mcp-inspector-web/debug'

const trace = createTrace({ url })
const transport = new StreamableHTTPClientTransport(new URL(url), { fetch: trace.fetch, authProvider })
trace.tap(transport)

const view = debugView(trace, { lang: 'en' })
page.append(debugNotice(trace, { onShow: (seq) => view.show(seq) }).el, view.el)
```

`url`, `authProvider` and `page` (the element to draw in) are yours. `setLang('ko')` of either one changes its words where they stand. When an OAuth sign-in leaves your page, call `trace.redirect(url)` before leaving and keep `trace.export()`. Back on the page, pass it to the new trace's `trace.restore()`, then call `trace.returned(params)`.

`createTrace`, `judge` and `toLog` have no UI, so they run in Node too.

<a id="the-storage-module"></a>

## The storage module

What the inspector keeps in the browser goes through one small module with no dependencies, and you can use it for a page of your own. A table says once how long each thing lives, and removing an owner (a server, an account) removes all that is kept for it.

```js
import { openStorage } from 'mcp-inspector-web/storage'

const { kept, forget, flush, watch } = openStorage({
  prefix: 'app',
  table: {
    theme: { life: 'browser', text: true }, // until it is removed
    draft: { life: 'tab' }, // until the tab closes
    place: { life: 'both' }, // each tab its own, a new tab the last one
    tokens: { life: 'tab', each: true }, // one for each owner
    fields: { life: 'check' }, // each value where its Secret check says
  },
})
addEventListener('pagehide', flush)

kept.theme.set('dark')
kept.tokens.set('https://example.com/mcp', { access: '…' })
kept.fields.keepSoon('https://example.com/mcp', 'search', [
  { name: 'key', text: 'abc', isSecret: true }, // goes with the tab
  { name: 'city', text: 'Seoul', isSecret: false }, // stays
])
kept.fields.read('https://example.com/mcp', 'search') // { texts: { key: 'abc', city: 'Seoul' }, plain: ['city'] }

forget('https://example.com/mcp') // its tokens and its fields
watch((name) => console.log(name + ' was changed in another tab'))
```

It writes only what changed, moves a value when its check changes, and goes on in memory where the browser refuses storage. Types are included. The same idea, told by example: [what the inspector keeps](storage.md).
