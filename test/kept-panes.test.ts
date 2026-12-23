/*
 * The panes kept on one visit (src/kept-panes.js): when the pane kept for an item is shown again and when it is drawn anew,
 * and which ones are let go. Moving them in and out of view runs in browser-history.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keptPanes } from '../src/kept-panes.js'

const echo = { name: 'echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }
const at = (name: string, tab = 'tools', server = 'local') => ({ server, tab, name })
const connection = { state: 'connected' }

test('find: the view kept for the same item, on the same server, tab and connection', () => {
  const kept = keptPanes()
  const view = { pane: 'echo pane' }
  assert.equal(kept.find(at('echo'), echo, connection, null), null, 'nothing kept yet')
  assert.equal(kept.keep(at('echo'), echo, connection, view), null)
  assert.equal(kept.find(at('echo'), { ...echo }, connection, null), view, 'an equal copy of the item is the same item')
  assert.equal(kept.find(at('echo', 'prompts'), echo, connection, null), null, 'another tab')
  assert.equal(kept.find(at('echo', 'tools', 'other'), echo, connection, null), null, 'another server')
})

test('find: drawn anew when the item changed, the connection is another one, or a tool link brings values', () => {
  const kept = keptPanes()
  kept.keep(at('echo'), echo, connection, { pane: 'echo pane' })
  const changed = { ...echo, description: 'now says what it does' }
  assert.equal(kept.find(at('echo'), changed, connection, null), null)
  assert.equal(kept.find(at('echo'), echo, { state: 'connected' }, null), null)
  assert.equal(kept.find(at('echo'), echo, connection, { text: 'from a link' }), null)
  assert.ok(kept.find(at('echo'), echo, connection, null))
})

test('keep: returns the view it replaces, so it can be taken off the page, and nothing for the same view', () => {
  const kept = keptPanes()
  const first = { pane: 'first' }
  const second = { pane: 'second' }
  kept.keep(at('echo'), echo, connection, first)
  assert.equal(kept.keep(at('echo'), echo, connection, first), null)
  assert.equal(kept.keep(at('echo'), echo, connection, second), first)
  assert.equal(kept.find(at('echo'), echo, connection, null), second)
})

test('prune: lets go of the items of that tab the server no longer lists, and keeps every other', () => {
  const kept = keptPanes()
  const views = Object.fromEntries(['echo', 'wipe', 'slow'].map((name) => [name, { pane: name }]))
  for (const name of Object.keys(views)) kept.keep(at(name), { name }, connection, views[name])
  const prompt = { pane: 'greet' }
  const elsewhere = { pane: 'wipe elsewhere' }
  kept.keep(at('greet', 'prompts'), { name: 'greet' }, connection, prompt)
  kept.keep(at('wipe', 'tools', 'other'), { name: 'wipe' }, connection, elsewhere)
  assert.deepEqual(kept.prune('local', 'tools', ['echo', 'slow', 'new']), [views.wipe])
  assert.equal(kept.find(at('wipe'), { name: 'wipe' }, connection, null), null)
  assert.equal(kept.find(at('echo'), { name: 'echo' }, connection, null), views.echo)
  assert.equal(kept.find(at('greet', 'prompts'), { name: 'greet' }, connection, null), prompt)
  assert.equal(kept.find(at('wipe', 'tools', 'other'), { name: 'wipe' }, connection, null), elsewhere)
  assert.deepEqual(kept.prune('local', 'tools', ['echo', 'slow']), [])
})

test('dropServer: lets go of every item of a server removed, in every tab, and of no other server', () => {
  const kept = keptPanes()
  const views = [{ pane: 'a' }, { pane: 'b' }, { pane: 'c' }]
  kept.keep(at('echo'), echo, connection, views[0])
  kept.keep(at('greet', 'prompts'), { name: 'greet' }, connection, views[1])
  kept.keep(at('echo', 'tools', 'other'), echo, connection, views[2])
  assert.deepEqual(kept.dropServer('local'), [views[0], views[1]])
  assert.deepEqual(kept.dropServer('local'), [])
  assert.equal(kept.find(at('echo', 'tools', 'other'), echo, connection, null), views[2])
})
