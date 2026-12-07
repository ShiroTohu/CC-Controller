// Runs against the isolated viewport fixture; controller requests are mocked.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { WebSocket } = require('ws')
const web = process.env.SMOKE_WEB
const debug = process.env.SMOKE_DEBUGGER
assert.ok(web && debug, 'Explicit isolated SMOKE_WEB and SMOKE_DEBUGGER are required')
const tab = await (await fetch(`${debug}/json/new?about:blank`, { method: 'PUT' })).json()
const socket = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve => socket.on('open', resolve))
let id = 0
const pending = new Map()
socket.on('message', raw => {
  const event = JSON.parse(raw)
  const reply = pending.get(event.id)
  if (!reply) return
  pending.delete(event.id)
  clearTimeout(reply.timer)
  event.error ? reply.reject(new Error(JSON.stringify(event.error))) : reply.resolve(event.result)
})
function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const current = ++id
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 20000)
    pending.set(current, { resolve, reject, timer })
    socket.send(JSON.stringify({ id: current, method, params }))
  })
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
  return result.result.value
}
const wait = (condition) => evaluate(`new Promise((resolve, reject) => {
  const end = performance.now() + 12000;
  function check() {
    if (${condition}) return resolve();
    if (performance.now() >= end) return reject(new Error(${JSON.stringify(condition)}));
    requestAnimationFrame(check);
  }
  check();
})`)
const badge = (count) => `document.querySelector('.viewport-turtle-cluster[aria-label^="${count} turtles"]')`
const center = (target) => evaluate(`(() => {
  const {left, top, width, height} = ${target}.getBoundingClientRect();
  return {x:left+width/2,y:top+height/2};
})()`)
async function click(point, clickCount = 1) {
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount })
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount })
}
const zoom = (distance) => evaluate(`(() => {
  const { camera, controls } = modeFixture.canvasState();
  controls.target.set(0,63,0);
  camera.position.set(0,63+${distance},0.1);
  controls.update();
  camera.updateMatrixWorld();
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
})()`)

try {
  await command('Runtime.enable')
  await command('Page.bringToFront')
  await command('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false })
  await command('Page.navigate', { url: `${web}/tests/viewport-modes.html?clusters` })
  await wait(`document.querySelectorAll('.turtle-label').length === 5 && modeFixture.canvasState()?.controls`)
  await zoom(80)
  assert.equal(await evaluate(`document.querySelectorAll('.viewport-turtle-cluster').length`), 0)
  await zoom(225)
  await wait(`${badge(3)} && ${badge(2)} && !document.querySelector('.turtle-label')`)
  assert.match(await evaluate(`${badge(3)}.title`), /3 turtles · 2 online/)
  assert.equal(
    await evaluate(`${badge(3)}.querySelector('svg').innerHTML ===
      document.querySelector('[data-device-id="7"] .device-icon').innerHTML`),
    true,
    'The cluster badge uses the same icon as a turtle in Explorer'
  )
  assert.ok((await center(badge(3))).x + 120 < (await center(badge(2))).x, 'Groups stay local on screen')

  await click(await center(badge(3)))
  const popup = `document.querySelector('[aria-label="Turtle group"]')`
  await wait(`${popup}?.textContent.includes('West offline')`)
  await evaluate(`[...${popup}.querySelectorAll('button')].find(button => button.textContent.includes('West scout')).click()`)
  await wait(`!${popup} && document.querySelector('.turtle-label[data-turtle-id="7"][aria-pressed="true"]')`)
  await wait(`document.querySelectorAll('.viewport-turtle-cluster[aria-label^="2 turtles"]').length === 2`)

  const eye = `document.querySelector('[data-device-id="8"] [aria-label$="in viewport"]')`
  await evaluate(`${eye}.click()`)
  await wait(`document.querySelectorAll('.viewport-turtle-cluster').length === 1 &&
    document.querySelector('.turtle-label[data-turtle-id="9"]') &&
    !document.querySelector('.turtle-label[data-turtle-id="8"]')`)

  const east = await center(badge(2))
  await click(east)
  await wait(popup)
  await click(east, 2)
  await wait(`!${popup} && modeFixture.canvasState().controls.target.x > 59.9 &&
    document.querySelector('.turtle-label[data-turtle-id="10"]') &&
    document.querySelector('.turtle-label[data-turtle-id="12"]')`)

  await evaluate(`document.querySelector('button[aria-label="Time-of-day lighting"]').click()`)
  await wait(`modeFixture.canvasState().scene.fog?.isFogExp2`)
  await zoom(575)
  const before = await evaluate(`modeFixture.canvasState().scene.fog.density`)
  await zoom(577)
  const after = await evaluate(`modeFixture.canvasState().scene.fog.density`)
  assert.ok(Math.abs(after / before - 1) < 0.02, 'Haze must not jump at the overview boundary')

  console.log('PASS: separate turtle clusters, counts, selection, visibility, double-click framing, and continuous haze')
} finally {
  socket.close()
  await fetch(`${debug}/json/close/${tab.id}`)
}
