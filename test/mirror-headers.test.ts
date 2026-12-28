/*
 * Headers that say again what a tool is given (src/mirror-headers.js), by the rules and the examples of revision 2026-07-28, and as the SDK sends
 * them outside a browser. What a browser does with them is in browser-mirror.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { headersFor, headerText, isMirrored, listed, textOfHeader } from '../src/mirror-headers.js'
import { Conn } from '../src/conn.js'
import { startMcpServer } from './support/mcp-server.ts'
import { mirrorServer } from './support/mirror-server.ts'

const asking = (type: unknown, header: unknown) => ({ type, 'x-mcp-header': header })

test('a value as a header can hold it: plain text as it is, anything else in base64', () => {
  const written = {
    Seoul: 'Seoul',
    'us-west1 / a': 'us-west1 / a',
    'a\tb': 'a\tb',
    'Hello, 世界': '=?base64?SGVsbG8sIOS4lueVjA==?=',
    서울: '=?base64?7ISc7Jq4?=',
    ' padded ': '=?base64?IHBhZGRlZCA=?=',
    'line1\nline2': '=?base64?bGluZTEKbGluZTI=?=',
    '=?base64?literal?=': '=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=',
    '': '=?base64??=',
  }
  for (const [text, header] of Object.entries(written)) assert.equal(headerText(text), header)
})

test('the headers of a call: text, whole numbers, true and false, at any depth, and none for a value that is not there', () => {
  const schema = {
    type: 'object',
    properties: {
      city: asking('string', 'City'),
      days: asking('integer', 'Days'),
      dry: asking('boolean', 'Dry-Run'),
      place: { type: 'object', properties: { region: asking('string', 'Region') } },
      note: { type: 'string' },
    },
  }
  assert.deepEqual(headersFor(schema, { city: 'Seoul', days: 3, dry: false, place: { region: '서울' }, note: 'x' }), {
    'Mcp-Param-City': 'Seoul',
    'Mcp-Param-Days': '3',
    'Mcp-Param-Dry-Run': 'false',
    'Mcp-Param-Region': '=?base64?7ISc7Jq4?=',
  })
  assert.deepEqual(headersFor(schema, { city: '' }), { 'Mcp-Param-City': '=?base64??=' }, 'an empty text is a value')
  const none = [{}, undefined, null, 'text', { city: null }, { city: undefined }, { city: ['Seoul'] }, { days: 2 ** 60 }, { days: NaN }, { place: 'Seoul' }]
  for (const args of none) assert.deepEqual(headersFor(schema, args), {}, JSON.stringify(args))
  for (const odd of [undefined, null, true, 'x', { properties: 'x' }, { properties: { city: null } }]) assert.deepEqual(headersFor(odd, { city: 'Seoul' }), {})
  assert.deepEqual(headersFor(schema, JSON.parse('{"constructor":"x","__proto__":"y"}')), {}, 'only what the schema names counts, not what every object has')
})

test('only a text, a whole number or true and false can ask for a header, under a name a header can have', () => {
  const wrong = [
    asking('number', 'City'),
    asking(['string'], 'City'),
    asking(undefined, 'City'),
    asking('string', ''),
    asking('string', 'My City'),
    asking('string', 'City\r\nX-Evil: 1'),
    asking('string', '도시'),
    asking('string', 5),
  ]
  for (const property of wrong) assert.deepEqual(headersFor({ properties: { city: property } }, { city: 'Seoul' }), {}, JSON.stringify(property))
})

test('what a header says is read back, and one that is no base64 stays as it is', () => {
  for (const text of ['Seoul', 'notes://메모/today', ' at either end ', '=?base64?U2VvdWw=?=', 'line\nbreak'])
    assert.equal(textOfHeader(headerText(text)), text)
  for (const value of ['', 'Seoul', '=?base64?', '=?base64??=', '=?base64?not base64!?=', '=?utf-8?B?U2VvdWw=?=']) assert.equal(textOfHeader(value), value)
})

test('names of headers: which ones are these, and a line of the first few, cut short', () => {
  assert.ok(isMirrored('mcp-param-city') && isMirrored('Mcp-Param-City'))
  for (const other of ['mcp-method', 'mcp-name', 'x-mcp-param-city', '']) assert.ok(!isMirrored(other), other)
  assert.equal(listed(['Mcp-Param-A', 'Mcp-Param-B']), 'Mcp-Param-A, Mcp-Param-B')
  assert.equal(listed(Array.from({ length: 20 }, (_, at) => 'H' + at)), 'H0, H1, H2, H3, H4, H5, H6, H7, …')
  assert.equal(listed(['H'.repeat(5000)]).length, 100)
})

test('outside a browser the SDK sends the headers itself, the same ones', async () => {
  const mirror = mirrorServer()
  const server = await startMcpServer({ fixtures: mirror.fixtures, route: mirror.route })
  const conn = new Conn({ key: 'k', url: server.base + '/mirror-mcp' })
  try {
    const { tools } = (await conn.connect()) as { tools: { name: string; inputSchema: object }[] }
    const args = { city: '서울', days: 3, place: { region: ' kr ' }, api_key: 'sk-1234' }
    await conn.send('tools/call', { name: 'forecast', arguments: args })
    const sent = Object.fromEntries(Object.entries(mirror.calls.at(-1)!).filter(([name]) => isMirrored(name)))
    const ours = headersFor(tools.find((tool) => tool.name === 'forecast')!.inputSchema, args)
    assert.deepEqual(sent, Object.fromEntries(Object.entries(ours).map(([name, value]) => [name.toLowerCase(), value])))
    assert.equal(Object.keys(sent).length, 4)
  } finally {
    conn.close()
    await server.close()
  }
})
