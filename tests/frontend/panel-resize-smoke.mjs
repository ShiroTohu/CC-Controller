// Frontend-only browser test; no API or Minecraft server required.
// Start Vite on 15173 and headless Chromium with --remote-debugging-port=19222.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { WebSocket } = require('ws')
const web = process.env.SMOKE_WEB || 'http://127.0.0.1:15173'
const debug = process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:19222'
const tab = await (await fetch(`${debug}/json/new?about:blank`, { method: 'PUT' })).json()
const socket = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve => socket.on('open', resolve))
let id = 0
const pending = new Map()
socket.on('message', raw => {
  const message = JSON.parse(raw)
  const entry = pending.get(message.id)
  if (!entry) return
  pending.delete(message.id)
  clearTimeout(entry.timer)
  if (message.error) entry.reject(new Error(JSON.stringify(message.error)))
  else entry.resolve(message.result)
})
function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const current = ++id
    const timer = setTimeout(() => reject(new Error(`Timeout: ${method}`)), 15000)
    pending.set(current, { resolve, reject, timer })
    socket.send(JSON.stringify({ id: current, method, params }))
  })
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
  return result.result.value
}
async function settle() {
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
}
async function bounds(selector) {
  return evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; })()`)
}
async function drag(selector, dx, dy) {
  const rect = await bounds(selector)
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx, y: y + dy, button: 'left', buttons: 1 })
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', clickCount: 1 })
  await settle()
}
try {
  await command('Runtime.enable')
  await command('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false })
  await command('Page.navigate', { url: `${web}/tests/panels.html` })
  await evaluate(`new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Fixture did not mount')), 10000);
    const check = () => { if (document.querySelector('.panel-resizer')) { clearTimeout(timer); resolve(true); } else requestAnimationFrame(check); }; check();
  })`)
  await evaluate("localStorage.removeItem('cc-panel-sizes-v1')")
  await evaluate("document.querySelector('.logs-resizer').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))")
  await settle()
  const before = await bounds('.turtle-diagnostics')
  await drag('.diagnostics-resizer', -100, 0)
  assert.equal(Math.round((await bounds('.turtle-diagnostics')).width - before.width), 100)
  const logs = await bounds('.turtle-log-panel')
  await drag('.logs-resizer', 0, -80)
  assert.equal(Math.round((await bounds('.turtle-log-panel')).height - logs.height), 80)
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp' })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp' })
  await settle()
  assert.equal(Math.round((await bounds('.turtle-log-panel')).height - logs.height), 90)
  const saved = await evaluate("JSON.parse(localStorage.getItem('cc-panel-sizes-v1'))")
  assert.equal(saved.diagnostics, 410)
  assert.equal(saved.logs, 310)
  await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 700, deviceScaleFactor: 1, mobile: false })
  await settle()
  const mobile = await bounds('.turtle-diagnostics')
  await drag('.diagnostics-resizer', 0, -30)
  assert.equal(Math.round((await bounds('.turtle-diagnostics')).height - mobile.height), 30)
  assert.ok((await bounds('.world-viewport')).height >= 119)
  const footer = await bounds('.world-footer')
  assert.ok(footer.y + footer.height <= 701)
  await command('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false })
  await settle()
  assert.equal(Math.round((await bounds('.turtle-diagnostics')).width), 410)
  console.log('Panel browser smoke passed: drag, keyboard, persistence, mobile sizing and viewport bounds')
} finally {
  socket.close()
  await fetch(`${debug}/json/close/${tab.id}`)
}
