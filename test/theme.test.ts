/* Light or dark by the page (src/theme.js): what is told from a color, and that the stylesheet asks nothing else. How it follows a page is in browser-look.test.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isDark } from '../src/theme.js'

test('a color is dark or light in every form a browser gives it', () => {
  const dark = [
    'rgb(0, 0, 0)',
    'rgb(15, 17, 21)',
    'rgba(28, 30, 34, 0.9)',
    'rgb(31, 98, 83)',
    'color(srgb 0.05 0.06 0.08)',
    'color(display-p3 0.1 0.1 0.1 / 0.8)',
  ]
  const light = [
    'rgb(255, 255, 255)',
    'rgb(236, 238, 242)',
    'rgba(255, 255, 240, 0.6)',
    'rgb(116, 196, 166)',
    'color(srgb 1 1 1)',
    'color(srgb-linear 0.9 0.9 0.9)',
  ]
  dark.push('oklch(0.2 0.02 260)', 'oklab(0.25 0 0)', 'lab(10 0 0)', 'lch(12 4 200 / 0.9)', 'oklch(none 0 0)')
  light.push('oklch(0.97 0.01 100)', 'oklab(0.9 0 0)', 'lab(95 0 0)', 'lch(88 4 200)')
  for (const color of dark) assert.equal(isDark(color), true, color)
  for (const color of light) assert.equal(isDark(color), false, color)
})

test('a color that says nothing about the ground is null', () => {
  for (const color of [
    'rgba(0, 0, 0, 0)',
    'rgba(0, 0, 0, 0.3)',
    'oklch(0.2 0 0 / 0.1)',
    'transparent',
    '',
    'Canvas',
    'rgb()',
    'rgb(1, 2)',
    'rgb(a, b, c)',
    'constructor(1 2 3)',
  ])
    assert.equal(isDark(color), null, color)
})

test('light or dark is decided in one place: the stylesheet asks for data-mcpi-theme, never for the computer', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '')
  assert.equal(css.includes('prefers-color-scheme'), false)
  assert.deepEqual(
    [...css.matchAll(/color-scheme: ([^;]+);/g)].map((match) => match[1]),
    ['light', 'dark'],
    'nor by the way of color-scheme: light dark',
  )
  /* One set of dark colors, with no weight of its own, naming what the light one names. */
  const [dark, ...more] = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => selector.includes('data-mcpi-theme'))
  assert.deepEqual([dark[1].trim(), more], [".mcpi:where([data-mcpi-theme='dark'])", []])
  const colors = (rules: string) => [...rules.matchAll(/(--mcpi-[a-z0-9]+): var\(--[a-z0-9]+, #/g)].map((match) => match[1])
  const light = css.match(/\.mcpi \{([^}]*)\}/)![1]
  assert.deepEqual(colors(dark[2]), colors(light))
  assert.ok(colors(light).length >= 11)
  /* Every color in the rules under them is one of these, but for the white letters on a server's colored tile. */
  const rules = css.slice(css.indexOf('}', css.indexOf('data-mcpi-theme')))
  assert.deepEqual(
    [...rules.matchAll(/([^{}]*)\{[^{}]*:[^;{}]*#[0-9a-f]{3,8}\b[^{}]*\}/gi)].map(([, selector]) => selector.trim()),
    ['.mcpi-ico.is-none'],
  )
})
