/* How much an SVG picture draws is counted before it is drawn (src/svg-cost.js). The browser's own reading of a picture is in test/browser-tools.test.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { svgShapes, MOST_SHAPES } from '../src/svg-cost.js'

/* As much of an element as the count reads: its name, its attributes and its children. */
type Shape = { name: string; id: string; attributes: { name: string; value: string }[]; children: Shape[]; textContent: string }
function shape(name: string, attributes: Record<string, string> = {}, children: Shape[] = [], textContent = '') {
  const all = (): Shape[] => children.flatMap((child) => [child, ...(child as ReturnType<typeof shape>).all()])
  return {
    name,
    id: attributes.id || '',
    attributes: Object.entries(attributes).map(([name, value]) => ({ name, value })),
    children,
    textContent,
    all,
    getAttribute: (wanted: string) => (wanted in attributes ? attributes[wanted] : null),
    querySelectorAll: (selector: string) => all().filter((element) => (selector === '[id]' ? element.id : element.name === selector)),
  }
}
const many = <T>(count: number, make: (index: number) => T) => Array.from({ length: count }, (_, index) => make(index))
const svg = (...children: Shape[]) => shape('svg', {}, children)

test('a plain picture counts as its elements, and what it uses again as once more', () => {
  assert.equal(svgShapes(svg(shape('rect'), shape('circle'))), 3)
  const dot = shape('circle', { id: 'dot' })
  assert.equal(svgShapes(svg(shape('defs', {}, [dot]), shape('use', { href: '#dot' }), shape('use', { 'xlink:href': '#dot' }))), 7)
  /* A name nothing has, and an address outside the picture, add nothing. */
  assert.equal(svgShapes(svg(shape('use', { href: '#none' }), shape('use', { href: 'https://a.example/b.svg#c' }))), 3)
})

test('shapes that use shapes that use shapes are counted as often as they would be drawn, up to one past the most', () => {
  const levels = [shape('circle', { id: 'a0' })]
  for (let level = 1; level <= 9; level++)
    levels.push(
      shape(
        'g',
        { id: 'a' + level },
        many(10, () => shape('use', { href: '#a' + (level - 1) })),
      ),
    )
  /* Three levels: 10 uses of 10 uses of 10 uses of a circle. */
  assert.equal(svgShapes(svg(...levels.slice(0, 4), shape('use', { href: '#a3' }))), 1 + 1 + 21 + 221 + 2221 + 1 + 2221)
  assert.equal(svgShapes(svg(...levels, shape('use', { href: '#a9' }))), MOST_SHAPES + 1)
  assert.equal(svgShapes(svg(...levels, shape('use', { href: '#a9' })), 10), 11, 'the most is the caller’s to say')
})

test('a mask, a pattern or a filter named by url() counts, in an attribute, a style and a style sheet', () => {
  const masks = [shape('mask', { id: 'm0' }, [shape('rect')])]
  for (let level = 1; level <= 7; level++)
    masks.push(
      shape(
        'mask',
        { id: 'm' + level },
        many(10, () => shape('rect', level % 2 ? { mask: `url(#m${level - 1})` } : { style: `mask: url("#m${level - 1}")` })),
      ),
    )
  assert.equal(svgShapes(svg(...masks, shape('rect', { fill: 'url(#m7)' }))), MOST_SHAPES + 1)
  const pattern = shape(
    'pattern',
    { id: 'p' },
    many(100, () => shape('rect')),
  )
  const sheet = shape('style', {}, [], 'rect { fill: url(#p) }')
  /* What a sheet names, every element may be drawn with: 600 elements, each with the pattern's 101. */
  assert.ok(svgShapes(svg(sheet, pattern, ...many(500, () => shape('rect')))) > MOST_SHAPES)
  assert.ok(svgShapes(svg(pattern, ...many(500, () => shape('rect')))) < 1000)
})

test('a marker is counted once for every corner of the line it is drawn on', () => {
  const marker = shape(
    'marker',
    { id: 'k' },
    many(100, () => shape('circle')),
  )
  const corners = many(2000, (index) => index + ',' + (index % 7)).join(' ')
  assert.ok(svgShapes(svg(marker, shape('polyline', { 'marker-mid': 'url(#k)', points: corners }))) > MOST_SHAPES)
  assert.ok(svgShapes(svg(marker, shape('path', { style: 'marker: url(#k)', d: 'M' + corners.replace(/ /g, ' L') }))) > MOST_SHAPES)
  assert.ok(svgShapes(svg(shape('style', {}, [], 'polyline { marker-mid: url(#k) }'), marker, shape('polyline', { points: corners }))) > MOST_SHAPES)
  /* On a line of three corners it is four times a hundred and one. */
  assert.equal(svgShapes(svg(marker, shape('polyline', { 'marker-start': 'url(#k)', points: '0,0 1,1 2,2' }))), 1 + 101 + 1 + 4 * 101)
})

test('a shape that asks for itself, straight or by way of another, is counted and ends', () => {
  const self = shape('g', { id: 'a' }, [shape('use', { href: '#a' })])
  assert.equal(svgShapes(svg(self)), 3)
  const first = shape('g', { id: 'x' }, [shape('use', { href: '#y' })])
  const second = shape('g', { id: 'y' }, [shape('use', { href: '#x' })])
  assert.ok(svgShapes(svg(first, second)) < 20)
})
