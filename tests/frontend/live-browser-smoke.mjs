// Optional integration smoke test. Start an isolated API and Vite dev server,
// plus headless Chromium with --remote-debugging-port=19222. Requires Node 22+.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'

const api = process.env.SMOKE_API || 'ws://127.0.0.1:18000'
const web = process.env.SMOKE_WEB || 'http://127.0.0.1:15173'
const debuggerUrl = process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:19222'
const target = await (await fetch(`${debuggerUrl}/json/new?about:blank`, { method: 'PUT' })).json()
const browser = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => { browser.onopen = resolve; browser.onerror = reject })
let sequence = 0
const pending = new Map()
const errors = []
let onLoad
browser.onmessage = ({ data }) => {
  const event = JSON.parse(data)
  if (event.method === 'Page.loadEventFired' && onLoad) { onLoad(); onLoad = undefined }
  if (event.method === 'Runtime.exceptionThrown') errors.push(event.params.exceptionDetails.exception?.description || event.params.exceptionDetails.text)
  if (event.method === 'Runtime.consoleAPICalled' && event.params.type === 'error') {
    errors.push(event.params.args.map((arg) => arg.value || arg.description).join(' '))
  }
  if (pending.has(event.id)) {
    const { resolve, reject, timer } = pending.get(event.id)
    pending.delete(event.id)
    clearTimeout(timer)
    if (event.error) reject(new Error(JSON.stringify(event.error)))
    else resolve(event.result)
  }
}
function command(method, params = {}) {
  const id = ++sequence
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`CDP timeout: ${method}`)), 15000)
    pending.set(id, { resolve, reject, timer })
    browser.send(JSON.stringify({ id, method, params }))
  })
}
async function waitForText(text) {
  const result = await command('Runtime.evaluate', {
    expression: `new Promise((resolve, reject) => {
      const check = () => document.body.innerText.includes(${JSON.stringify(text)});
      if (check()) return resolve(true);
      const observer = new MutationObserver(() => {
        if (check()) { observer.disconnect(); clearTimeout(timer); resolve(true); }
      });
      const timer = setTimeout(() => { observer.disconnect(); reject(new Error('Missing text')); }, 10000);
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    })`, awaitPromise: true, returnByValue: true,
  })
  assert.ok(!result.exceptionDetails, `Browser did not display: ${text}`)
}

const turtle = new WebSocket(`${api}/computer/ws?id=7001`)
const replies = []
let replyWaiter
turtle.onmessage = ({ data }) => {
  const packet = JSON.parse(data)
  if (replyWaiter) { const resolve = replyWaiter; replyWaiter = undefined; resolve(packet) }
  else replies.push(packet)
}
function nextReply() {
  if (replies.length) return Promise.resolve(replies.shift())
  return new Promise((resolve) => { replyWaiter = resolve })
}
await new Promise((resolve, reject) => { turtle.onopen = resolve; turtle.onerror = reject })
let position = { x: 0, y: 63, z: 0, direction: 'north' }
const send = (message, data) => turtle.send(JSON.stringify({ message, data }))
send('register', { ...position, label: 'Scout smoke', type: 'turtle' })
assert.equal((await nextReply()).message, 'registered')
const heartbeat = setInterval(() => send('heartbeat', position), 5000)

try {
  await command('Runtime.enable')
  await command('Page.enable')
  await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
  const loaded = new Promise((resolve) => { onLoad = resolve })
  await command('Page.navigate', { url: web })
  await loaded
  await waitForText('Scout smoke')
  await waitForText('Online')
  position = { x: -16, y: 64, z: 16, direction: 'west' }
  send('position', position)
  send('log', { level: 'error', message: 'Smoke-test diagnostic' })
  await waitForText('-16, 64, 16')
  await waitForText('west')
  await waitForText('Smoke-test diagnostic')
  const reloaded = new Promise((resolve) => { onLoad = resolve })
  await command('Page.reload')
  await reloaded
  await waitForText('-16, 64, 16')
  await waitForText('Smoke-test diagnostic')
  await command('Runtime.evaluate', { expression: '[...document.querySelectorAll("button")].find(button => button.textContent === "Focus").click()' })
  // Allow model loading and WebGL rendering to settle before the screenshot.
  await command('Runtime.evaluate', { expression: 'new Promise(resolve => { let frames = 0; function frame() { if (++frames >= 30) resolve(); else requestAnimationFrame(frame) } requestAnimationFrame(frame) })', awaitPromise: true })
  const screenshot = await command('Page.captureScreenshot', { format: 'png' })
  await writeFile('/tmp/opencode/cc-telemetry-smoke.png', Buffer.from(screenshot.data, 'base64'))
  clearInterval(heartbeat)
  turtle.close()
  await waitForText('Offline')
  assert.deepEqual(errors, [], 'Browser console errors')
  console.log('Browser smoke passed: snapshot, live position/facing, logs, reconnect snapshot and offline status; screenshot saved to /tmp/opencode/cc-telemetry-smoke.png')
} finally {
  clearInterval(heartbeat)
  turtle.close()
  await command('Page.close')
  browser.close()
}
