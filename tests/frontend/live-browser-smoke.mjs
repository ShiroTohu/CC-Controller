// Optional integration smoke test. Start an isolated API and Vite dev server,
// plus headless Chromium with --remote-debugging-port=19222. Requires Node 22+.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { WebSocket } = require('ws')

const api = process.env.SMOKE_API || 'ws://127.0.0.1:18000'
const web = process.env.SMOKE_WEB || 'http://127.0.0.1:15173'
const debuggerUrl = process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:19222'
const username = process.env.SMOKE_USERNAME
const password = process.env.SMOKE_PASSWORD
assert.ok(username && password, 'Set SMOKE_USERNAME and SMOKE_PASSWORD for a disposable test account')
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
    else if (event.result?.exceptionDetails) reject(new Error(event.result.exceptionDetails.exception?.description || event.result.exceptionDetails.text))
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

async function waitForValue(selector, value) {
  const result = await command('Runtime.evaluate', {
    expression: `new Promise((resolve, reject) => {
      const deadline = performance.now() + 10000;
      function check() {
        if (document.querySelector(${JSON.stringify(selector)})?.value === ${JSON.stringify(value)}) return resolve(true);
        if (performance.now() > deadline) return reject(new Error('Missing input value'));
        requestAnimationFrame(check);
      }
      check();
    })`, awaitPromise: true, returnByValue: true
  })
  assert.ok(!result.exceptionDetails, 'Expected controller value not displayed')
}

await command('Runtime.enable')
await command('Page.enable')
await command('Network.clearBrowserCookies')
await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
const loaded = new Promise((resolve) => { onLoad = resolve })
await command('Page.navigate', { url: web })
await loaded
await waitForText('Log in to view devices.')
await command('Runtime.evaluate', { expression: 'document.querySelector(".sidebar-account-bar button").click()' })
await waitForText('CC-Controller')
const signInUI = await command('Runtime.evaluate', { expression: `({
  forms: document.querySelectorAll('form').length,
  usernameInGUI: !!document.querySelector('input[name="username"]')?.closest('.lil-gui'),
  passwordInGUI: !!document.querySelector('input[name="password"]')?.closest('.lil-gui'),
  passwordMasked: document.querySelector('input[name="password"]')?.type === 'password'
})`, returnByValue: true })
assert.deepEqual(signInUI.result.value, {forms: 0, usernameInGUI: true, passwordInGUI: true, passwordMasked: true})
const signInScreenshot = await command('Page.captureScreenshot', { format: 'png' })
await writeFile('/tmp/opencode/cc-gui-sign-in.png', Buffer.from(signInScreenshot.data, 'base64'))
await command('Runtime.evaluate', { expression: `(() => {
  const set = (name, value) => {
    const input = document.querySelector('input[name="' + name + '"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', {bubbles:true}));
  };
  set('username', ${JSON.stringify(username)}); set('password', 'deliberately-wrong-smoke-password');
})()` })
await command('Runtime.evaluate', { expression: '[...document.querySelectorAll("button")].find(button => button.textContent === "Log in").click()' })
await waitForValue('input[aria-label="Status"]', 'Invalid username or password')
await waitForValue('input[name="password"]', '')
await command('Runtime.evaluate', { expression: `(() => {
  const input = document.querySelector('input[name="password"]');
  input.value = ${JSON.stringify(password)};
  input.dispatchEvent(new Event('input', {bubbles:true}));
  input.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', code:'Enter', bubbles:true}));
})()` })
await waitForText('Account')
await command('Runtime.evaluate', { expression: 'document.querySelector(".sidebar-account-bar button").click()' })
await waitForText('Generate turtle key (30 min)')
// The async policy folder is added only by the active StrictMode effect.
await waitForText('Server policy')
const xyzLabels = await command('Runtime.evaluate', { expression: `[...document.querySelectorAll('.compass-labels text')].map(el => el.textContent).sort()`, returnByValue: true })
assert.deepEqual(xyzLabels.result.value, ['X', 'Y', 'Z'])
await command('Runtime.evaluate', { expression: `(() => {
  const label = [...document.querySelectorAll('.lil-gui .lil-name')].find(el => el.textContent === 'XYZ gizmo labels');
  label.parentElement.querySelector('input').click();
})()` })
await waitForText('Server policy')
const cardinalLabels = await command('Runtime.evaluate', { expression: `[...document.querySelectorAll('.compass-labels text')].map(el => el.textContent).sort()`, returnByValue: true })
assert.deepEqual(cardinalLabels.result.value, ['Down', 'E', 'N', 'S', 'Up', 'W'])
const accountUI = await command('Runtime.evaluate', { expression: `({
  customForms: document.querySelectorAll('form').length,
  customToolbar: document.querySelectorAll('.account-bar').length,
  passwordMasked: document.querySelector('input[aria-label="Initial password"]')?.type === 'password'
})`, returnByValue: true })
assert.deepEqual(accountUI.result.value, {customForms: 0, customToolbar: 0, passwordMasked: true})
const createdUsername = `gui-smoke-${Date.now()}`
await command('Runtime.evaluate', { expression: `(() => {
  [...document.querySelectorAll('button')].find(button => button.textContent === 'Create user account').click();
  for (const [label, value] of [['New account username', ${JSON.stringify(createdUsername)}], ['Initial password', 'temporary-smoke-account-password']]) {
    const input = document.querySelector('input[aria-label="' + label + '"]');
    input.value = value; input.dispatchEvent(new Event('input', {bubbles:true}));
  }
  [...document.querySelectorAll('button')].find(button => button.textContent === 'Create user').click();
})()` })
await waitForValue('input[aria-label="Status"]', 'Saved.')
await waitForValue('input[aria-label="Initial password"]', '')
const settingsScreenshot = await command('Page.captureScreenshot', { format: 'png' })
await writeFile('/tmp/opencode/cc-gui-settings.png', Buffer.from(settingsScreenshot.data, 'base64'))
await command('Runtime.evaluate', { expression: '[...document.querySelectorAll("button")].find(button => button.textContent.includes("Generate turtle key")).click()' })
await waitForText('Single-use key')
const issued = await command('Runtime.evaluate', { expression: `document.querySelector('input[aria-label="Generated single-use key"]').value`, returnByValue: true })
assert.equal(issued.result.type, 'string', 'Enrollment key input unavailable')
let position = { x: Math.floor(Date.now() / 1000) % 10000, y: 63, z: 0, direction: 'north' }
const enrolled = await fetch(`${api.replace(/^ws/, 'http')}/api/v1/auth/device/enroll`, {
  method: 'POST', headers: {'Content-Type': 'application/json'},
  body: JSON.stringify({...position, key: issued.result.value, minecraft_id: 7001})
})
assert.equal(enrolled.status, 200, 'Device enrollment failed: ' + (enrolled.ok ? '' : await enrolled.text()))
const device = await enrolled.json()
await command('Runtime.evaluate', { expression: '[...document.querySelectorAll("button")].find(button => button.textContent === "Close settings").click()' })
const label = `Scout smoke ${device.device_id}`
const turtle = new WebSocket(`${api}/computer/ws`, { headers: {Authorization: `Bearer ${device.credential}`} })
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
const send = (message, data) => turtle.send(JSON.stringify({ message, data }))
send('register', { ...position, label, type: 'turtle' })
assert.equal((await nextReply()).message, 'registered')
const heartbeat = setInterval(() => send('heartbeat', position), 5000)

try {
  await waitForText(label)
  await waitForText('Online')
  await command('Runtime.evaluate', { expression: `document.querySelector('[data-device-id="${device.device_id}"]').click()` })
  position = { x: position.x - 16, y: 64, z: 16, direction: 'west' }
  send('position', position)
  send('log', { level: 'error', message: 'Smoke-test diagnostic' })
  await waitForText(`${position.x}, 64, 16`)
  await waitForText('west')
  await waitForText('Smoke-test diagnostic')
  const plannerRun = `browser-${Date.now()}`
  const plannerCall = async data => {
    const response = await fetch(`${api.replace(/^ws/, 'http')}/api/v1/device/exploration`, {
      method:'POST', headers:{'Content-Type':'application/json', Authorization:`Bearer ${device.credential}`},
      body:JSON.stringify({run:plannerRun,pose:position,fuel:1000,...data})
    })
    assert.equal(response.status,200,await response.clone().text())
    return response.json()
  }
  assert.equal((await plannerCall({op:'start',sequence:0})).needs_import,true)
  await waitForText('Planner: importing')
  assert.equal((await plannerCall({op:'import',sequence:1,final:true})).command.kind,'survey')
  await waitForText('Planner: running')
  assert.equal((await plannerCall({op:'pause',sequence:2})).status,'paused')
  await waitForText('Planner: paused')
  await command('Runtime.evaluate', { expression: `[...document.querySelectorAll('article')].find(article => article.textContent.includes(${JSON.stringify(label)})).querySelector('button[aria-label^="Focus"]').click()` })
  await command('Runtime.evaluate', { expression: 'new Promise(resolve => { const start = performance.now(); function frame() { if (performance.now() - start > 1000) resolve(); else requestAnimationFrame(frame) } requestAnimationFrame(frame) })', awaitPromise: true })
  const turtleClip = await command('Runtime.evaluate', { expression:`(() => {
    const bounds = document.querySelector('.world-viewport').getBoundingClientRect();
    return { x:bounds.left + bounds.width / 2 - 32, y:bounds.top + bounds.height / 2 - 32, width:64, height:64, scale:1 };
  })()`, returnByValue:true })
  const captureTurtle = () => command('Page.captureScreenshot', { format:'png', clip:turtleClip.result.value })
  const waitTurn = milliseconds => command('Runtime.evaluate', { expression:`new Promise(resolve => {
    const start = performance.now(); function frame() {
      if (performance.now() - start >= ${milliseconds}) resolve(); else requestAnimationFrame(frame);
    } requestAnimationFrame(frame);
  })`, awaitPromise:true })
  const beforeTurn = await captureTurtle()
  position = { ...position, direction:'north', turn_duration_ms:1600 }
  send('position', position)
  await command('Runtime.evaluate', { expression:`new Promise((resolve, reject) => {
    const deadline = performance.now() + 5000;
    function check() {
      const article = [...document.querySelectorAll('article')].find(row => row.textContent.includes(${JSON.stringify(label)}));
      if (article?.textContent.includes('north')) return resolve();
      if (performance.now() > deadline) return reject(new Error('Turn telemetry not received'));
      requestAnimationFrame(check);
    } check();
  })`, awaitPromise:true })
  await waitTurn(600)
  const duringTurn = await captureTurtle()
  await waitTurn(1200)
  const afterTurn = await captureTurtle()
  assert.notEqual(duringTurn.data, beforeTurn.data, 'Model must rotate through an intermediate view')
  assert.notEqual(duringTurn.data, afterTurn.data, 'A slow-server turn must not finish instantly')
  send('heartbeat', position)
  await waitTurn(400)
  const afterHeartbeat = await captureTurtle()
  assert.equal(afterHeartbeat.data, afterTurn.data, 'Heartbeat must not restart or reset the completed rotation')
  const blockCount = await command('Runtime.evaluate', { expression: `Number(document.querySelector('.world-footer').textContent.match(/Blocks: (\\d+)/)[1])`, returnByValue: true })
  const observedCell = { x: position.x + 2, y: position.y, z: position.z }
  send('block', { ...observedCell, name: 'minecraft:stone' })
  await waitForText(`Blocks: ${blockCount.result.value + 1}`)
  // Focus preserves the initial diagonal viewing direction with an 8-block radius.
  // Project the test cell's +X offset without exposing renderer internals to tests.
  const hoverPoint = await command('Runtime.evaluate', { expression: `(() => {
    const bounds = document.querySelector('.world-viewport').getBoundingClientRect();
    const depth = 8 - 2 / Math.sqrt(3), tangent = Math.tan(75 * Math.PI / 360);
    return { x: bounds.left + bounds.width / 2 + (2 / Math.sqrt(2)) * bounds.height / (2 * depth * tangent),
      y: bounds.top + bounds.height / 2 + (2 / Math.sqrt(6)) * bounds.height / (2 * depth * tangent) };
  })()`, returnByValue: true })
  await command('Input.dispatchMouseEvent', { type:'mouseMoved', ...hoverPoint.result.value })
  await waitForText('minecraft:stone')
  const hovered = await command('Runtime.evaluate', { expression: `(() => {
    const label = document.querySelector('.block-tooltip');
    const box = label.getBoundingClientRect();
    const view = document.querySelector('.world-viewport').getBoundingClientRect();
    return { visible: !label.hidden, name: label.textContent,
      block: label.dataset.block, passthrough: getComputedStyle(label).pointerEvents === 'none',
      inside: box.left >= view.left && box.right <= view.right && box.top >= view.top && box.bottom <= view.bottom };
  })()`, returnByValue: true })
  assert.deepEqual(hovered.result.value, {visible:true, name:'minecraft:stone', block:`${observedCell.x},${observedCell.y},${observedCell.z}`, passthrough:true, inside:true})
  const hoverScreenshot = await command('Page.captureScreenshot', { format:'png' })
  await writeFile('/tmp/opencode/cc-block-hover.png', Buffer.from(hoverScreenshot.data, 'base64'))
  await command('Input.dispatchMouseEvent', { type:'mousePressed', ...hoverPoint.result.value, button:'left', clickCount:1 })
  const dragHidden = await command('Runtime.evaluate', { expression:`document.querySelector('.block-tooltip').hidden`, returnByValue:true })
  assert.equal(dragHidden.result.value, true, 'Hover inspection must hide while dragging')
  await command('Input.dispatchMouseEvent', { type:'mouseReleased', ...hoverPoint.result.value, button:'left', clickCount:1 })
  await waitForText('minecraft:stone')
  const adjacentCell = { ...observedCell, x:observedCell.x + 1 }
  send('block', { ...adjacentCell, name:'minecraft:dirt' })
  await waitForText(`Blocks: ${blockCount.result.value + 2}`)
  const adjacentPoint = await command('Runtime.evaluate', { expression: `(() => {
    const bounds = document.querySelector('.world-viewport').getBoundingClientRect();
    const depth = 21 / Math.sqrt(3), tangent = Math.tan(75 * Math.PI / 360);
    return { x: bounds.left + bounds.width / 2 + (3 / Math.sqrt(2)) * bounds.height / (2 * depth * tangent),
      y: bounds.top + bounds.height / 2 + (3 / Math.sqrt(6)) * bounds.height / (2 * depth * tangent) };
  })()`, returnByValue:true })
  await command('Input.dispatchMouseEvent', { type:'mouseMoved', ...adjacentPoint.result.value })
  await waitForText('minecraft:dirt')
  const adjacentHover = await command('Runtime.evaluate', { expression:`document.querySelector('.block-tooltip').dataset.block`, returnByValue:true })
  assert.equal(adjacentHover.result.value, `${adjacentCell.x},${adjacentCell.y},${adjacentCell.z}`)
  await command('Input.dispatchMouseEvent', { type:'mouseMoved', x:20, y:650 })
  const leftViewport = await command('Runtime.evaluate', { expression:`document.querySelector('.block-tooltip').hidden`, returnByValue:true })
  assert.equal(leftViewport.result.value, true, 'Tooltip must hide outside the viewport')
  await command('Input.dispatchMouseEvent', { type:'mouseMoved', ...hoverPoint.result.value })
  await waitForText('minecraft:stone')
  send('block', { ...adjacentCell, name:'minecraft:air' })
  await waitForText(`Blocks: ${blockCount.result.value + 1}`)
  send('block', { ...observedCell, name: 'minecraft:air' })
  await waitForText(`Blocks: ${blockCount.result.value}`)
  await command('Runtime.evaluate', { expression: `new Promise((resolve, reject) => {
    const deadline = performance.now() + 3000;
    function check() {
      if (document.querySelector('.block-tooltip').hidden) return resolve();
      if (performance.now() > deadline) return reject(new Error('Removed block still hovered'));
      requestAnimationFrame(check);
    } check();
  })`, awaitPromise:true })
  const reloaded = new Promise((resolve) => { onLoad = resolve })
  await command('Page.reload')
  await reloaded
  await waitForText(label)
  await command('Runtime.evaluate', { expression: `document.querySelector('[data-device-id="${device.device_id}"]').click()` })
  await waitForText(`${position.x}, 64, 16`)
  await waitForText('Smoke-test diagnostic')
  await waitForText(`Blocks: ${blockCount.result.value}`)
  await command('Runtime.evaluate', { expression: `[...document.querySelectorAll("article")].find(article => article.textContent.includes(${JSON.stringify(label)})).querySelector('button[aria-label^="Focus"]').click()` })
  await waitForText('Planner: paused')
  // Allow model loading and WebGL rendering to settle before the screenshot.
  await command('Runtime.evaluate', { expression: 'new Promise(resolve => { let frames = 0; const start = performance.now(); function frame() { if (++frames >= 30 && performance.now() - start > 1000) resolve(); else requestAnimationFrame(frame) } requestAnimationFrame(frame) })', awaitPromise: true })
  const footerStats = await command('Runtime.evaluate', { expression: `(() => {
    const footer = document.querySelector('.world-footer');
    const bounds = footer.getBoundingClientRect();
    return { atBottom: Math.abs(bounds.bottom - innerHeight) < 1,
      fullWidth: Math.abs(bounds.width - innerWidth) < 1,
      onlyThreeStats: footer.children.length === 3,
      noFloatingSummary: !document.querySelector('.world-summary'),
      turtles: Number(footer.textContent.match(/Turtles: ([\\d,]+)/)[1].replaceAll(',', '')),
      vertices: Number(footer.textContent.match(/Vertices: ([\\d,]+)/)[1].replaceAll(',', '')) };
  })()`, returnByValue: true })
  assert.equal(footerStats.result.value.atBottom, true)
  assert.equal(footerStats.result.value.fullWidth, true)
  assert.equal(footerStats.result.value.onlyThreeStats, true)
  assert.equal(footerStats.result.value.noFloatingSummary, true)
  assert.ok(footerStats.result.value.turtles >= 1 && footerStats.result.value.vertices >= 24)
  const panelLayout = await command('Runtime.evaluate', { expression: `(() => {
    const panel = document.querySelector('.turtle-log-panel');
    const bounds = panel.getBoundingClientRect();
    const map = document.querySelector('.world-viewport').getBoundingClientRect();
    const side = document.querySelector('.turtle-diagnostics');
    const footer = document.querySelector('.world-footer').getBoundingClientRect();
    return {
      bottom: Math.abs(bounds.bottom - footer.top) < 1,
      viewportWidth: Math.abs(bounds.width - map.width) < 1,
      fullHeightSide: Math.abs(side.getBoundingClientRect().bottom - footer.top) < 1,
      belowMap: bounds.top >= map.bottom - 1,
      noSideLogs: !side.querySelector('[role="log"]'),
      noHistoryBanner: !panel.querySelector('small'),
      selected: panel.querySelector('header').textContent.includes('Logs · #${device.device_id}'),
      containsDiagnostic: panel.textContent.includes('Smoke-test diagnostic')
    };
  })()`, returnByValue: true })
  assert.deepEqual(panelLayout.result.value, {bottom:true, viewportWidth:true, fullHeightSide:true, belowMap:true, noSideLogs:true, noHistoryBanner:true, selected:true, containsDiagnostic:true})
  await command('Runtime.evaluate', { expression: `document.querySelector('.turtle-log-panel button').click()` })
  await waitForText('All device logs')
  await command('Runtime.evaluate', { expression: `document.querySelector('[data-device-id="${device.device_id}"]').click()` })
  for (let index = 0; index < 20; index++) send('log', { level: 'info', message: `Bottom panel entry ${index} ` + 'details '.repeat(24) })
  await waitForText('Bottom panel entry 19')
  const filtered = await command('Runtime.evaluate', { expression: `[...document.querySelectorAll('.turtle-logs > div')].every(row => row.textContent.includes('#${device.device_id} ['))`, returnByValue: true })
  assert.equal(filtered.result.value, true, 'Selection must filter the bottom panel to that turtle')
  await command('Runtime.evaluate', { expression: `(() => {
    const viewport = document.querySelector('.turtle-log-viewport');
    viewport.scrollTop = 0;
    viewport.dispatchEvent(new Event('scroll', {bubbles:true}));
  })()` })
  await waitForText('Latest ↓')
  send('log', { level: 'warning', message: 'Bottom panel while reading' })
  await waitForText('Bottom panel while reading')
  const pausedScroll = await command('Runtime.evaluate', { expression: `document.querySelector('.turtle-log-viewport').scrollTop`, returnByValue: true })
  assert.equal(pausedScroll.result.value, 0, 'New logs must not move a reader who scrolled up')
  await command('Runtime.evaluate', { expression: `[...document.querySelectorAll('.turtle-log-panel button')].find(button => button.textContent === 'Latest ↓').click()` })
  await waitForText('Following')
  const atBottom = await command('Runtime.evaluate', { expression: `(() => {
    const viewport = document.querySelector('.turtle-log-viewport');
    return viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 24;
  })()`, returnByValue: true })
  assert.equal(atBottom.result.value, true)
  const bottomPanelScreenshot = await command('Page.captureScreenshot', { format: 'png' })
  await writeFile('/tmp/opencode/cc-bottom-log-panel.png', Buffer.from(bottomPanelScreenshot.data, 'base64'))
  await command('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:1, mobile:false })
  await command('Runtime.evaluate', { expression: 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))', awaitPromise: true })
  const mobilePanel = await command('Runtime.evaluate', { expression: `(() => {
    const panel = document.querySelector('.turtle-log-panel').getBoundingClientRect();
    const map = document.querySelector('.world-viewport').getBoundingClientRect();
    const side = document.querySelector('.turtle-diagnostics').getBoundingClientRect();
    const footer = document.querySelector('.world-footer').getBoundingClientRect();
    return { noOverflow: document.documentElement.scrollWidth <= innerWidth,
      bottom: Math.abs(panel.bottom - footer.top) < 1 && Math.abs(footer.bottom - innerHeight) < 1,
      stacked: panel.top >= side.bottom - 1 && side.top >= map.bottom - 1,
      following: document.querySelector('.turtle-log-panel').textContent.includes('Following'),
      usable: map.height > 150 && document.querySelector('.turtle-log-viewport').clientHeight > 50 };
  })()`, returnByValue: true })
  assert.deepEqual(mobilePanel.result.value, {noOverflow:true, bottom:true, stacked:true, following:true, usable:true})
  const mobileScreenshot = await command('Page.captureScreenshot', { format: 'png' })
  await writeFile('/tmp/opencode/cc-bottom-log-panel-mobile.png', Buffer.from(mobileScreenshot.data, 'base64'))
  await command('Emulation.clearDeviceMetricsOverride')
  await command('Runtime.evaluate', { expression: 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))', awaitPromise: true })
  const compass = await command('Runtime.evaluate', { expression: `(() => {
    const viewport = document.querySelector('.world-viewport').getBoundingClientRect();
    const compass = document.querySelector('.viewport-compass');
    const bounds = compass.getBoundingClientRect();
    return {
      labels: [...compass.querySelectorAll('[data-direction]')].map(el => el.dataset.direction).sort(),
      topRight: Math.abs(viewport.right - bounds.right - 10) < 1 && Math.abs(bounds.top - viewport.top - document.querySelector('.viewport-toolbar').getBoundingClientRect().height - 10) < 1,
      pointerEvents: getComputedStyle(compass).pointerEvents,
      north: compass.querySelector('[data-direction="N"]').getAttribute('transform'),
      x: viewport.left + viewport.width / 2, y: viewport.top + viewport.height / 2
    };
  })()`, returnByValue: true })
  assert.deepEqual(compass.result.value.labels, ['Down', 'E', 'N', 'S', 'Up', 'W'])
  assert.equal(compass.result.value.topRight, true, 'Compass must stay inside viewport, not over side panel')
  assert.equal(compass.result.value.pointerEvents, 'none', 'Compass must not block map controls')
  const { x, y, north } = compass.result.value
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 160, y: y + 60, button: 'left', buttons: 1 })
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 160, y: y + 60, button: 'left', clickCount: 1 })
  await command('Runtime.evaluate', { expression: 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))', awaitPromise: true })
  const rotated = await command('Runtime.evaluate', { expression: `document.querySelector('[data-direction="N"]').getAttribute('transform')`, returnByValue: true })
  assert.notEqual(rotated.result.value, north, 'Compass must follow camera orbit')
  // Let OrbitControls damping from the drag settle before testing hover alone.
  await command('Runtime.evaluate', { expression: 'new Promise(resolve => { let n = 0; function frame() { if (++n >= 200) resolve(); else requestAnimationFrame(frame) } requestAnimationFrame(frame) })', awaitPromise: true })
  const orbPosition = await command('Runtime.evaluate', { expression: `(() => {
    const box = document.querySelector('[data-direction="E"]').getBoundingClientRect();
    return {x: box.x + box.width / 2, y: box.y + box.height / 2};
  })()`, returnByValue: true })
  const beforeHover = await command('Runtime.evaluate', { expression: `document.querySelector('[data-direction="E"]').getAttribute('transform')`, returnByValue: true })
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...orbPosition.result.value })
  const waitFrames = () => command('Runtime.evaluate', { expression: 'new Promise(resolve => { const start = performance.now(); function frame() { if (performance.now() - start >= 600) resolve(); else requestAnimationFrame(frame) } requestAnimationFrame(frame) })', awaitPromise: true })
  await waitFrames()
  const afterHover = await command('Runtime.evaluate', { expression: `document.querySelector('[data-direction="E"]').getAttribute('transform')`, returnByValue: true })
  const numbers = value => value.match(/[-+]?\d*\.?\d+(?:e[-+]?\d+)?/g).map(Number)
  const beforeHoverPoint = numbers(beforeHover.result.value)
  assert.ok(numbers(afterHover.result.value).every((value, i) => Math.abs(value - beforeHoverPoint[i]) < 0.01), 'Hover must not move the camera')
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...orbPosition.result.value, button: 'left', clickCount: 1 })
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...orbPosition.result.value, button: 'left', clickCount: 1 })
  await waitFrames()
  async function assertCenteredOrb(label) {
    const point = await command('Runtime.evaluate', { expression: `(() => {
      const orb = document.querySelector('[data-direction="${label}"]');
      const matrix = orb.transform.baseVal.consolidate().matrix;
      return {x: matrix.e, y: matrix.f, opacity: orb.getAttribute('opacity')};
    })()`, returnByValue: true })
    assert.ok(Math.abs(point.result.value.x) < 0.01 && Math.abs(point.result.value.y) < 0.01, label + ' must animate to the camera-facing axis')
    assert.equal(point.result.value.opacity, '1')
  }
  await assertCenteredOrb('E')
  // Moving orbs beneath the pointer must not change the selected view.
  await waitFrames()
  await assertCenteredOrb('E')
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  for (const label of ['Down', 'Up', 'N', 'S', 'W', 'E']) {
    await command('Runtime.evaluate', { expression: `(() => {
      const orb = document.querySelector('[data-direction="${label}"]');
      orb.focus();
      orb.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    })()` })
    await waitFrames()
    await assertCenteredOrb(label)
    if (label === 'Up') {
      await command('Runtime.evaluate', { expression: `document.querySelector('[data-direction="Up"]').dispatchEvent(new KeyboardEvent('keydown', {key: ' ', bubbles: true}))` })
      await waitFrames()
      await assertCenteredOrb('Down')
    }
  }
  const screenshot = await command('Page.captureScreenshot', { format: 'png' })
  await writeFile('/tmp/opencode/cc-telemetry-smoke.png', Buffer.from(screenshot.data, 'base64'))
  clearInterval(heartbeat)
  turtle.close()
  await waitForText('Offline')
  await command('Runtime.evaluate', { expression: 'document.querySelector(".sidebar-account-bar button").click()' })
  await waitForText('Close settings')
  await command('Runtime.evaluate', { expression: '[...document.querySelectorAll("button")].find(button => button.textContent === "Log out").click()' })
  await waitForText('Log in to view devices.')
  await command('Runtime.evaluate', { expression: 'document.querySelector(".sidebar-account-bar button").click()' })
  await waitForText('CC-Controller')
  const cleared = await command('Runtime.evaluate', { expression: `!document.body.innerText.includes(${JSON.stringify(label)}) && !document.querySelector('.turtle-log-panel')`, returnByValue: true })
  assert.equal(cleared.result.value, true, 'Logout must discard private world data')
  await command('Runtime.evaluate', { expression: '[...document.querySelectorAll("button")].find(button => button.textContent === "Account tools").click()' })
  await waitForText('Reset password')
  const toolsUI = await command('Runtime.evaluate', { expression: `({
    customForms: document.querySelectorAll('.account-tools form').length,
    keyMasked: document.querySelector('.account-tools input[aria-label="Password-reset key"]')?.type === 'password',
    passwordMasked: document.querySelector('.account-tools input[aria-label="New password"]')?.type === 'password'
  })`, returnByValue: true })
  assert.deepEqual(toolsUI.result.value, {customForms: 0, keyMasked: true, passwordMasked: true})
  await command('Runtime.evaluate', { expression: `(() => {
    const key = document.querySelector('.account-tools input[aria-label="Password-reset key"]');
    key.value = 'not-submitted'; key.dispatchEvent(new Event('input', {bubbles:true}));
    [...document.querySelectorAll('button')].find(button => button.textContent === 'Close account tools').click();
  })()` })
  await command('Runtime.evaluate', { expression: '[...document.querySelectorAll("button")].find(button => button.textContent === "Account tools").click()' })
  await waitForValue('.account-tools input[aria-label="Password-reset key"]', '')
  assert.deepEqual(errors, [], 'Browser console errors')
  console.log('Browser smoke passed: auth/admin, paced turtle turn frames/heartbeat stability, block hover, logs, footer, responsive layout, camera gizmo and logout/data clearing')
} finally {
  clearInterval(heartbeat)
  turtle.close()
  await command('Page.close')
  browser.close()
}
