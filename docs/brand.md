# Brand

How MCP Inspector Web looks: the logo, the color, the icons and the README badges. Anything new that is drawn or colored follows this page.

## The logo: a dokkaebi bangmangi

<img src="logo.svg" alt="The logo: a white dokkaebi bangmangi on deep green" width="96" height="96">

The mark is a **dokkaebi bangmangi** (도깨비방망이): in Korean folktales, the club a dokkaebi, often called a goblin in English, taps to make whatever it names appear on the spot. Tap a link, and the inspector is there.

The name is written as it sounds, `dokkaebi bangmangi`, with the meaning after it. It is not translated to "goblin's club".

| File | Use |
| --- | --- |
| `docs/logo.svg` | 48px and larger: the README, a site header, an app icon |
| `docs/logo-small.svg` | 32px and smaller: the tab icon of the demo page and the `npx` page. Fewer and larger bumps, no stud |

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

Noerok is the deep green that dancheong, the painting on Korean wooden buildings, uses as its ground.

The accent is the color of **Connected**, because connecting is what this does. So a state that is not connected yet never wears it:

| State | Color |
| --- | --- |
| Connected | accent |
| Connecting | mute, with the spinner |
| Sign-in needed | warning |
| Failed | error |

In the code these are `--mcpi-accent`, `--mcpi-warn`, `--mcpi-accent2` and `--mcpi-mute` at the top of `src/style.css`. A new color is a new variable there, in light and in dark.

## Icons

Icons are line drawings on a 24 by 24 grid: stroke 2, round ends, no fill, in the color of the text around them. They are all in `src/icons.js`, and the two in `docs/` are copies of the same drawings for the README.

Two of them name the two links, everywhere the links appear (cards, the Share box, the popup, the README, badges):

| Icon | Link | What the link does |
| --- | --- | --- |
| <img src="icon-inspector-link.svg" alt="flask" width="16" height="16"> flask | Inspector link | Opens a server in the inspector, ready to try |
| <img src="icon-connect-link.svg" alt="plug" width="16" height="16"> plug | Connect link | Tests the server here, then hands it on to an AI client |

A button that only closes, copies or removes is an icon with a tooltip, and looks the same wherever it is.

## README badges

<img src="../badges/try.svg" alt="Try this MCP server with MCP Inspector Web" width="340" height="52"> <img src="../badges/connect.svg" alt="Add to your AI app with MCP Inspector Web" width="340" height="52">

A badge is a 340 by 52 pill in the accent color: the club on the left with the link's icon in its head, two lines of words, and an arrow.

| File | Icon in the head | Words | Opens |
| --- | --- | --- | --- |
| `badges/try.svg` | flask | Try this MCP server / MCP Inspector Web, nothing to install | an inspector link |
| `badges/connect.svg` | plug | Add to your AI app / MCP Inspector Web, in one click | a connect link with `&to=ai`, which opens the AI app list for the visitor to pick theirs |

- **No address on a badge.** The same image is copied from any page that runs the inspector, and the link under it is that page's.
- **The icon stands upright** in the tilted head, centered on the head and as large as stays inside it. Each icon is centered by its own drawing, not by its 24 by 24 grid: a flask is heavier at the bottom, a plug taller at the top.
- **No dashes or middle dots in the words**, as everywhere in the project: the two parts of the second line are joined by a comma.

Badges ship in the npm package and are served from it by jsDelivr, so a README needs no server of its own.

## Drawing them again

The logo and the badges are drawn by a script, not by hand:

```bash
npm run brand
```

`scripts/brand.js` reads the accent color from `src/style.css` and the badge icons from `docs/icon-*.svg`, and writes `docs/logo.svg`, `docs/logo-small.svg` and `badges/*.svg`. It also puts the small logo inside the demo pages and the `npx` page as their tab icon, so those pages fetch no icon file. To change the color, change it in `src/style.css` and run the script; a test fails while the files and the script disagree. A new badge is one more entry in `BADGES` there.

The README screenshots follow the color too: `npm run screenshots` takes them again.
