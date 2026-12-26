/*
 * A part's own styles (src/own-style.js): adopted by the tree the part is shown in, once, and a <style> element where they cannot be.
 * The trees here are stand-ins: what a browser really does is in test/browser-embed.test.ts.
 */
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { ownStyle } from '../src/own-style.js'

type Style = { dataset: Record<string, string>; textContent: string }
const world = globalThis as Record<string, unknown>
const holderOf = () => {
  const children: Style[] = []
  return { children, append: (style: Style) => children.push(style) }
}
const styleMaker = { createElement: (): Style => ({ dataset: {}, textContent: '' }) }
/** A document: with `adopts`, one that takes stylesheets. */
const page = ({ adopts = true } = {}) => ({ head: holderOf(), ...styleMaker, ...(adopts ? { adoptedStyleSheets: [] as unknown[] } : {}) })
/** A shadow tree of a document, and an element in it. */
const shadowOf = (ownerDocument: unknown, { adopts = true } = {}) => {
  const tree = { ...holderOf(), ownerDocument, ...(adopts ? { adoptedStyleSheets: [] as unknown[] } : {}) }
  return { tree, inside: { isConnected: true, getRootNode: () => tree } }
}
class Sheet {
  css = ''
  replaceSync(css: string) {
    this.css = css
  }
}
afterEach(() => {
  delete world.document
  delete world.CSSStyleSheet
})

test('with no document (a server, a test), nothing is done and nothing breaks', () => {
  assert.equal(ownStyle('nowhere', '.a{}', undefined), undefined)
})

test('a tree adopts the stylesheet once, and the document and a shadow tree share the one that was made', () => {
  const doc = page()
  world.document = doc
  world.CSSStyleSheet = Sheet
  const { tree, inside } = shadowOf(doc)
  ownStyle('shared', '.a{color:red}', undefined)
  ownStyle('shared', '.a{color:red}', inside)
  ownStyle('shared', '.a{color:red}', inside)
  assert.equal(doc.adoptedStyleSheets.length, 1)
  assert.equal(tree.adoptedStyleSheets.length, 1)
  assert.equal(tree.adoptedStyleSheets[0], doc.adoptedStyleSheets[0])
  assert.equal((doc.adoptedStyleSheets[0] as Sheet).css, '.a{color:red}')
  assert.deepEqual([doc.head.children.length, tree.children.length], [0, 0], 'no <style> element anywhere')
})

test('what a tree adopted before stays, and each part adds its own', () => {
  const doc = page()
  doc.adoptedStyleSheets.push('the page’s own')
  world.document = doc
  world.CSSStyleSheet = Sheet
  ownStyle('first-part', '.a{}', undefined)
  ownStyle('second-part', '.b{}', undefined)
  assert.equal(doc.adoptedStyleSheets[0], 'the page’s own')
  assert.deepEqual(
    doc.adoptedStyleSheets.slice(1).map((sheet) => (sheet as Sheet).css),
    ['.a{}', '.b{}'],
  )
})

test('an element that is in no tree yet gets its styles in the document', () => {
  const doc = page()
  world.document = doc
  world.CSSStyleSheet = Sheet
  const { tree, inside } = shadowOf(doc)
  ownStyle('loose', '.a{}', { ...inside, isConnected: false })
  assert.deepEqual([doc.adoptedStyleSheets.length, tree.adoptedStyleSheets.length], [1, 0])
})

test('a browser with no such stylesheets gets a <style> element, once, in the head or in the shadow tree', () => {
  const doc = page({ adopts: false })
  world.document = doc
  const { tree, inside } = shadowOf(doc, { adopts: false })
  for (const near of [undefined, undefined, inside, inside]) ownStyle('old-browser', '.a{}', near)
  assert.deepEqual(doc.head.children, [{ dataset: { mcpiStyle: 'old-browser' }, textContent: '.a{}' }])
  assert.deepEqual(tree.children, [{ dataset: { mcpiStyle: 'old-browser' }, textContent: '.a{}' }])
  ownStyle('another-part', '.b{}', undefined)
  assert.equal(doc.head.children.length, 2, 'each part has its own element')
})

test('a stylesheet that cannot be made, or that a tree refuses, falls back to the element', () => {
  const doc = page()
  world.document = doc
  world.CSSStyleSheet = class {
    replaceSync() {
      throw new Error('not here')
    }
  }
  ownStyle('unmade', '.a{}', undefined)
  assert.deepEqual([doc.adoptedStyleSheets.length, doc.head.children.length], [0, 1])

  world.CSSStyleSheet = Sheet
  const other = page()
  const { tree, inside } = shadowOf(other)
  Object.defineProperty(tree, 'adoptedStyleSheets', {
    get: () => [],
    set: () => {
      throw new Error('made in another document')
    },
  })
  ownStyle('refused', '.a{}', inside)
  assert.deepEqual(tree.children, [{ dataset: { mcpiStyle: 'refused' }, textContent: '.a{}' }])
  assert.equal(other.head.children.length, 0, 'in the tree the part is in, made by that tree’s document')
})
