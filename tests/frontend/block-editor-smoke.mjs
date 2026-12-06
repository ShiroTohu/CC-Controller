import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(
  new URL('../../frontend/package.json', import.meta.url)
)
const { WebSocket } = require('ws')
const web = process.env.SMOKE_WEB || 'http://127.0.0.1:25189'
const debug = process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:29239'
const tab = await (
  await fetch(`${debug}/json/new?about:blank`, { method: 'PUT' })
).json()
const socket = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise((resolve) => socket.on('open', resolve))
let id = 0
const pending = new Map()
const errors = []
socket.on('message', (raw) => {
  const event = JSON.parse(raw)
  if (event.method === 'Runtime.exceptionThrown')
    errors.push(event.params.exceptionDetails.text)
  const item = pending.get(event.id)
  if (!item) return
  pending.delete(event.id)
  clearTimeout(item.timer)
  event.error
    ? item.reject(new Error(JSON.stringify(event.error)))
    : item.resolve(event.result)
})
function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const current = ++id
    const timer = setTimeout(
      () => reject(new Error(`${method} timed out`)),
      20000
    )
    pending.set(current, { resolve, reject, timer })
    socket.send(JSON.stringify({ id: current, method, params }))
  })
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  })
  assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
  return result.result.value
}
async function navigate(method, params = {}) {
  const loaded = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Page load timed out')),
      20000
    )
    const listener = (raw) => {
      if (JSON.parse(raw).method !== 'Page.loadEventFired') return
      clearTimeout(timer)
      socket.off('message', listener)
      resolve()
    }
    socket.on('message', listener)
  })
  await command(method, params)
  await loaded
}
const frame = () =>
  evaluate(
    'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
  )
const wait = (condition) =>
  evaluate(`new Promise((resolve,reject) => {
  const end = performance.now() + 15000
  function check() {
    if (${condition}) return resolve(true)
    if (performance.now() > end) return reject(new Error(${JSON.stringify(condition)} + ': ' + document.body.innerText))
    requestAnimationFrame(check)
  }
  check()
})`)
const click = (label) =>
  evaluate(
    `document.querySelector('[aria-label=${JSON.stringify(label)}]').click()`
  )
const button = (text) =>
  evaluate(
    `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}).click()`
  )
async function property(key, value) {
  await evaluate(`(() => {
    const input = document.querySelector('[aria-label="Block property ${key}"]')
    const encoded = ${JSON.stringify(JSON.stringify(value))}
    if (input.tagName === 'SELECT') { input.value = encoded; input.dispatchEvent(new Event('change', { bubbles: true })) }
    else {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(String(value))})
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })()`)
  await frame()
}
const ready = () =>
  wait(
    `document.querySelector('.block-property-editor fieldset') && !document.querySelector('.block-property-editor fieldset').disabled`
  )
const save = async () => {
  await button('Save block properties')
  await ready()
}
const text = () =>
  evaluate(`document.querySelector('.block-property-editor').innerText`)
async function viewportClick({ drag = false, modifiers = 0 } = {}) {
  const point = await evaluate(
    `(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`
  )
  await command('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    ...point,
    modifiers
  })
  await command('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...point,
    button: 'left',
    buttons: 1,
    clickCount: 1,
    modifiers
  })
  if (drag)
    await command('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: point.x + 15,
      y: point.y,
      buttons: 1
    })
  await command('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: point.x + (drag ? 15 : 0),
    y: point.y,
    button: 'left',
    clickCount: 1,
    modifiers
  })
  await frame()
}
try {
  await command('Runtime.enable')
  await command('Page.enable')
  await command('Emulation.setDeviceMetricsOverride', {
    width: 1200,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false
  })
  await navigate('Page.navigate', { url: `${web}/tests/block-editor.html` })
  await wait(`window.blockEditorFixture && document.querySelector('canvas')`)
  await evaluate(`sessionStorage.removeItem('block-editor-rows')`)
  await navigate('Page.reload')
  await wait(
    `window.blockEditorFixture && window.blockEditorScene?.children.some(c => c.userData.terrainChunk)`
  )
  await click('Filter blocks')
  await click('Expand minecraft:oak_slab coordinates')
  await frame()
  await evaluate(`document.querySelector('.block-type-row input').click()`)
  await frame()
  assert.deepEqual(await evaluate(`blockEditorFixture.types`), [
    'minecraft:oak_slab'
  ])
  assert.equal(
    await evaluate(`blockEditorFixture.selected`),
    null,
    'Type checkboxes do not select or edit occurrences'
  )
  assert.equal(
    await evaluate(
      `blockEditorFixture.requests.filter(r => r.method === 'PATCH').length`
    ),
    0
  )
  await evaluate(`document.querySelector('.block-type-row input').click()`)
  await frame()
  assert.equal(
    await evaluate(
      `document.querySelectorAll('.block-occurrences > button').length`
    ),
    40
  )
  await button('Next coordinates')
  await frame()
  assert.match(
    await evaluate(`document.querySelector('.block-occurrences').innerText`),
    /Page 2 of 4/
  )
  await button('Previous coordinates')
  await frame()
  await button('0, 0, 0')
  await ready()
  assert.match(await text(), /Unknown/)
  assert.equal(
    await evaluate(
      `document.querySelectorAll('.block-property-editor').length`
    ),
    1
  )
  assert.ok(
    await evaluate(
      `blockEditorScene.getObjectByName('Selected block')?.position.x === 0`
    )
  )
  await property('type', 'top')
  await evaluate(`blockEditorFixture.holdWrite(true)`)
  await button('Save block properties')
  await evaluate(
    `document.querySelector('.block-property-editor form').requestSubmit()`
  )
  await wait(
    `blockEditorFixture.requests.filter(r => r.method === 'PATCH').length === 1`
  )
  await evaluate(`blockEditorFixture.releaseWrite()`)
  await ready()
  assert.match(await text(), /Set manually — awaiting turtle confirmation/)
  assert.deepEqual(
    await evaluate(
      `blockEditorFixture.requests.find(r => r.method === 'PATCH').body`
    ),
    {
      expected_revision: 'initial:opaque',
      properties: { type: 'top' }
    }
  )
  await evaluate(`blockEditorFixture.scanner()`)
  await frame()
  assert.match(await text(), /Set manually/)
  await button('Clear manual type')
  await save()
  assert.match(await text(), /Unknown/)
  assert.deepEqual(
    await evaluate(
      `blockEditorFixture.requests.filter(r => r.method === 'PATCH').at(-1).body.properties`
    ),
    { type: null }
  )
  await property('type', 'top')
  await save()
  await evaluate(`blockEditorFixture.inspect({ type: 'top' })`)
  await wait(`document.querySelector('[data-provenance="Verified by turtle"]')`)
  await ready()
  assert.match(await text(), /Verified by turtle/)
  await property('type', 'bottom')
  await save()
  await button('Clear manual type')
  await save()
  assert.equal(
    await evaluate(
      `document.querySelector('[aria-label="Block property type"]').value`
    ),
    '"top"'
  )
  assert.match(await text(), /Verified by turtle/)
  await property('type', 'bottom')
  await save()
  await evaluate(`blockEditorFixture.inspect({ type: 'double' })`)
  await wait(
    `document.querySelector('[aria-label="Block property type"]').value === '"double"'`
  )
  assert.doesNotMatch(await text(), /Set manually/)

  await property('type', 'top')
  await evaluate(`blockEditorFixture.silentlyInspect()`)
  await button('Save block properties')
  await wait(
    `document.querySelector('.block-property-editor').innerText.includes('changed on the server')`
  )
  assert.ok(
    await evaluate(
      `document.querySelector('.block-property-editor fieldset').disabled`
    )
  )
  await button('Reload latest')
  await ready()
  assert.equal(
    await evaluate(
      `document.querySelector('[aria-label="Block property type"]').value`
    ),
    '"bottom"'
  )
  await property('type', 'top')
  await evaluate(`blockEditorFixture.inspect({ type: 'double' })`)
  await wait(
    `document.querySelector('.block-property-editor').innerText.includes('changed on the server')`
  )
  await button('Reload latest')
  await ready()
  await evaluate(`blockEditorFixture.setStatus('reconnecting')`)
  await frame()
  assert.ok(
    await evaluate(
      `document.querySelector('.block-property-editor fieldset').disabled`
    )
  )
  await evaluate(`blockEditorFixture.setStatus('live')`)
  await ready()

  await evaluate(
    `blockEditorFixture.inspect({ axis: 'z' }, '0,0,0', 'minecraft:oak_log')`
  )
  await wait(`document.querySelector('[aria-label="Block property axis"]')`)
  assert.doesNotMatch(await text(), /Block property type/)
  assert.ok(
    await evaluate(
      `!document.querySelector('[aria-label="Block property type"]')`
    )
  )
  await click('Close block details')
  await click('Filter blocks')
  await click('Expand minecraft:oak_door coordinates')
  await button('3, 0, 0')
  await wait(
    `document.querySelector('.block-property-editor').innerText.includes('Read-only')`
  )
  assert.ok(
    await evaluate(
      `document.querySelector('.block-property-editor fieldset').disabled`
    )
  )
  await click('Close block details')
  await click('Filter blocks')
  await click('Expand minecraft:wheat coordinates')
  await button('-3, 0, 0')
  await ready()
  await property('age', 6)
  await save()
  assert.deepEqual(
    await evaluate(
      `blockEditorFixture.requests.filter(r => r.method === 'PATCH').at(-1).body.properties`
    ),
    { age: 6 }
  )
  await click('Close block details')
  await click('Filter blocks')
  await click('Expand mod:machine coordinates')
  await button('-6, 0, 0')
  await ready()
  await property('enabled', false)
  await property('count', 3)
  await property('mode', 'busy')
  await save()
  assert.deepEqual(
    await evaluate(
      `blockEditorFixture.requests.filter(r => r.method === 'PATCH').at(-1).body.properties`
    ),
    { enabled: false, count: 3, mode: 'busy' }
  )
  await button('Clear manual mode')
  await save()
  assert.equal(
    await evaluate(
      `document.querySelector('[aria-label="Block property mode"]').value`
    ),
    'idle'
  )
  await click('Close block details')
  await viewportClick({ drag: true })
  assert.equal(await evaluate(`blockEditorFixture.selected`), null)
  await viewportClick({ modifiers: 8 })
  assert.equal(await evaluate(`blockEditorFixture.selected`), null)
  await evaluate(`blockEditorFixture.setPicking(false)`)
  await frame()
  await viewportClick()
  assert.equal(
    await evaluate(`blockEditorFixture.selected`),
    null,
    'Mining/tool callers can disable editor picking'
  )
  await evaluate(`blockEditorFixture.setPicking(true)`)
  await frame()
  await viewportClick()
  await ready()
  assert.equal(await evaluate(`blockEditorFixture.selected`), '0,0,0')
  await property('axis', 'x')
  await save()
  await navigate('Page.reload')
  await wait(
    `window.blockEditorFixture && window.blockEditorScene?.children.some(c => c.userData.terrainChunk)`
  )
  await viewportClick()
  await ready()
  assert.match(await text(), /Set manually/)
  assert.equal(
    await evaluate(
      `document.querySelector('[aria-label="Block property axis"]').value`
    ),
    '"x"'
  )
  await evaluate(`blockEditorFixture.setScope(2, 'minecraft:the_nether')`)
  await frame()
  assert.ok(
    await evaluate(
      `!document.querySelector('.block-property-editor') && !blockEditorScene.getObjectByName('Selected block')`
    )
  )
  await viewportClick()
  await ready()
  assert.ok(
    await evaluate(
      `blockEditorFixture.requests.at(-1).url.includes('world_id=2') && blockEditorFixture.requests.at(-1).url.includes('minecraft%3Athe_nether')`
    )
  )
  await evaluate(`blockEditorFixture.holdNextGet()`)
  await button('Reload latest')
  await frame()
  await evaluate(
    `blockEditorFixture.setScope(3, 'minecraft:overworld'); blockEditorFixture.releaseGet()`
  )
  await frame()
  assert.ok(
    await evaluate(
      `!document.querySelector('.block-property-editor') && !blockEditorScene.getObjectByName('Selected block')`
    ),
    'Late response from a previous scope cannot reopen or update selection'
  )
  await viewportClick()
  await ready()
  await command('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false
  })
  await frame()
  assert.ok(await evaluate(`document.documentElement.scrollWidth <= 390`))
  assert.deepEqual(errors, [])
  console.log(
    'Block editor browser checks passed: bounded occurrences, single-cell picking/highlight, typed PATCH, manual clear, verification/replacement, stale conflicts, read-only/disconnect, scope, reload and mobile.'
  )
} finally {
  socket.close()
  await fetch(`${debug}/json/close/${tab.id}`)
}
