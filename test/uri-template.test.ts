/*
 * What was typed for each part of a resource template, in an address written by hand (src/uri-template.js). That a credential among them is
 * hidden afterwards is in browser-history.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { typedParts } from '../src/uri-template.js'
import { cpuTime } from './support/cpu-time.ts'

const KEY = 'sk-live-48151623'

test('each part has the text in its place, by the text between them or by the sign the next one begins with', () => {
  for (const [template, address, parts] of [
    ['files://{api_key}/docs{?limit}', `files://${KEY}/docs?limit=5`, { api_key: [KEY] }],
    ['notes://memo/{+api_key}/x', 'notes://memo/sk/live/48151623/x', { api_key: ['sk/live/48151623'] }],
    ['notes://list/{api_key}{?limit}', `notes://list/${KEY}`, { api_key: [KEY] }],
    ['notes://list/{api_key}{?limit}', `notes://list/${KEY}?limit=5`, { api_key: [KEY] }],
    ['notes://list/{api_key}{?limit}', `notes://list/${KEY}{?limit}`, { api_key: [KEY] }],
    ['notes://list{/api_key}{#part}', `notes://list/${KEY}#here`, { api_key: [KEY], part: ['here'] }],
    ['notes://list{/user,api_key}{?limit}', `notes://list/kim/${KEY}?limit=5`, { user: ['kim/' + KEY], api_key: ['kim/' + KEY] }],
    ['notes://list{;api_key}/x', `notes://list;api_key=${KEY}/x`, { api_key: [KEY] }],
    ['notes://{api_key:40}/{path*}', `notes://${KEY}/docs`, { api_key: [KEY], path: ['docs'] }],
    /* What stands beside its name in the address is left out, and what comes after it is still found. */
    ['notes://list{?api_key,limit}{#part}', `notes://list?api_key=${KEY}#here`, { part: ['here'] }],
    /* With nothing between them nobody can say where one ends. */
    ['notes://{user}{api_key}/x', `notes://kim${KEY}/x`, { user: ['kim' + KEY], api_key: ['kim' + KEY] }],
    ['notes://{user,api_key}/x', `notes://kim,${KEY}/x`, { user: ['kim,' + KEY], api_key: ['kim,' + KEY] }],
    /* A name that is there twice has both. */
    ['notes://{api_key}/a/{api_key}/{?x}', `notes://${KEY}/a/other-key/`, { api_key: [KEY, 'other-key'] }],
    /* Another address than the template's: all of it can be any part. */
    ['notes://{api_key}/{+path}', `other://${KEY}`, { api_key: ['other://' + KEY], path: ['other://' + KEY] }],
    /* Shorter than the template. */
    ['notes://{api_key}/{+path}/end', `notes://${KEY}`, { api_key: [KEY] }],
    /* As the template has it, and with no part at all. */
    ['notes://{api_key}/{+path}', 'notes://{api_key}/{+path}', {}],
    ['notes://{api_key}/{+path}', 'notes://{api_key}/docs', { path: ['docs'] }],
    ['notes://memo', KEY, {}],
    ['', KEY, {}],
  ] as [string, string, Record<string, string[]>][])
    assert.deepEqual(typedParts(template, address), parts, template + ' ' + address)
})

test('a text between two parts that is in one of them too: a plain part has no / in it, which tells where it ends', () => {
  for (const [template, address, parts] of [
    ['files://{api_key}/{+path}', `files://${KEY}/docs/a.txt`, { api_key: [KEY], path: ['docs/a.txt'] }],
    ['aws://{+secret_key}/{bucket}', 'aws://wJal/K7MD/bPxR/photos', { secret_key: ['wJal/K7MD/bPxR'], bucket: ['photos'] }],
    ['kv://{+path}/{secret_key}', `kv://a/b/c/${KEY}`, { path: ['a/b/c'], secret_key: [KEY] }],
    ['notes://{api_key}/end', `notes://${KEY}/end/more`, { api_key: [KEY] }],
  ] as [string, string, Record<string, string[]>][])
    assert.deepEqual(typedParts(template, address), parts, template + ' ' + address)
})

test('where nothing tells, a part is read in every way it can stand', () => {
  for (const [template, address, parts] of [
    ['db://{+password}@{host}', 'db://p@ss-word-1@db.example', { password: ['p', 'p@ss-word-1'], host: ['ss-word-1@db.example', 'db.example'] }],
    ['kv://{+api_key}/{+path}', 'kv://a/b/c', { api_key: ['a', 'a/b'], path: ['b/c', 'c'] }],
    ['kv://{+path}/{secret_key}/{+more}', 'kv://1/2/3/4', { path: ['1', '1/2'], secret_key: ['2', '2/3', '3'], more: ['3/4', '4'] }],
    /* A key with a / in it, typed for a part that takes none. */
    ['aws://{secret_key}/{bucket}', 'aws://wJal/K7MD/photos', { secret_key: ['wJal', 'wJal/K7MD'], bucket: ['K7MD/photos', 'photos'] }],
  ] as [string, string, Record<string, string[]>][])
    assert.deepEqual(typedParts(template, address), parts, template + ' ' + address)
})

test('a text is given as it was typed and as it reads, and half a %2F is left as it is', () => {
  assert.deepEqual(typedParts('notes://{+api_key}', 'notes://sk%2flive%2F1'), { api_key: ['sk%2flive%2F1', 'sk/live/1'] })
  assert.deepEqual(typedParts('notes://{+api_key}', 'notes://100%2'), { api_key: ['100%2'] })
})

test('a part named as something every object has is read as any other', () => {
  for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
    const parts = typedParts(`notes://{${name}}/{+${name}}{?limit}`, 'notes://one/two?limit=3')
    assert.deepEqual(Object.entries(parts), [[name, ['one', 'two']]], name)
  }
})

test('a template of any length or shape is read at once', () => {
  const words = Array.from({ length: 20000 }, (_, at) => 'word' + at + '/').join('')
  for (const piece of ['{+a}/', '{', '{+a}', '{+a}x', '}{', '{a,', '{a}/']) {
    const template = piece.repeat(1e6 / piece.length)
    const took = cpuTime(() => [words, template, template.slice(1)].map((address) => typedParts(template, address)))
    assert.ok(took < 15000, `${piece} took ${Math.round(took)} ms`)
  }
})
