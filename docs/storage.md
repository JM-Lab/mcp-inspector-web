# What the inspector keeps, and for how long

MCP Inspector Web has no server of its own. What it remembers stays in the visitor's browser, in three places, each picked for how long the data should live.

| Place | Lives until | What it is for |
| --- | --- | --- |
| `localStorage` | It is removed | What you want to find again next time: your servers, where you were, your choices, values **not** marked Secret |
| `sessionStorage` | The tab closes | Secrets: values marked Secret, the calls with one in their form, tokens |
| IndexedDB | It is removed, or newer calls push it out | The calls you ran with no value marked Secret in their form, and their answers, which can be too big for the other two |

## You decide what is a secret

Every header value, and every value you write for a tool, a prompt or a resource, has a **Secret** check beside it. It is on from the start. The check alone decides where the value is, and so how long it lives. A value is in one place at a time.

| Secret | The value is in | Reload | Tab closed | Next visit |
| --- | --- | --- | --- | --- |
| **On** (from the start) | `sessionStorage` | stays | **gone** | The field is there, empty |
| **Off** | `localStorage` | stays | stays | The field is filled in |

- **Turned off**, the value moves to `localStorage`. **Turned on again**, it leaves `localStorage` at once.
- A call goes by the values in its own form, not by the headers: with one marked Secret it goes with the tab, with none it stays. Marking a value Secret again takes the calls already made with it along.
- The name of a header is always kept. So a server that needs a header comes back with the field for it.
- A [tool link](../README.md#tool-link-share-a-call-with-its-values) follows the check too: a value marked Secret is left out of it.
- A choice from the server's own list (`enum`, `boolean`) is no secret and has no check: it stays.
- OAuth tokens and client secrets have no check either: they always go with the tab. Of a client that is registered for you, the ID stays and a secret does not, so one that was given a secret is registered again when you sign in from a new tab.

## The life of each thing

| What | Starts | Reload | Tab closed | Card removed (x) | Sign out |
| --- | --- | --- | --- | --- | --- |
| Server, with its header names and time limits | It connects, or you add it by address | stays | stays | **gone** | stays |
| Where you were: server, tab, tool | You open something | stays | stays | **gone** | stays |
| Value marked Secret | You save the header, or type in a tool | stays | **gone** | **gone** | stays |
| Value not marked Secret | The same | stays | stays | **gone** | stays |
| Client secret you typed | You type | stays | **gone** | **gone** | stays |
| OAuth tokens | Sign-in ends | stays | **gone** | **gone** | **gone** |
| OAuth client registered for a server | First sign-in | stays | stays | **gone** | **gone** |
| Call with a value marked Secret, and its answer | You press Run | stays | **gone** | **gone** | stays |
| Call without one, and its answer | You press Run | stays | stays | **gone** | stays |
| Words you changed on its QR card | You change them | stays | stays | **gone** | stays |
| The connection itself (the green dot) | Connect | **ends** | **ends** | **ends** | **ends** |
| Your choices (Auto-connect, badge, QR card, AI app) | You change one | stays | stays | stays | stays |

A server you opened that has not connected yet is kept for the tab only. It moves to the list once it connects.

### Two tabs at once

The tabs of one browser keep in step. A server added, removed or changed in one is so in the others at once, and so is the Secret check of its headers. Three things stay each tab's own: its secrets, which no other tab sees, the Secret checks of a tool, prompt or resource it has open, and the server it has open. Removed in another tab, that server goes on here, with its tokens, until this tab closes. With one tool open in two tabs, the form changed last decides what stays in the browser: to mark a value there **Secret**, do it in both.

### Limits

- 10 servers added by address, and the last 10 connected. One that drops off the end is removed as if you had pressed its x.
- 50 calls for each tool, prompt or resource, and 1000 in all. The oldest go first. An answer over 200,000 characters is not kept, only that it came. The calls that go with the tab have 2,000,000 characters together.
- For each server, the values of the 50 tools, prompts and resources written in last.
- A sign-in that left for the authorization page is waited for 30 minutes. What one that never came back left behind goes the next time the page opens after that.
- 5 registered OAuth clients for a server, the words of 50 QR cards, and changed time limits of 40 pinned servers.

## During a sign-in

Signing in leaves the page, and may come back in another tab. So a few values wait in `localStorage` for that time only: the state, the PKCE verifier, the authorization server found and the client. They are taken out when the page comes back, or when a later visit finds that it never did. The tokens that follow go to `sessionStorage`.

## Settings that change it

| Setting | What happens |
| --- | --- |
| **Auto-connect** off | A server you pick, and the one opened again at your next visit, wait for **Connect**. A link still connects |
| **Clear history** | Removes the calls listed there |
| `history: false` | No call is kept |
| `openFirst: false` | No server opens by itself, so the last one does not come back either |
| `storagePrefix: 'name'` | The keys below start with `name` in place of `mcpi`, so two inspectors on one site keep apart |

When the browser refuses storage (cookies blocked, a sandboxed frame), the page works from memory and forgets on a reload. An OAuth sign-in cannot finish there, since it leaves the page.

## Good to know

- Storage belongs to the origin, not to the page. Any script on the same origin can read it, so host the inspector where you trust every script.
- In every call kept, values under names like `password` or `token` are hidden, whatever their check says, but for a header value you unmarked that the server says again there. So are those in an answer that is JSON written as text, and a password in an address (`postgres://user:…@host`). Calls kept by a version before 0.1.6 stay as they were: **Clear history** takes them out.
- A header value marked **Secret** that a server repeats is hidden in the calls kept, from six characters on. One you unmark is not, and stays in the calls made meanwhile when you mark it again: **Clear history** takes them out ([what is hidden](../README.md#what-is-hidden)).
- A tool with nothing to fill in has no check, so its calls and their answers stay. **Clear history** takes them out.
- A key that is part of a server's address (`https://host/mcp?key=…`) is kept with the server, in `localStorage`, and goes along in its inspector link: without it the address would not work. Where the server also takes the key in a header, put it there: a header value has a **Secret** check and is never in a link.
- The values a [tool link](../README.md#tool-link-share-a-call-with-its-values) brings are kept as if you had typed them.
- Values that a page hands to a tool (`open()` with `values`) are not stored as typed values. A call run with them has no check, so it stays.

## Keys

| Key | Place | Holds |
| --- | --- | --- |
| `mcpi:v2` | localStorage | The two lists of servers |
| `mcpi:v1`, `mcpi:state:<address>` | localStorage | Written by earlier versions. Only read or removed |
| `mcpi:header-tokens` | sessionStorage | Header values, written by 0.1.4 and earlier. Moved to `mcpi:headers` |
| `mcpi:last` | both | Where you were: server, tab, tool. Each tab goes by its own first |
| `mcpi:headers`, `mcpi:inputs` | both | What you wrote: not marked Secret in `localStorage`, marked in `sessionStorage` |
| `mcpi:calls` | sessionStorage | The calls that go with the tab |
| `mcpi:connect-on-select` | localStorage | `false` while Auto-connect is off |
| `mcpi:timeouts` | localStorage | Changed time limits of pinned servers |
| `mcpi:client:<address>`, `mcpi:other-clients:<address>` | localStorage | OAuth clients registered for a server |
| `mcpi:client-issuer:<address>` | localStorage | The authorization server a client made beforehand belongs to |
| `mcpi:oauth`, `mcpi:verifier:<address>`, `mcpi:discovery:<address>`, `mcpi:trip:<address>` | localStorage | A sign-in under way, with its Debug record (secrets hidden) |
| `mcpi:badge-size`, `mcpi:badge-code` | localStorage | The badge you picked last |
| `mcpi:add-to-ai:last`, `mcpi:add-to-ai:shell`, `mcpi:qr-card:words`, `mcpi:qr-card:kind` | localStorage | Your choices in the popups. These always start with `mcpi` |
| `mcpi:client-secrets` | sessionStorage | Client secrets you typed |
| `mcpi:registered-secrets:<address>` | sessionStorage | The secret an authorization server gave a client registered for a server |
| `mcpi:tokens:<address>` | sessionStorage | OAuth tokens |
| `mcpi:opened` | sessionStorage | Servers that have not connected yet |
| `mcpi:handoff`, `mcpi:tool` | sessionStorage | What a link asked for, until its server connects. Also the open tool and what you typed in it, while you sign in |
| `mcpi-history` | IndexedDB | The other calls and their answers |

All of it but the calls goes through one module, `src/storage.js`, by the table in `src/kept.js`. The module knows nothing of the inspector, so you can use it in a page of your own: [`mcp-inspector-web/storage`](components.md#the-storage-module).
