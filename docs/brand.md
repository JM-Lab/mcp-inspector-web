# Brand

How MCP Inspector Web looks: the logo, the color, the icons and the badges. Anything new that is drawn or colored follows this page.

## The logo: a dokkaebi bangmangi

<img src="logo.svg" alt="The logo: a white dokkaebi bangmangi on deep green" width="96" height="96">

The mark is a **dokkaebi bangmangi** (도깨비방망이): in Korean folktales, the club a dokkaebi, often called a goblin in English, taps to make whatever it names appear on the spot. Tap a link, and the inspector is there.

The name is written as it sounds, `dokkaebi bangmangi`, with the meaning after it. It is not translated to "goblin's club".

| File | Use |
| --- | --- |
| `docs/logo.svg` | 48px and larger: a site header, an app icon |
| `docs/logo-title.svg` | Beside the README's title only, at 48 by 54: the same logo with 6px of nothing under it. GitHub sets an image's middle 3px below the middle of the title's capitals, and this lifts it level with them |
| `docs/logo-small.svg` | 32px and smaller: the tab icon of the demo pages, one of which `npx` serves. Fewer and larger bumps, no stud |

How it is drawn:

- **White on the accent color, nothing else.** No outline, no gradient, no second color.
- **The club leans 45 degrees, head up and to the right**, as picture books of Korean folktales draw it: a body that widens to a flat head, small round bumps along its edge, a grip band and a round end.
- **The bumps stay small and round.** Pointed ones read as a weapon.
- **Two four-pointed sparkles** stand away from the head, a large one at the top left and a small one at the bottom right.
- **One stud in the middle of the head.** That spot is also where an icon goes: on a badge, the icon of the link it opens takes the stud's place.

## Color

| Name | Light | Dark | Use |
| --- | --- | --- | --- |
| Accent, noerok (뇌록) | `#1f6253` | `#74c4a6` | The logo and badges, links, the focus ring, what is picked, and **Connected** |
| Warning | `#a15c00` | `#f0b35a` | An older protocol revision, sign-in needed, a note to read before going on |
| Error | `#c8102e` | `#ff7a85` | Failed, and anything that went wrong |
| Mute | `#666c76` | `#9a9fa8` | Secondary text, and **Connecting** |
| Icon on any background | `#2f8a72` | the same | The two link icons where they sit in a README, which is read on white and on dark |
| Initials in place of a logo | white on `hsl(… 45% 32%)` | the same | A server or an AI app with no picture. The hue comes from its name, and the white reads (4.5:1) on every one |

Noerok is the deep green that dancheong, the painting on Korean wooden buildings, uses as its ground.

The accent is the color of **Connected**, because connecting is what this does. So a state that is not connected yet never wears it:

| State | Color |
| --- | --- |
| Not connected | mute, with a gray dot |
| Connected | accent |
| Connecting | mute, with the spinner, in the server's head and on its card |
| Sign-in needed | warning |
| Failed | error |

In the code these are `--mcpi-accent` (and `--mcpi-accent3` for **Connected**), `--mcpi-warn`, `--mcpi-accent2` and `--mcpi-mute` at the top of `src/style.css`. A new color is a new variable there, in light and in dark. Which of the two is used is decided by `data-mcpi-theme` on the inspector's element, and nowhere else: no color goes by `prefers-color-scheme` in that file.

## Icons

Icons are line drawings on a 24 by 24 grid: stroke 2, round ends, no fill, in the color of the text around them. They are all in `src/icons.js`, and the two in `docs/` are copies of the same drawings for the README.

Two of them name the two links in the README and on the badges:

| Icon | Link | What the link does |
| --- | --- | --- |
| <img src="icon-inspector-link.svg" alt="flask" width="16" height="16"> flask | Inspector link | Opens a server in the inspector, ready to try |
| <img src="icon-connect-link.svg" alt="plug" width="16" height="16"> plug | Connect link | Tests the server here, then opens Add to AI to add it to an AI app |

The share popup is titled by the screen its link opens, so it has the icon of the card's button for that screen: the flask of **Inspector link**, or the spark with a plus of **Add to AI**.

A globe is a website: an AI app's, beside its name, or a server's from the registry. Brackets (`<>`) are a server's source repository, and a key is a header token it needs or takes. On a server's card these are marks with words, in the mute color, the key in the warning color when it is needed. They are not links there, since the whole card opens the server: the links are on the server once it is open.

A window with two dots in its title bar is a tool's screen (MCP Apps): it starts the bar above the screen, and the arrow going round beside it opens the screen again. Under the screen, a speech box marks what it said, a wrench the tools it ran, and the warning triangle a link it could not open.

A button that only closes, copies or removes is an icon with a tooltip, and looks the same wherever it is. The share icon (a box with an arrow going up) comes with the word Share or says what it sends, in the color of the text.

## Badges

A badge is the picture of a link, for a README, a blog post or docs. Every link has one, in two sizes.

**Large**, 340 by 52: the club with the link's icon in its head, two lines of words, and an arrow. It is wider only for a name that needs it.

<img src="../badges/try.svg" alt="Try this MCP server with MCP Inspector Web" width="340" height="52"> <img src="../badges/connect.svg" alt="Add to your AI app with MCP Inspector Web" width="340" height="52">

**Small**, 28 high: one line and the same arrow, as wide as its words, to stand beside npm and CI badges. At that size an icon in the head is a blur, so it has the small logo's club: fewer and larger bumps, and nothing in the head.

<img src="../badges/try-small.svg" alt="Try this MCP server, small" height="28"> <img src="../badges/connect-small.svg" alt="Add to your AI app, small" height="28"> <img src="../badges/to/cursor-small.svg" alt="Add to Cursor, small" height="28">

| File | Icon in the head | Words | Opens |
| --- | --- | --- | --- |
| `badges/try.svg` | flask | Try this MCP server / MCP Inspector Web, nothing to install | an inspector link |
| `badges/connect.svg` | plug | Add to your AI app / MCP Inspector Web, in one click | a connect link with `&to=ai`, which opens the AI app list for the visitor to pick theirs |
| `badges/to/<client id>.svg` | plug | Add to Cursor / MCP Inspector Web, in one click | that client's connect link |
| the same | plug | Add to Claude Code / MCP Inspector Web, ready to copy | for a client with no install link: it gets a command, a file or settings to copy |

The small one of each is beside it: `try-small.svg`, `to/cursor-small.svg`.

- **No address on a badge.** The same image is copied from any page that runs the inspector, and the link under it is that page's.
- **A client's name in words, never its logo.** The logo is its maker's, and these files are shipped to be put on other people's pages.
- **The icon stands upright** in the tilted head, centered on the head and as large as stays inside it. Each icon is centered by its own drawing, not by its 24 by 24 grid: a flask is heavier at the bottom, a plug taller at the top.
- **No dashes or middle dots in the words**, as everywhere in the project: the two parts of the second line are joined by a comma.
- **A badge is never renamed or taken away once released.** READMEs ask for the newest 0.x of it, so every page that has it would lose its picture. That makes a client's id in `src/add-to-ai-clients.js` a lasting name too.

Badges ship in the npm package and are served from it by jsDelivr, so a page that shows one needs no server of its own.

On screen a badge is always shown as it looks, above the code to copy.

## Sharing

Two links are shared, and where one is pressed says which it is, so nothing asks: **Inspector link** on a card, and in the Add to AI popup **Share Add to AI** beside its title or **Share Add to Cursor** beside an app's name, each with the Add to AI sign, for a connect link. All open the same popup: a title that names the screen the link opens, a line on what whoever opens it sees, and the three forms as tabs, each finished in its own tab.

The tabs stand in the same order everywhere: badge, QR card, link. Only the one open first differs. On a computer, where pages are written, it is the badge. On a phone, which is in the hand and sends pictures, it is the QR card.

Adding to an AI app is for oneself, and sharing is for someone else, so the two are never mixed. Where something is added, the only things beside its name are its website and its share button.

## Drawing them again

The logo and the badges are drawn by a script, not by hand:

```bash
npm run brand
```

`scripts/brand.js` reads the accent color from `src/style.css` and writes `docs/logo.svg`, `docs/logo-small.svg`, `docs/logo-title.svg` and everything in `badges/`, one for each client in `src/add-to-ai-clients.js`. It also puts the small logo inside the demo pages (`npx` serves one of them) as their tab icon, so those pages fetch no icon file.

The drawing is in `src/badge.js`, which the page uses too, so what is shown before copying is the file that is shipped. The shape of the club is in `src/club.js`, shared with the QR card. To change the color, change it in `src/style.css` and in `BADGE_ACCENT` in `src/badge.js`, then run the script; a test fails while any of them disagree. A new client gets its badges from running the script.

The README pictures follow the color too. `npm run screenshots` takes the first one and those of the four features again, from the live demo unless `PAGE` names another page. `scripts/screenshots-debug.js`, `scripts/screenshots-showcase.js` and `scripts/screenshots-share.js` take the others.
