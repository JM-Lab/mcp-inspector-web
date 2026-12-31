# When the browser cannot use your MCP server

MCP Inspector Web runs in a browser and connects to your server directly, so your server has to allow it (CORS). A client outside a browser does not need this, which is why a server can work there and fail here.

A page is not told why a CORS check failed. The browser's console usually says it exactly, so look there too.

## Headers that cover everything

| Header                          | Value                                                                                                                                               |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Access-Control-Allow-Origin`   | the page's origin (such as `https://jmlabdev.com`), or `*`                                                                                          |
| `Access-Control-Allow-Methods`  | `GET, POST, DELETE, OPTIONS`                                                                                                                        |
| `Access-Control-Allow-Headers`  | `Content-Type, Authorization, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID, Mcp-Method, Mcp-Name`, your own token header if you have one, and each `Mcp-Param-` header your tools ask for |
| `Access-Control-Expose-Headers` | `Mcp-Session-Id, WWW-Authenticate`                                                                                                                  |

Send them on **every** answer, errors included, and answer the `OPTIONS` request with a 2xx status without asking for a token.

## Example (Node.js)

Call this first in your request handler. It returns `true` when it has already answered.

<!-- cors-example -->

```js
function cors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID, Mcp-Method, Mcp-Name')
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, WWW-Authenticate')
  if (req.method !== 'OPTIONS') return false
  res.writeHead(204)
  res.end()
  return true
}
```

`*` suits a server anyone may call. If yours should answer only some pages, name their origin instead.

<a id="blocked"></a>

## The request is blocked

**Debug says** the server is there but does not allow requests from this page, or that there was no answer.

Check, in this order:

1. `Access-Control-Allow-Origin` is on the answer and matches the page's origin.
2. The `OPTIONS` request is answered with a 2xx status, without a token.
3. `Access-Control-Allow-Headers` names every header sent. Name `Authorization`: `*` does not cover it.
4. `Access-Control-Allow-Methods` has the method.

When there is no answer at all, also check that the address is right and the server is running.

<a id="headers"></a>

## A header is not allowed

**Debug says**, on an OAuth step, that the server answered only without the `MCP-Protocol-Version` header.

Add `Mcp-Protocol-Version` to `Access-Control-Allow-Headers`, on the OAuth metadata, registration and token addresses too.

**Debug says** the server speaks only the 2026-07-28 way and the browser blocked that request, or that the 2026-07-28 probe was blocked.

Requests of 2026-07-28 carry `Mcp-Method`, and `Mcp-Name` when they name a tool, a prompt or a resource. A list of allowed headers written for an earlier revision does not have them, so the browser stops the request before it is sent. What follows is `initialize`, which needs neither: a server of 2026-07-28 only refuses it, and one that speaks both works, but the earlier way.

Add `Mcp-Protocol-Version`, `Mcp-Method` and `Mcp-Name` to `Access-Control-Allow-Headers`.

**The answer of a tool says** the server must list a header such as `Mcp-Param-City`.

On 2026-07-28 a tool can ask for a value in a header too, with `x-mcp-header` in its input schema: `"x-mcp-header": "City"` is the header `Mcp-Param-City`. The browser sends the call only when the server allows that header, and the inspector does not send it without, since the server would refuse it.

Add the `Mcp-Param-` header of every such input to `Access-Control-Allow-Headers`. On a server used without cookies, `*` covers them all, but not `Authorization`.

<a id="sign-in"></a>

## The 401 does not say where to sign in

**Debug warns**, on the first sign-in step, that the 401 has no `WWW-Authenticate` header the browser can read.

Send `WWW-Authenticate` with the 401, add it to `Access-Control-Expose-Headers`, and keep the other CORS headers on the 401 too. Sign-in can still work without it when the metadata is at its usual `/.well-known/` address, but not when only the header says where it is.

<a id="session-id"></a>

## The session id is hidden

**Debug says** the browser could not read `Mcp-Session-Id`: `initialize` works and what follows is answered 400 or 404.

Add `Mcp-Session-Id` to `Access-Control-Expose-Headers` (and to `Access-Control-Allow-Headers`, so it can be sent back). Allowing the origin is not enough: the request goes through, but the browser keeps the header from the page. Only revisions of 2025 use sessions.

<a id="https"></a>

## http from an https page

**Debug says** the page is https and the server is http.

Serve the server over https. For a server on your own computer, run the inspector there too: `npx mcp-inspector-web`.

<a id="local"></a>

## A server on your computer, from a page on the internet

**Debug says** the server on your computer or private network did not answer this page.

A page on the internet, such as jmlabdev.com/miw, can reach `localhost` or an address like `192.168.x.x` only once you allow it. Chrome asks once by the address bar for access to your local network; if it was blocked, allow it in the site settings (the icon left of the address) and connect again. If it is allowed and there is still no answer, check that the server is running and that the address and port are right. The server also needs the CORS headers above, as any server does.

To skip the permission, run the inspector on your own computer: `npx mcp-inspector-web`.
