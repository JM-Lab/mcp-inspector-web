/*
 * Whether an answer fits the output schema of its tool (src/output-check.js). Hostile schemas and answers are in hostile-input.test.ts, the
 * page in browser-diagnose.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkOutput } from '../src/output-check.js'
import { cpuTime } from './support/cpu-time.ts'

const TOTAL = { type: 'object', properties: { total: { type: 'number' } }, required: ['total'] }
const check = (outputSchema: unknown, structuredContent?: unknown, more = {}) =>
  checkOutput({ name: 'x', inputSchema: {}, outputSchema }, { content: [], ...(structuredContent === undefined ? {} : { structuredContent }), ...more })
const NOT_CHECKED = { unchecked: '' }

test('an answer that fits, a tool with no output schema, and an answer that is an error have nothing to say', () => {
  assert.equal(check(TOTAL, { total: 3, more: 'x' }), null)
  assert.equal(check(undefined, { total: 'many' }), null)
  assert.equal(check(TOTAL, undefined, { isError: true }), null)
  assert.equal(check(TOTAL, { total: 'many' }, { isError: true }), null)
  assert.equal(checkOutput({ name: 'x', outputSchema: TOTAL }, undefined), null, 'no answer at all')
  assert.equal(check({ type: 'array' }, []), null)
})

test('the first thing that does not fit is said by where it is, not by what stands around it', () => {
  const Day = { type: 'object', required: ['high'], properties: { high: { type: 'integer' } } }
  const days = { type: 'object', $defs: { Day }, properties: { days: { type: 'array', items: { $ref: '#/$defs/Day' } } } }
  for (const [schema, content, at, why] of [
    [TOTAL, { total: 'many' }, '/total', 'Instance type "string" is invalid. Expected "number".'],
    [TOTAL, {}, '/', 'Instance does not have required property "total".'],
    [TOTAL, null, '/', 'Instance type "null" is invalid. Expected "object".'],
    [days, { days: [{ high: 3 }, {}, { high: 2.5 }] }, '/days/1', 'Instance does not have required property "high".'],
    [{ ...TOTAL, additionalProperties: false }, { total: 1, extra: 1 }, '/', 'Property "extra" does not match additional properties schema.'],
    [{ properties: { a: { anyOf: [{ type: 'string' }, { type: 'null' }] } } }, { a: 5 }, '/a', 'Instance does not match any subschemas.'],
    [{ properties: { '가 나/다': { type: 'string' } } }, { '가 나/다': 1 }, '/가 나~1다', 'Instance type "number" is invalid. Expected "string".'],
  ] as const)
    assert.deepEqual(check(schema, content), { at, why })
})

test('no structured content where the tool promises it, and a schema that cannot be read or followed', () => {
  assert.deepEqual(check(TOTAL), { missing: true })
  assert.deepEqual(check({ $schema: 'https://schema.example/my-dialect', type: 'object' }, {}), {
    unchecked: 'JSON Schema declares an unsupported dialect ("$schema": "https://schema.example/my-dialect")',
  })
  assert.deepEqual(check({ properties: { a: { $ref: '#/$defs/no' } } }, { a: 1 }), { unchecked: 'Unresolved $ref "#/$defs/no"' })
  assert.match(check({ properties: { a: { pattern: '(' } } }, { a: 'x' })?.unchecked || '', /^Invalid regular expression/)
  assert.match(check({ required: 5 }, {})?.unchecked || '', /not iterable/)
  const long = check({ $schema: 'x'.repeat(5000) }, {})?.unchecked || ''
  assert.ok(long.length > 100 && long.length <= 201)
})

test("the tool's own schema is left as it was, and a value in it is compared as it is", () => {
  const schema = { type: 'object', properties: { url: { type: 'string', format: 'url', pattern: '^(a+)+$' } }, patternProperties: { '^(b+)+$': {} } }
  const before = JSON.stringify(schema)
  check(schema, { url: 'x' })
  assert.equal(JSON.stringify(schema), before)
  assert.deepEqual(Object.getOwnPropertyNames(schema), ['type', 'properties', 'patternProperties'])
  assert.equal(check({ const: { pattern: '^(a+)+$', format: 'url' } }, { pattern: '^(a+)+$', format: 'url' }), null)
  assert.equal(check({ properties: { pattern: { type: 'string' } } }, { pattern: 'x' }), null)
})

test('a pattern is tried where it is quick, and where it is not the answer is said to be unchecked, never to be wrong', () => {
  const pattern = (words: string, code: unknown, more = {}) => check({ properties: { code: { type: 'string', pattern: words, ...more } } }, { code })
  const wrong = { at: '/code', why: 'String does not match pattern.' }
  for (const [words, fits] of [
    ['^[A-Z]{3}$', 'ABC'],
    ['^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(\\.\\d+)?Z$', '2026-12-23T10:00Z'],
    ['^[^@]+@[^@]+\\.[^@]+$', 'a@b.example'],
    ['^(red|green|blue)$', 'red'],
    ['^https?://.+$', 'https://a.example'],
  ]) {
    assert.equal(pattern(words, fits), null, words)
    assert.deepEqual(pattern(words, 'nope'), wrong, words)
  }
  for (const slow of ['^(a+)+$', '^(a|a)*$', '(a|a)'.repeat(30), '^(.*)\\1x$', '^(?<x>.*)\\k<x>$', '^a*a*a*a*$'])
    assert.deepEqual(pattern(slow, 'aaa'), NOT_CHECKED, slow)
  assert.deepEqual(pattern('^a*$', 'a'.repeat(5000)), NOT_CHECKED, 'too long to try')
  assert.deepEqual(pattern('^(a+)+$', 5), { at: '/code', why: 'Instance type "number" is invalid. Expected "string".' }, 'what comes before it is checked')
  /* Left out, it would make these wrong. */
  assert.deepEqual(check({ not: { pattern: '^(a+)+$' } }, 'b'), NOT_CHECKED)
  assert.deepEqual(check({ oneOf: [{ pattern: '^(a+)+$' }, { type: 'string' }] }, 'b'), NOT_CHECKED)
  /* An email address is checked by its format. */
  const email = "^(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-\\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$"
  assert.equal(pattern(email, 'a@b.example', { format: 'email' }), null)
  assert.deepEqual(pattern(email, 'nobody', { format: 'email' }), { at: '/code', why: 'String does not match format "email".' })
})

test('names that go by a pattern, and items that have to differ, are looked at up to a number of them', () => {
  const named = { patternProperties: { '^x-': { type: 'number' } }, additionalProperties: false }
  assert.equal(check(named, { 'x-a': 1 }), null)
  assert.deepEqual(check(named, { 'x-a': 'one' }), { at: '/x-a', why: 'Instance type "string" is invalid. Expected "number".' })
  assert.deepEqual(check(named, { other: 1 }), { at: '/', why: 'Property "other" does not match additional properties schema.' })
  assert.deepEqual(check({ patternProperties: { '^(a+)+$': {} } }, { a: 1 }), NOT_CHECKED)
  assert.equal(check({ patternProperties: { '^(a+)+$': {} } }, {}), null)
  const items = (count: number) => Array.from({ length: count }, (_, at) => at)
  assert.equal(check({ uniqueItems: true }, items(200)), null)
  assert.deepEqual(check({ uniqueItems: true }, [1, 2, 1]), { at: '/', why: 'Duplicate items at indexes 0 and 2.' })
  assert.deepEqual(check({ uniqueItems: true }, items(201)), NOT_CHECKED)
  /* Items are compared by all that is in them, which no clock could stop. */
  const large = (count: number) => Array.from({ length: count }, (_, at) => [...Array(40000).fill(0), at])
  const manyLarge = large(100)
  const took = cpuTime(() => assert.deepEqual(check({ uniqueItems: true }, manyLarge), NOT_CHECKED))
  assert.ok(took < 1000, `it took ${Math.round(took)} ms`)
  assert.equal(check({ uniqueItems: true }, large(3)), null)
})
