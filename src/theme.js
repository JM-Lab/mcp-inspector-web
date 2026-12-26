/*
 * Light or dark: the one place it is decided. The colors of both are at the top of style.css, and data-mcpi-theme on the root picks them.
 *   followTheme(root) → { check(), stop() }
 *     Puts data-mcpi-theme="light" or "dark" on the root by the page it is on: on a light page the inspector is light, whatever the
 *     computer is set to. It looks again when the computer's setting changes, or an element the root is in (a site's own switch), and
 *     on check().
 *     Whoever else writes the attribute decides instead, and it is left at that: a site in its HTML, a button, a script. Taken off, the
 *     page decides again. While the theme is not the page's, data-mcpi-ground is on the root too, and the root paints a ground under itself.
 *   themeOf(element)   the theme where the element is: 'light' or 'dark'
 *   onTheme(element, act) → stop()    act(theme) each time the theme where the element is has changed
 *   isDark(color)      whether a color, as getComputedStyle gives it, is a dark one; null when it says nothing (see-through, unknown)
 */
const THEME = 'data-mcpi-theme'
const GROUND = 'data-mcpi-ground'

/* Between white and black: about where the grays of the light colors and of the dark ones read equally well. */
const MIDDLE = 0.2
/* Words lighter than this cannot be read on white. */
const FAINT_ON_WHITE = 0.5

const linear = (part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)
const luminance = ([red, green, blue]) => 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)

/* rgb() has its parts to 255 and color() to 1. The others start with a lightness: to 1 (oklab, oklch) or to 100 (lab, lch). */
const LUMINANCE = {
  rgb: (parts) => luminance(parts.map((part) => part / 255)),
  rgba: (parts) => luminance(parts.map((part) => part / 255)),
  color: luminance,
  oklab: ([lightness]) => lightness ** 3,
  oklch: ([lightness]) => lightness ** 3,
  lab: ([lightness]) => ((lightness + 16) / 116) ** 3,
  lch: ([lightness]) => ((lightness + 16) / 116) ** 3,
}

/* How light a color is, from 0 to 1, as getComputedStyle gives it; null when it says nothing. */
function lightnessOf(color) {
  const [, name, inside] = /^([a-z]+)\(([^()]*)\)$/.exec(color) || []
  if (!Object.hasOwn(LUMINANCE, name || '')) return null
  const parts = inside.split(/[\s,/]+/)
  if (name === 'color') parts.shift()
  const numbers = parts.map((part) => (part === 'none' ? 0 : parseFloat(part)))
  if (numbers.length < 3 || numbers.some(Number.isNaN)) return null
  /* Mostly see-through: what is under it counts. */
  if (numbers.length > 3 && numbers[3] < 0.5) return null
  return LUMINANCE[name](numbers.slice(0, 3))
}

export function isDark(color) {
  const lightness = lightnessOf(color)
  return lightness === null ? null : lightness < MIDDLE
}

const prefersDark = () => matchMedia('(prefers-color-scheme: dark)').matches

/* The element around this one, out of a shadow tree too. */
const around = (element) => element.parentElement || (element.getRootNode && element.getRootNode().host) || null

const wordsAround = (root) => getComputedStyle(around(root) || root).color

/* Nothing painted down to the page itself: the browser's own ground, dark only for a page that says it can be (color-scheme). */
function groundOfBrowser(page) {
  const given = getComputedStyle(page.documentElement).colorScheme
  const meta = page.querySelector('meta[name="color-scheme"]')
  const schemes = given && given !== 'normal' ? given : (meta && meta.content) || ''
  return /\bdark\b/.test(schemes) && (!/\blight\b/.test(schemes) || prefersDark())
}

/*
 * The first ground painted behind the root. A picture or a gradient has no one color, so there the page's words tell: light words are on
 * something dark. So they do where no element around the root paints one, when they could not be read on white: something else of the
 * page paints a dark one, a layer of its own say, or body::before.
 */
function pageIsDark(root) {
  if (!root.isConnected) return prefersDark()
  for (let element = root; element; element = around(element)) {
    const { backgroundColor, backgroundImage } = getComputedStyle(element)
    const dark = isDark(backgroundColor)
    if (dark !== null) return dark
    if (backgroundImage !== 'none') return isDark(wordsAround(root)) === false
  }
  return groundOfBrowser(root.ownerDocument) || lightnessOf(wordsAround(root)) > FAINT_ON_WHITE
}

export const themeOf = (element) => {
  const root = element.closest(`[${THEME}]`)
  return (root ? root.getAttribute(THEME) === 'dark' : prefersDark()) ? 'dark' : 'light'
}

export function onTheme(element, act) {
  let theme = themeOf(element)
  const ofRoot = new MutationObserver(() => {
    const now = themeOf(element)
    if (now === theme) return
    theme = now
    act(theme)
  })
  const root = element.closest(`[${THEME}]`)
  if (root) ofRoot.observe(root, { attributes: true, attributeFilter: [THEME] })
  return () => ofRoot.disconnect()
}

export function followTheme(root) {
  const isTheme = (value) => value === 'light' || value === 'dark'
  let chosen = isTheme(root.getAttribute(THEME))
  const watching = new AbortController()
  const { signal } = watching

  const ownAttribute = new MutationObserver(() => {
    chosen = isTheme(root.getAttribute(THEME))
    check()
  })
  const pageAttributes = new MutationObserver(later)

  function check() {
    if (ownAttribute.takeRecords().length) chosen = isTheme(root.getAttribute(THEME))
    /* Its own ground is not the page's. */
    root.removeAttribute(GROUND)
    const pageTheme = pageIsDark(root) ? 'dark' : 'light'
    if (chosen) root.toggleAttribute(GROUND, root.getAttribute(THEME) !== pageTheme)
    else if (root.getAttribute(THEME) !== pageTheme) root.setAttribute(THEME, pageTheme)
    /* What was just written here is not someone's choice. */
    ownAttribute.takeRecords()
    /* The page may have moved the root into something else. */
    pageAttributes.disconnect()
    for (let element = around(root); element; element = around(element)) pageAttributes.observe(element, { attributes: true })
  }

  const isAroundRoot = (target) => {
    let element = around(root)
    while (element && element !== target) element = around(element)
    return !!element
  }

  /* Once a frame at most, however often a page changes its elements. */
  let frame = 0
  function later() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(check)
  }

  ownAttribute.observe(root, { attributes: true, attributeFilter: [THEME] })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', check, { signal })
  /* A page that fades from one theme to the other has its color only at the end. */
  document.addEventListener('transitionend', (event) => isAroundRoot(event.target) && later(), { signal })
  window.addEventListener('load', later, { signal })
  check()

  return {
    check,
    stop() {
      watching.abort()
      ownAttribute.disconnect()
      pageAttributes.disconnect()
      cancelAnimationFrame(frame)
      root.removeAttribute(GROUND)
      if (!chosen) root.removeAttribute(THEME)
    },
  }
}
