# Link forms: every query a link can carry

A link to MCP Inspector Web names a server, and may say how it signs in, which tool to open and which AI app to add it to. The **Share** buttons write these links for you. This is what each part means, for writing one by hand or reading one you were sent.

```text
https://jmlabdev.com/miw?r=com.microsoft/microsoft-learn-mcp
https://jmlabdev.com/miw?u=learn.microsoft.com/api/mcp
https://jmlabdev.com/miw?u=example.com/mcp&oauth
https://jmlabdev.com/miw?u=example.com/mcp&h=X-API-Key
https://jmlabdev.com/miw?r=com.koreainhand/korea-travel&to=lmstudio
https://jmlabdev.com/miw?u=example.com/mcp&to=ai&add
```

| Query | Opens |
| --- | --- |
| `?r=<name>` | A server from the [MCP Registry](https://registry.modelcontextprotocol.io) by its name, with its title and icon, as if picked from the registry panel. When the registry lists required or secret headers, a token field is shown for each, with its name. You type the values. |
| `?u=<address>` | Any server by address. Without a scheme it is `https://`; write `http://` only for a local server. |
| `&oauth` | Shows the OAuth (PKCE) sign-in button. Sign-in starts when you press it, never from the link alone. |
| `&cid=<client ID>` | With `&oauth`: the client ID of an OAuth client made beforehand, for an authorization server that does not register clients by itself. `&scope=` gives the scope to ask for, and `&secret` says it needs a client secret, which you type in. A secret is never put in a link. |
| `&h=<name>` | Shows a header token field with that header name, one for each `&h=`. You type the values; an empty one is asked for. |
| `&tool=<name>` | Opens that tool once the server connects. `&a.<input>=<value>` fills one of its inputs. Nothing runs by itself ([tool link](../README.md#tool-link-share-a-call-with-its-values)). |
| `?s=<key>` | A server the page pins (the `servers` option), by its `key`. It works only on a page that pins it. |
| `&to=<client>` | Once the server connects here, opens the **Add to AI** popup on that app, by its id (`vscode`, `claude-code`, …, as in the link of its **Share Add to …**). On a computer, for a server your page lists (in `servers`, or in the featured list it shows), it also tries the install link of VS Code, VS Code Insiders, Cursor, LM Studio, Trae and Goose at once. For any other server, one in the registry (`?r=`) too, the popup says that your page does not list it, and the visitor presses. Kiro, Visual Studio and Replit wait for a press, and the others show how to add the server. `&to=ai` opens the popup without picking one, for the visitor to choose. A server that does not connect is not handed on. |
| `&add` | With `&to=`: opens the **Add to AI** popup without connecting here first, and your page sends that server nothing. It is for a server that a browser cannot open (it does not allow web pages, CORS) and an AI app can. The popup says that the server was not tried here and opens no app by itself. **Try it here**, on the page behind it, connects. |

Whoever opens a link is told where it stands: connected, with what there is to try, or what to put in when it was shared for OAuth or header tokens.

A link never carries a header or OAuth token, only the header name: links stay in browser history, server logs and chat previews. A `?u=` link carries the server's whole address, so a key written in that address goes with it.

OAuth needs nothing more in the link: when the sign-in button is pressed, the inspector finds the sign-in addresses starting from the server.

An authorization server that does not register clients by itself needs a client made there first: see [Signing in](../README.md#signing-in-header-tokens-and-oauth).

The longer forms `?url=`, `?registry=`, `?server=`, `&auth=oauth` and `&auth=header&header=<name>` are read too.
