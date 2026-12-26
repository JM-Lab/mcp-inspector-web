/*
 * What a server asks the person (src/asks.js), the parts that need no browser: the lines a sampling box shows under the
 * messages, and the reply that goes back. The boxes themselves run in browser-tools.test.ts and browser-sampling.test.ts.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sampleFacts, sampleReply } from '../src/asks.js'
import { STRINGS } from '../src/strings.js'
import { CLIENT_INFO } from '../src/conn.js'

const full = {
  maxTokens: 200,
  temperature: 0.4,
  stopSequences: ['END', '\n\n'],
  modelPreferences: { hints: [{ name: 'claude-sonnet' }, {}, { name: 'gpt' }], intelligencePriority: 0.8, costPriority: 0.3 },
  includeContext: 'thisServer',
}

test('sampleFacts: each limit and preference the server sent, in order, in English and Korean', () => {
  assert.deepEqual(sampleFacts(full, STRINGS.en), [
    'Max tokens 200',
    'Temperature 0.4',
    'Stops at "END", "\\n\\n"',
    'Model hints claude-sonnet, gpt',
    'Intelligence 0.8, speed -, cost 0.3',
    'Context asked for: thisServer, not added here',
  ])
  assert.deepEqual(sampleFacts(full, STRINGS.ko).slice(0, 2), ['최대 토큰 200', '온도 0.4'])
  assert.equal(sampleFacts(full, STRINGS.ko)[4], '지능 0.8, 속도 -, 비용 0.3')
})

test('sampleFacts: what was not sent, or says nothing, gives no line', () => {
  assert.deepEqual(sampleFacts({}, STRINGS.en), [])
  assert.deepEqual(sampleFacts({ maxTokens: 0, temperature: 0 }, STRINGS.en), ['Max tokens 0', 'Temperature 0'])
  assert.deepEqual(sampleFacts({ stopSequences: [], modelPreferences: { hints: [{}, null] }, includeContext: 'none', maxTokens: null }, STRINGS.en), [])
})

test('sampleReply: the text as written with the model named, the inspector when none, and nothing for an empty reply', () => {
  assert.deepEqual(sampleReply('  Pack a coat. ', ' my-model '), {
    role: 'assistant',
    content: { type: 'text', text: '  Pack a coat. ' },
    model: 'my-model',
    stopReason: 'endTurn',
  })
  assert.equal(sampleReply('ok', '   ').model, CLIENT_INFO.name)
  assert.equal(sampleReply('ok', undefined).model, CLIENT_INFO.name)
  for (const empty of ['', '  \n ', null, undefined]) assert.equal(sampleReply(empty, 'm'), null)
})
