/*
 * Makes docs/share.gif, the moving picture at the top of the README: one phone shares a server and another gets it, by a QR code, a
 * link and a badge. What is on the phones is the page itself, taken in a window of a phone's size from the local demo page (started
 * here) with Korea in Hand, the server the README's own links open, so it needs the network. The words between the phones are here.
 * Run `npm run build` first. The frames are put together by ImageMagick (magick), which has to be installed.
 *   node scripts/screenshots-share.js               into docs/
 *   OUT=/some/dir node scripts/screenshots-share.js
 *   FRAMES=/some/dir node scripts/screenshots-share.js   keeps the frames too, to look at one by one
 */
import { execFile, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ICON_PATHS } from '../src/icons.js'
import { openChrome } from './chrome.js'

const PORT = 8789
const PUBLIC = 'https://jmlabdev.com/miw'
const SERVER = 'com.koreainhand/korea-travel'
const TOOL = 'search_korea_travel'
const QUESTION = 'Do I need a visa?'
/* The public page lists this server itself, so whoever opens the connect link there is told nothing about one it does not list. */
const LISTED = [{ key: 'korea', name: 'Korea in Hand', url: 'https://koreainhand.com/mcp' }]
const page = `http://localhost:${PORT}/?lang=en&r=${SERVER}`

const root = fileURLToPath(new URL('..', import.meta.url))
const outDir = process.env.OUT || join(root, 'docs')
const framesDir = process.env.FRAMES || mkdtempSync(join(tmpdir(), 'mcpi-share-'))
mkdirSync(outDir, { recursive: true })
mkdirSync(framesDir, { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const magick = (args) => promisify(execFile)('magick', args)
/* Drawing the frames and putting them together takes most of the time, so the story is cut in this many parts. */
const PARTS_AT_ONCE = 3

/* A phone's screen in CSS pixels, and how large it is drawn on the stage. */
const SCREEN = { width: 360, height: 720 }
const PHONE = 0.79
const BEZEL = 7
const STAGE = { width: 860, height: 640, scale: 1.5 }
const phone = { width: SCREEN.width * PHONE + BEZEL * 2, height: SCREEN.height * PHONE + BEZEL * 2, top: 36 }
const phoneLeft = { you: 20, them: STAGE.width - 20 - phone.width }

/*
 * The screens, by name, as data URIs, and the places on them that are pressed, as [x, y] in the screen's own pixels.
 * Both phones answer as an Android browser with a share menu, and the links start with the public address.
 */
const screens = {}
const spots = {}
let badgeCode
let qrBox

async function takeScreens() {
  const serve = spawn(process.execPath, [join(root, 'scripts', 'serve.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' })
  const browser = await openChrome({ ...SCREEN, scale: 2 })
  await browser.send('Emulation.setUserAgentOverride', {
    userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36',
    platform: 'Android',
    acceptLanguage: 'en-US,en',
  })
  await browser.send('Emulation.setDeviceMetricsOverride', { ...SCREEN, deviceScaleFactor: 2, mobile: true })
  await browser.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `navigator.share = async () => {}; navigator.canShare = () => true;
      (() => { let options; Object.defineProperty(window, 'MCP_INSPECTOR', { configurable: true, get: () => options, set: (given) => { options = { ...given, pageUrl: ${JSON.stringify(PUBLIC)} }; if (location.search.includes('&to=')) options.servers = ${JSON.stringify(LISTED)} } }) })()`,
  })
  const spotOf = async (expression) =>
    browser.run(`(() => { const { x, y, width, height } = (${expression}).getBoundingClientRect(); return [x + width / 2, y + height / 2] })()`)
  const find = (selector) => `document.querySelector(${JSON.stringify(selector)})`
  /* places: what is pressed on this screen, by name. settle: how long the page is given to come to rest. */
  const take = async (name, places = {}, settle = 450) => {
    await browser.run('document.activeElement?.blur()')
    await sleep(settle)
    for (const [place, selector] of Object.entries(places)) spots[place] = await spotOf(find(selector))
    screens[name] = 'data:image/png;base64,' + (await browser.shot(null)).toString('base64')
  }
  const click = (selector) => browser.run(`${find(selector)}.click()`)
  const open = async (query = '') => {
    await browser.go(page + query)
    await browser.until(`${find('.mcpi-main .mcpi-status')}?.textContent === 'Connected'`, 30000)
    await sleep(1200)
  }

  try {
    /* Whoever shares: the server's card, its inspector link as a QR card and as a badge, and its Add to AI screen as a link. */
    await open()
    await browser.run(
      `(() => { const card = document.querySelector('.mcpi-server[aria-pressed=true]').closest('.mcpi-card-wrap'); card.id = 'card'; window.scrollTo(0, card.getBoundingClientRect().top + scrollY - 190) })()`,
    )
    await take('card', { inspectorLink: '#card .mcpi-card-share', addToAi: '#card .mcpi-card-ai' })
    await click('#card .mcpi-card-share')
    await browser.until(`${find('.mcpi-qr-body')}?.dataset.ready`, 8000)
    await take('qr', { badgeTab: '.mcpi-share-tab[data-tab=badge]' })
    qrBox = await browser.run(
      `(() => { const { x, y, width, height } = document.querySelector('dialog.mcpi-popup .mcpi-qr-img').getBoundingClientRect(); return { x, y, width, height } })()`,
    )
    await click('.mcpi-share-tab[data-tab=badge]')
    await take('badge-markdown', { html: '.mcpi-share-code-html', copy: '.mcpi-share-form .mcpi-copy' })
    badgeCode = await browser.run(`document.querySelector('input.mcpi-share-code').value`)
    await click('.mcpi-share-code-html')
    await take('badge-html', { markdown: '.mcpi-share-code-markdown' })
    await click('.mcpi-share-code-markdown')
    await browser.run(`navigator.clipboard.writeText = async () => {}; document.querySelector('.mcpi-share-form .mcpi-copy').click()`)
    await take('badge-copied', {}, 150)
    await browser.run(`document.querySelector('dialog.mcpi-popup').close()`)
    await sleep(300)
    await click('#card .mcpi-card-ai')
    await browser.until(find('dialog.mcpi-addto'), 8000)
    await sleep(1200)
    await browser.run(`document.querySelector('dialog.mcpi-addto').scrollTop = 0`)
    await take('add', { shareAdd: '.mcpi-addto-head .mcpi-addto-pass' })
    await click('.mcpi-addto-head .mcpi-addto-pass')
    await browser.until(`${find('.mcpi-qr-body')}?.dataset.ready`, 8000)
    await take('add-qr', { linkTab: '.mcpi-share-tab[data-tab=link]' })
    await click('.mcpi-share-tab[data-tab=link]')
    await take('add-link', { shareLink: '.mcpi-share-main' })

    /* Whoever gets it: the server open and connected, a tool picked, asked and run. */
    await open()
    await browser.run(`document.querySelector('.mcpi-main').scrollIntoView(); window.scrollBy(0, -8)`)
    await take('opened', { toolList: 'select.mcpi-select' })
    await browser.run(
      `(() => { const list = document.querySelector('select.mcpi-select'); list.value = ${JSON.stringify(TOOL)}; list.dispatchEvent(new Event('change', { bubbles: true })); window.scrollBy(0, list.getBoundingClientRect().top - 120) })()`,
    )
    await take('picked', { query: '.mcpi-pane [data-field=query]', run: '.mcpi-pane .mcpi-run' })
    for (const [index, end] of [6, 12, QUESTION.length].entries()) {
      await browser.run(
        `(() => { const field = document.querySelector('.mcpi-pane [data-field=query]'); field.value = ${JSON.stringify(QUESTION.slice(0, end))}; field.dispatchEvent(new Event('input', { bubbles: true })) })()`,
      )
      await take('typed-' + index)
    }
    await click('.mcpi-pane .mcpi-run')
    await browser.until(`/ms$/.test(document.querySelector('.mcpi-pane .mcpi-out-bar span')?.textContent || '')`, 20000)
    for (let index = 0; index < 4; index++) {
      if (index) await browser.run('window.scrollBy(0, 70)')
      await take('answer-' + index)
    }

    /* And the Add to AI screen: tested, the AI apps down to the last, and how to add it to the one they pick. */
    await open('&to=ai')
    await browser.until(find('dialog.mcpi-addto'), 30000)
    await sleep(1200)
    const list = `document.querySelector('dialog.mcpi-addto')`
    await browser.run(`${list}.querySelector('.mcpi-addto-tile[aria-expanded=true]')?.click()`)
    for (let index = 0; index < 5; index++) {
      await browser.run(`${list}.scrollTop = ${index * 120}`)
      await take('apps-' + index, index === 1 ? { claude: '.mcpi-addto-tile[data-client=claude]' } : {})
    }
    await browser.run(`${list}.scrollTop = 120`)
    await click('.mcpi-addto-tile[data-client=claude]')
    await sleep(300)
    await browser.run(`${list}.scrollTop = 120`)
    await take('claude-0')
    await browser.run(`${list}.scrollTop = 250`)
    await take('claude-1')
    if (browser.errors.length) throw new Error('The page had errors: ' + browser.errors.join('\n'))
  } finally {
    await browser.close()
    serve.kill()
  }
}

const icon = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths.map((path) => `<path d="${path}"/>`).join('')}</svg>`
const BADGE_ICON = icon(['M3 8h18v8H3z', 'M7 12h6', 'M15.5 10l2 2-2 2'])
const picture = (file) => 'data:image/svg+xml;base64,' + readFileSync(join(root, file)).toString('base64')
const badge = (file) => `<img class="badge" src="${picture(file)}">`
const escaped = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/* The three parts of the story: the icon over it, its title and what it is about. */
const PARTS = [
  { icon: icon(ICON_PATHS.flask), title: 'Try it', about: 'in <b>MCP Inspector Web</b>, right in the browser.<br><b>Nothing to install.</b>' },
  { icon: icon(ICON_PATHS.ai), title: 'Add it to\nan AI app', about: 'Once the <b>connection test</b> passes, add it <b>right away</b>.' },
  { icon: BADGE_ICON, title: 'Put a badge\non your page', about: 'In a <b>README</b> or <b>HTML</b> page.<br>One press opens your server.' },
]
const WAYS = [
  { way: 'qr', icon: icon(ICON_PATHS.qr), name: 'QR code', where: 'on a screen or a poster' },
  { way: 'link', icon: icon(ICON_PATHS.link), name: 'URL link', where: 'in a chat or an email' },
  { way: 'badge', icon: BADGE_ICON, name: 'Badge', where: 'on a README or a site' },
]

/* The stage: two phones with every screen in each, one of them shown, and the words between them. draw(state) sets it for one frame. */
function stageHtml() {
  const middle = 'position:absolute;left:326px;width:208px;text-align:center'
  /* The QR card alone, cut out of the screen it is on, width CSS pixels wide. */
  const qrCard = (width) => {
    const scale = width / qrBox.width
    return `background-image:url(${screens.qr});background-size:${SCREEN.width * scale}px auto;background-position:${-qrBox.x * scale}px ${-qrBox.y * scale}px`
  }
  const readme = (name, state, body) =>
    `<div data-screen="${name}" class="doc"><div class="bar">${icon(ICON_PATHS.page)}README.md<small>${state}</small></div><div class="body">${body}</div></div>`
  const source = (added) =>
    `<div class="code"><div># Korea in Hand</div><div>An MCP server of travel info for South Korea.</div>${added}<div>## Tools</div><div>Entry rules, places, festivals and holidays.</div></div>`
  const preview = (badges) =>
    `<h1>Korea in Hand</h1><p>An MCP server of travel info for South Korea.</p>${badges}<h4>Tools</h4><p>Entry rules, places, festivals and holidays.</p>`
  const drawn = [
    readme('readme', 'Edit', source('')),
    readme('readme-code', 'Edit', source(`<div class="new">${escaped(badgeCode)}</div><br>`)),
    readme('readme-badge', 'Preview', preview(badge('badges/try.svg'))),
    readme('readme-badges', 'Preview', preview(badge('badges/try.svg') + badge('badges/connect.svg'))),
    `<div data-screen="locked" class="locked"><span>9:41</span></div>`,
    `<div data-screen="camera" class="camera"><div class="card"></div><div class="found"></div><div class="address">${PUBLIC.replace('https://', '')}</div><div class="shutter"></div></div>`,
    `<div data-screen="chat" class="chat"><div class="top">Chat</div><div class="message">Add Korea in Hand to your AI app:<br><u>${PUBLIC}?r=${SERVER}&amp;to=ai</u></div></div>`,
  ].join('')
  const taken = Object.entries(screens)
    .map(([name, uri]) => `<img data-screen="${name}" src="${uri}">`)
    .join('')
  const titled = (id, title, words) => `<div id="${id}" class="cover"><img src="${picture('docs/logo.svg')}"><h1>${title}</h1><p>${words}</p></div>`

  return `<!doctype html><meta charset="utf-8"><style>
*{box-sizing:border-box}
body{margin:0;width:${STAGE.width}px;height:${STAGE.height}px;background:#f3f7f5;color:#16181d;font:16px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;overflow:hidden;position:relative}
svg{width:22px;height:22px;flex:none}
.cover{${middle};top:56px;display:none}
.cover img{width:76px}
.cover h1{margin:14px 0 12px;font-size:27px;line-height:1.14;letter-spacing:-.02em}
.cover p{margin:0;font-size:17px;line-height:1.4;color:#3b414b}
.who{position:absolute;top:7px;width:${phone.width}px;text-align:center;font-weight:700;font-size:14px;color:#4c535e}
.who b{display:inline-flex;align-items:center;gap:6px;padding:3px 12px;border-radius:99px;background:#1f6253;color:#fff}
.who svg{width:15px;height:15px}
.phone{position:absolute;top:${phone.top}px;width:${phone.width}px;height:${phone.height}px;border:${BEZEL}px solid #16181d;border-radius:32px;overflow:hidden;background:#fff}
.you{left:${phoneLeft.you}px}
.them{left:${phoneLeft.them}px}
.screen{position:absolute;left:0;top:0;width:${SCREEN.width}px;height:${SCREEN.height}px;transform:scale(${PHONE});transform-origin:0 0}
.screen>*{position:absolute;inset:0;width:${SCREEN.width}px;height:${SCREEN.height}px;display:none}
.screen>.is-under{display:block;z-index:1}
.screen>.is-on{display:block;z-index:2}
#part{${middle};top:30px}
#part .icon{display:inline-grid;place-items:center;width:46px;height:46px;border-radius:50%;background:#1f6253;color:#fff}
#part .icon svg{width:26px;height:26px}
#part h2{white-space:pre-line;margin:8px 0 6px;font-size:25px;line-height:1.14;letter-spacing:-.01em}
#part p{margin:0 -4px;font-size:15.5px;line-height:1.35;color:#3b414b}
#part p b{color:#1f6253}
#now{${middle};top:226px;height:150px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px}
#now p{margin:0;text-wrap:balance;font-size:19px;font-weight:700;line-height:1.28}
#done{display:none;width:max-content;max-width:208px;align-items:center;gap:6px;padding:8px 12px;border-radius:99px;background:#1f6253;color:#fff;font-weight:700;font-size:13.5px;white-space:nowrap}
#done svg{width:19px;height:19px}
#ways{position:absolute;left:326px;width:208px;top:392px}
#ways h3{margin:0 0 8px;text-align:center;font-size:16px}
#ways div{display:flex;align-items:center;gap:10px;margin-top:7px;padding:8px 12px;border-radius:12px;border:1.5px solid #bfcfc8;background:#fff;color:#1f6253}
#ways b,#ways small{display:block;line-height:1.25}
#ways b{font-size:16px;color:#16181d}
#ways small{font-size:13px;color:#4c535e}
#ways .is-on{background:#1f6253;border-color:#1f6253;color:#fff}
#ways .is-on b,#ways .is-on small{color:#fff}
#finger{position:absolute;z-index:9;display:none;width:30px;height:30px;border-radius:50%;background:rgba(22,24,29,.42);border:3px solid #fff;outline:1.5px solid rgba(22,24,29,.5);transform:translate(-50%,-50%)}
#ring{position:absolute;z-index:8;display:none;border-radius:50%;border:4px solid #1f6253;transform:translate(-50%,-50%)}
#sent{position:absolute;z-index:10;display:none}
#sent .card{width:74px;height:92px;border-radius:8px;border:2px solid #1f6253;background-color:#fff;${qrCard(70)}}
#sent .address{display:flex;align-items:center;gap:7px;padding:9px 14px;border-radius:99px;background:#16181d;color:#fff;font:600 14px ui-monospace,Menlo,monospace;white-space:nowrap}
#sent .address svg{width:17px;height:17px}
#sent .badge{width:230px;display:block}
.doc{background:#fff}
.doc .bar{display:flex;align-items:center;gap:9px;padding:20px 22px 14px;border-bottom:1px solid #d3d6dc;font-weight:700;font-size:18px}
.doc .bar svg{width:20px;height:20px;color:#4c535e}
.doc .bar small{margin-left:auto;font-size:14px;font-weight:600;color:#4c535e}
.doc .body{padding:20px 18px}
.doc h1{margin:0 0 8px;font-size:29px}
.doc p{margin:0 0 18px;font-size:18px;line-height:1.45}
.doc h4{margin:24px 0 8px;font-size:20px}
.doc .badge{display:block;width:324px;height:auto;margin:0 0 14px}
.doc .code{font:16px/1.6 ui-monospace,Menlo,monospace;overflow-wrap:anywhere}
.doc .code div{margin-bottom:14px}
.doc .code .new{margin:0 -6px;padding:8px 6px 8px 14px;border-radius:8px;background:#dcefe6;box-shadow:inset 4px 0 #1f6253}
.locked{background:#16181d}
.locked span{position:absolute;inset:0;display:grid;place-content:center;font-size:54px;font-weight:200;color:#59616b}
.camera{background:#23282b}
.camera .card{position:absolute;left:60px;top:150px;width:240px;height:300px;${qrCard(240)};border-radius:10px;transform:rotate(-3deg)}
.camera .found{position:absolute;left:88px;top:258px;width:184px;height:184px;border:4px solid #ffd54a;border-radius:18px}
.camera .address{position:absolute;left:70px;top:500px;width:220px;padding:11px 0;border-radius:99px;background:#ffd54a;text-align:center;font-weight:700;font-size:19px}
.camera .shutter{position:absolute;left:150px;bottom:40px;width:60px;height:60px;border-radius:50%;background:#fff;border:5px solid #23282b;outline:4px solid #fff}
.chat{background:#fff}
.chat .top{padding:26px 22px 16px;font-weight:700;font-size:21px;border-bottom:1px solid #d3d6dc}
.chat .message{margin:26px 20px 12px;width:290px;padding:15px 17px;border-radius:6px 20px 20px 20px;background:#eceef2;font-size:19px;line-height:1.45}
.chat u{color:#1f6253;font-weight:600;overflow-wrap:anywhere}
</style>
<div class="who you"></div><div class="who them"></div>
${['you', 'them'].map((side) => `<div class="phone ${side}"><div class="screen">${taken}${drawn}</div></div>`).join('')}
<div id="part"><span class="icon"></span><h2></h2><p></p></div>
<div id="now"><p></p><div id="done">${icon(ICON_PATHS.check)}<span></span></div></div>
<div id="ways"><h3>3 ways to share</h3>${WAYS.map(({ way, icon, name, where }) => `<div data-way="${way}">${icon}<span><b>${name}</b><small>${where}</small></span></div>`).join('')}</div>
<div id="ring"></div><div id="finger"></div><div id="sent"></div>
${titled('start', 'The MCP inspector that is a link.', 'Send one link. They try your MCP server with nothing to install, or add it to their AI app.')}
${titled('end', 'Make a badge for your MCP server.', 'Put it in your README or HTML page, and share it with everyone who reads it.')}
<script>
const PARTS = ${JSON.stringify(PARTS)}
const SENT = ${JSON.stringify({ qr: '<div class="card"></div>', link: `<div class="address">${icon(ICON_PATHS.link)}${PUBLIC.replace('https://', '')}?r=…&amp;to=ai</div>`, badge: badge('badges/try.svg') })}
const find = (selector) => document.querySelector(selector)
const shown = (element, on, display = 'block') => { element.style.display = on ? display : 'none' }
const place = (element, { x, y }) => { element.style.left = x + 'px'; element.style.top = y + 'px' }
window.draw = (state) => {
  const talking = !state.cover
  shown(find('#start'), state.cover === 'start'); shown(find('#end'), state.cover === 'end')
  shown(find('#part'), talking); shown(find('#now'), talking, 'flex')
  find('.who.you').innerHTML = state.cover === 'start' ? '<b>' + PARTS[0].icon + 'Try it, no install</b>' : 'You'
  find('.who.them').innerHTML = state.cover === 'start' ? '<b>' + PARTS[1].icon + 'Add it to an AI app</b>' : state.whose
  for (const side of ['you', 'them']) {
    const { on, under, down = 0, size = 1 } = state[side]
    for (const screen of document.querySelectorAll('.phone.' + side + ' [data-screen]')) {
      const name = screen.dataset.screen
      screen.classList.toggle('is-on', name === on); screen.classList.toggle('is-under', name === under)
      screen.style.transform = name === on && down ? 'translateY(' + down * 100 + '%)' : ''
    }
    find('.phone.' + side).style.transform = size === 1 ? '' : 'scale(' + size + ')'
    find('.phone.' + side).style.opacity = state.resting === side ? 0.38 : 1
  }
  find('#part .icon').innerHTML = PARTS[state.part].icon
  find('#part h2').textContent = PARTS[state.part].title
  find('#part p').innerHTML = PARTS[state.part].about
  find('#now p').textContent = state.say
  shown(find('#done'), state.done, 'flex'); find('#done span').textContent = state.done; find('#done').style.transform = 'scale(' + state.doneSize + ')'
  for (const way of document.querySelectorAll('#ways div')) way.classList.toggle('is-on', way.dataset.way === state.way)
  shown(find('#finger'), state.finger); shown(find('#ring'), state.ring); shown(find('#sent'), state.sent)
  if (state.finger) { place(find('#finger'), state.finger); find('#finger').style.width = find('#finger').style.height = (state.finger.pressed ? 22 : 30) + 'px' }
  if (state.ring) { place(find('#ring'), state.ring); find('#ring').style.width = find('#ring').style.height = state.ring.size + 'px'; find('#ring').style.opacity = state.ring.fade }
  if (state.sent) { place(find('#sent'), state.sent); find('#sent').innerHTML = SENT[state.sent.what]; find('#sent').style.transform = 'translate(-50%,-50%) scale(' + state.sent.size + ')' }
}
</script>`
}

/* The story: one state of the stage, changed step by step. Each frame is the state as it was then, and how long it stays (ms). */
function tellStory() {
  const STEP = 50
  const frames = []
  const state = {
    cover: 'start',
    part: 0,
    say: '',
    done: '',
    doneSize: 1,
    way: null,
    whose: 'Whoever gets it',
    resting: null,
    you: { on: 'answer-0' },
    them: { on: 'apps-2' },
    finger: null,
    ring: null,
    sent: null,
  }
  const hold = (ms) => frames.push([structuredClone(state), ms])
  const slowing = (time) => 1 - (1 - time) ** 3
  /* change gets how far it is, from 0 to 1: slowing down at the end, and evenly. */
  const over = (ms, change) => {
    const steps = Math.max(2, Math.round(ms / STEP))
    for (let step = 1; step <= steps; step++) {
      change(slowing(step / steps), step / steps)
      hold(STEP)
    }
  }
  const onStage = (side, [across, down]) => ({ x: phoneLeft[side] + BEZEL + across * PHONE, y: phone.top + BEZEL + down * PHONE })
  const between = (from, to, far) => from + (to - from) * far

  const press = (side, spot, say) => {
    if (say) state.say = say
    const from = state.finger?.side === side ? state.finger : onStage(side, [180, 640])
    const to = onStage(side, spot)
    over(380, (far) => (state.finger = { side, x: between(from.x, to.x, far), y: between(from.y, to.y, far) }))
    state.finger.pressed = true
    state.ring = { ...to, size: 30, fade: 1 }
    hold(90)
    Object.assign(state.ring, { size: 54, fade: 0.6 })
    hold(70)
    state.finger.pressed = false
    Object.assign(state.ring, { size: 74, fade: 0.25 })
    hold(60)
    state.ring = null
  }
  const slideIn = (side, screen) => {
    const under = state[side].on
    over(220, (far) => (state[side] = { on: screen, under, down: 1 - far }))
    state[side] = { on: screen }
  }
  const show = (side, screen) => {
    state[side] = { on: screen }
    hold(STEP)
  }
  const drag = (side, names, ms) => {
    const from = onStage(side, [250, 520])
    const to = onStage(side, [250, 300])
    state.finger = { side, ...from, pressed: true }
    hold(120)
    for (const [index, name] of names.entries()) {
      state[side] = { on: name }
      state.finger.y = between(from.y, to.y, (index + 1) / names.length)
      hold(ms)
    }
    state.finger = null
  }
  /* What is sent flies from one phone to the other, in a curve over the words. */
  const send = (what) => {
    state.finger = null
    const from = { x: phoneLeft.you + phone.width / 2, y: 330 }
    const middle = { x: STAGE.width / 2, y: 150 }
    const to = { x: phoneLeft.them + phone.width / 2, y: 330 }
    over(520, (_, time) => {
      const curve = (axis) => (1 - time) ** 2 * from[axis] + 2 * (1 - time) * time * middle[axis] + time ** 2 * to[axis]
      state.sent = { what, x: curve('x'), y: curve('y'), size: 0.7 + 0.5 * Math.sin(Math.PI * time) }
    })
    state.sent = null
  }
  /* It worked: the phone and the words that say so jump a little. */
  const land = (side, words) => {
    state.done = words
    for (const [size, doneSize] of [
      [1.035, 1.18],
      [1.02, 1.08],
      [1, 1],
    ]) {
      state[side].size = size
      state.doneSize = doneSize
      hold(70)
    }
  }
  const set = (changes) => Object.assign(state, changes)

  hold(2600)

  /* 1: the inspector link, as a QR code. Whoever gets it picks a tool and runs it. */
  set({ cover: null, you: { on: 'card' }, them: { on: 'locked' }, resting: 'them', say: 'Press Inspector link on its card' })
  hold(450)
  press('you', spots.inspectorLink)
  slideIn('you', 'qr')
  set({ finger: null, say: 'Show the QR code', way: 'qr' })
  hold(1100)
  state.say = 'They scan it'
  send('qr')
  state.resting = 'you'
  show('them', 'camera')
  hold(900)
  press('them', [180, 522])
  slideIn('them', 'opened')
  set({ finger: null, way: null, say: 'MCP Inspector Web opens, connected' })
  hold(1300)
  press('them', spots.toolList, 'They pick one of its tools')
  show('them', 'picked')
  state.finger = null
  hold(500)
  press('them', spots.query, 'ask it something')
  for (const name of ['typed-0', 'typed-1', 'typed-2']) {
    state.them = { on: name }
    hold(140)
  }
  hold(250)
  press('them', spots.run, 'and run it')
  show('them', 'answer-0')
  state.finger = null
  hold(700)
  state.say = 'The answer, straight from the server'
  drag('them', ['answer-1', 'answer-2', 'answer-3'], 110)
  land('them', 'Tool tested')
  hold(1700)

  /* 2: the Add to AI screen, as a link. Whoever gets it picks their own AI app. */
  set({ part: 1, done: '', resting: 'them', you: { on: 'card' }, them: { on: 'locked' }, say: 'Press Add to AI on its card' })
  hold(500)
  press('you', spots.addToAi)
  slideIn('you', 'add')
  press('you', spots.shareAdd, 'Share that screen')
  slideIn('you', 'add-qr')
  press('you', spots.linkTab, 'Pick a way to share')
  show('you', 'add-link')
  state.way = 'link'
  press('you', spots.shareLink, 'Send the URL link')
  state.finger = null
  hold(500)
  send('link')
  state.resting = 'you'
  show('them', 'chat')
  state.say = 'They open it'
  hold(900)
  press('them', [150, 170])
  slideIn('them', 'apps-0')
  set({ finger: null, way: null, say: 'The connection is tested first' })
  hold(700)
  land('them', 'Connection test passed')
  hold(1300)
  set({ done: '', say: 'Now pick an AI app to add it to' })
  drag('them', ['apps-1', 'apps-2', 'apps-3', 'apps-4'], 150)
  hold(500)
  for (const name of ['apps-3', 'apps-2', 'apps-1']) {
    state.them = { on: name }
    hold(110)
  }
  press('them', spots.claude, 'They pick theirs')
  show('them', 'claude-0')
  state.finger = null
  hold(350)
  set({ them: { on: 'claude-1' }, say: 'and get how to add it there' })
  land('them', 'Ready to add')
  hold(2000)

  /* 3: a badge, made in the same popup and pasted into a README. Whoever reads it presses it. */
  set({
    part: 2,
    done: '',
    way: 'badge',
    resting: 'them',
    whose: 'Your README',
    you: { on: 'qr' },
    them: { on: 'readme' },
    say: 'Open the Badge tab',
  })
  hold(500)
  press('you', spots.badgeTab)
  show('you', 'badge-markdown')
  hold(350)
  press('you', spots.html, 'Markdown or HTML')
  show('you', 'badge-html')
  hold(450)
  press('you', spots.markdown)
  show('you', 'badge-markdown')
  press('you', spots.copy, 'Copy its code')
  show('you', 'badge-copied')
  hold(350)
  state.say = 'Paste it into your README'
  send('badge')
  state.resting = 'you'
  show('them', 'readme-code')
  hold(1100)
  state.say = 'There is your badge'
  show('them', 'readme-badge')
  hold(900)
  state.whose = 'Whoever reads it'
  press('them', [180, 185], 'A reader presses it')
  slideIn('them', 'opened')
  set({ finger: null, say: 'Your server opens, connected' })
  land('them', 'Ready to try')
  hold(1500)

  /* The end: both badges on the page, and what to do now. */
  set({ cover: 'end', done: '', resting: null, whose: 'Your README', you: { on: 'badge-copied' }, them: { on: 'readme-badges' } })
  hold(3200)
  return frames
}

/* One part of the story as a GIF of its own, first the number of its first frame: drawn in a browser of its own, then put together. */
async function drawPart(frames, first) {
  const browser = await openChrome(STAGE)
  const images = []
  try {
    await browser.go('about:blank')
    const { frameTree } = await browser.send('Page.getFrameTree')
    await browser.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: stageHtml() })
    await browser.until(`window.draw && [...document.images].every((image) => image.complete && image.naturalWidth)`, 20000)
    for (const [index, [state, ms]] of frames.entries()) {
      await browser.run(`draw(${JSON.stringify(state)}); new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`)
      const file = join(framesDir, String(first + index).padStart(3, '0') + '.png')
      writeFileSync(file, await browser.shot(null))
      images.push('-delay', String(Math.round(ms / 10)), file)
    }
  } finally {
    await browser.close()
  }
  const file = join(framesDir, `part-${String(first).padStart(3, '0')}.gif`)
  /*
   * Frames that hardly differ are stored as what changed, which is most of the size. fuzz: how much counts as no change. More makes a
   * smaller file, and leaves a trace of the screen before on white.
   */
  await magick([...images, '+dither', '-colors', '255', '-fuzz', '1.6%', '-layers', 'OptimizePlus', '-layers', 'OptimizeTransparency', file])
  return file
}

try {
  await takeScreens()
  const frames = tellStory()
  const size = Math.ceil(frames.length / PARTS_AT_ONCE)
  const parts = await Promise.all(Array.from({ length: PARTS_AT_ONCE }, (_, part) => drawPart(frames.slice(part * size, (part + 1) * size), part * size)))
  const file = join(outDir, 'share.gif')
  await magick(['-loop', '0', ...parts, file])
  const seconds = frames.reduce((sum, [, ms]) => sum + ms, 0) / 1000
  console.log(`wrote ${file}: ${frames.length} frames, ${seconds} s, ${Math.round(readFileSync(file).length / 1024)} KB`)
} finally {
  if (!process.env.FRAMES) rmSync(framesDir, { recursive: true, force: true })
}
