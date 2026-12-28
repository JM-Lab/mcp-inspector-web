/*
 * A server that asks for a model's reply (sampling) in a real browser, on what test/support/browser-harness.ts starts: the box
 * the request shows in, and the reply a person writes by hand. The server's side is /sample-mcp and /sample-modern-mcp.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, mcp, mount, plainBrowser, skip, useBrowser } from './support/browser-harness.ts'

useBrowser()

test('browser: a server asks for a model reply (sampling), answered by hand', { skip, timeout: 120000 }, async (suite) => {
  suite.beforeEach(plainBrowser)
  const mountSampling = (options: Record<string, unknown>, path = '/sample-mcp') =>
    mount({ servers: [{ key: 'sample', name: 'Summaries', url: mcp.base + path }], ...options })
  const box = `document.querySelector('.mcpi-sample')`
  const askModel = async () => {
    await browser.run(`$t.pick('ask_model'); $t.run(); true`)
    await browser.until(box, 10000)
  }
  const rowTitles = `[...document.querySelectorAll('.mcpi-dbg-row summary')].map((row) => row.querySelector('code').textContent + ' ' + row.querySelector('code').nextElementSibling.textContent)`

  const reply = { role: 'assistant', content: { type: 'text', text: 'Blank dashboard on Safari 18.' }, model: 'mcp-inspector-web', stopReason: 'endTurn' }

  await suite.test('the box shows what the server sent, holds back an empty reply, and sends the written one', async () => {
    await mountSampling({ lang: 'en' })
    await askModel()
    assert.equal(await browser.run(`${box}.getAttribute('aria-label')`), 'A model reply the server asks for')
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-label').textContent`), 'Sampling: Summaries')
    assert.equal(
      await browser.run(`${box}.querySelector('.mcpi-ask-msg').textContent`),
      'The server asks for a model reply. Write it in place of the model and send it.',
    )
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-sample-role')].map((role) => role.textContent)`), ['user', 'assistant', 'user'])
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-sample-text')].map((said) => said.textContent)`), [
      'Sum up this issue in one sentence: the dashboard is blank after sign-in.',
      'Which browser?',
      'Safari 18 [image/png, not shown]',
    ])
    /* The system prompt folded, the rest in one line of facts. */
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-system').open`), false)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-system summary').textContent`), 'System prompt')
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-system p').textContent`), 'You write one-line summaries of bug reports.')
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-sample-facts li')].map((fact) => fact.textContent)`), [
      'Max tokens 200',
      'Temperature 0.2',
      'Stops at "\\n\\n"',
      'Model hints claude-sonnet',
      'Intelligence 0.8, speed 0.5, cost 0.3',
      'Context asked for: thisServer, not added here',
    ])
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-model input').value`), 'mcp-inspector-web')
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-actions button')].map((button) => button.textContent)`), ['Send', 'Decline'])
    /* Nothing written: nothing is sent, and the field says why. */
    await browser.run(`$t.button('Send', ${box}).click(); true`)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-field-err').hidden`), false)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-field-err').textContent`), 'Write the reply first.')
    assert.equal(await browser.run(`document.activeElement === ${box}.querySelector('textarea')`), true)
    await browser.run(`$t.set(${box}.querySelector('textarea'), 'Blank dashboard on Safari 18.'); true`)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-field-err').hidden`), true)
    await browser.run(`$t.button('Send', ${box}).click(); true`)
    await browser.until(`$t.out().includes('Blank dashboard')`, 10000)
    assert.deepEqual(JSON.parse(await browser.run(`$t.out()`)), reply)
    assert.equal(await browser.run(box), null)
    /* The box went with the keyboard in it: it goes back to Run, not to the top of the page. */
    assert.equal(await browser.run(`document.activeElement === document.querySelector('.mcpi-pane .mcpi-run')`), true)
  })

  await suite.test('Debug holds the server request and the reply that went back', async () => {
    await browser.run(`$t.tab('Debug').click(); true`)
    const titles: string[] = await browser.run(rowTitles)
    assert.ok(titles.includes('← sampling/createMessage #0 '), titles.join('\n'))
    assert.ok(
      titles.some((title) => title.startsWith('POST /sample-mcp | response #0')),
      titles.join('\n'),
    )
    await browser.run(`$t.tab('Tools').click(); true`)
  })

  await suite.test('Decline reaches the server as the refusal error, and the box goes', async () => {
    await askModel()
    await browser.run(`$t.button('Decline', ${box}).click(); true`)
    await browser.until(`$t.out().includes('User rejected sampling request')`, 10000)
    assert.equal(await browser.run(box), null)
  })

  await suite.test('a request the server takes back closes its box', async () => {
    await browser.run(`$t.pick('ask_model_withdrawn'); $t.set($t.field('later'), '1500'); $t.run(); true`)
    await browser.until(box, 10000)
    /* A request with only its messages and a limit: no folded system prompt, and only that fact. */
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-system')`), null)
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-sample-facts li')].map((fact) => fact.textContent)`), ['Max tokens 10'])
    await browser.until(`$t.out() === 'withdrawn'`, 10000)
    assert.equal(await browser.run(box), null)
  })

  await suite.test('Cmd+Enter in the reply sends it', async () => {
    await askModel()
    await browser.run(`(() => {
      const reply = ${box}.querySelector('textarea')
      $t.set(reply, 'By key.')
      reply.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }))
      return true
    })()`)
    await browser.until(`$t.out().includes('By key.')`, 10000)
    assert.equal(await browser.run(box), null)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('a server on the 2026-07-28 revision asks the same way and gets the reply', async () => {
    await mountSampling({ lang: 'en' }, '/sample-modern-mcp')
    await askModel()
    await browser.run(`$t.set(${box}.querySelector('textarea'), 'Blank dashboard on Safari 18.'); $t.button('Send', ${box}).click(); true`)
    await browser.until(`$t.out().includes('Blank dashboard')`, 10000)
    assert.deepEqual(JSON.parse(await browser.run(`$t.out()`)), reply)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('in Korean, at a phone width: its words, the role over what was said, and nothing wider than the screen', async () => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false })
    await mountSampling({ lang: 'ko' })
    await askModel()
    assert.equal(await browser.run(`${box}.getAttribute('aria-label')`), '서버의 모델 답 요청')
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-label').textContent`), 'Sampling: Summaries')
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-actions button')].map((button) => button.textContent)`), ['보내기', '거절'])
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-ask-msg').textContent`), '서버가 모델의 답을 요청했어요. 모델 대신 답을 써서 보내세요.')
    assert.equal(await browser.run(`${box}.querySelectorAll('.mcpi-sample-text')[2].textContent`), 'Safari 18 [image/png, 표시하지 않음]')
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-sample-system summary').textContent`), 'System prompt')
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-sample-facts li')].map((fact) => fact.textContent)`), [
      '최대 토큰 200',
      '온도 0.2',
      '멈춤 문자열 "\\n\\n"',
      '모델 힌트 claude-sonnet',
      '지능 0.8, 속도 0.5, 비용 0.3',
      '요청한 맥락 thisServer: 여기서는 덧붙이지 않아요',
    ])
    assert.deepEqual(await browser.run(`[...${box}.querySelectorAll('.mcpi-lab > span')].map((label) => label.textContent)`), ['답', '모델 이름'])
    await browser.run(`$t.button('보내기', ${box}).click(); true`)
    assert.equal(await browser.run(`${box}.querySelector('.mcpi-field-err').textContent`), '답을 먼저 쓰세요.')
    /* The role sits over its words, which keep the width of the box. */
    assert.equal(
      await browser.run(
        `(() => { const role = ${box}.querySelector('.mcpi-sample-role').getBoundingClientRect(), said = ${box}.querySelector('.mcpi-sample-text').getBoundingClientRect(); return role.bottom <= said.top + 1 && Math.abs(role.left - said.left) < 2 })()`,
      ),
      true,
    )
    assert.equal(
      await browser.run(
        `[...${box}.querySelectorAll('*')].every((part) => part.getBoundingClientRect().right <= innerWidth && part.scrollWidth <= part.clientWidth + 1)`,
      ),
      true,
    )
    await browser.run(`$t.button('거절', ${box}).click(); true`)
    await browser.until(`$t.out().includes('User rejected sampling request')`, 10000)
    await browser.run(`inst.destroy(); true`)
  })

  await suite.test('no uncaught errors in the page', async () => {
    assert.deepEqual(browser.errors, [])
  })
})
