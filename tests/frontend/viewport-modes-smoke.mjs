// Isolated, mocked fixture only. Provide this attempt's own Vite and Chromium endpoints.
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
const pending = new Map(), errors = []
socket.on('message', raw => {
  const event = JSON.parse(raw)
  if (event.method === 'Runtime.exceptionThrown') errors.push(event.params.exceptionDetails.text)
  const item = pending.get(event.id)
  if (!item) return
  pending.delete(event.id)
  clearTimeout(item.timer)
  event.error ? item.reject(new Error(JSON.stringify(event.error))) : item.resolve(event.result)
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
const frame = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
const wait = condition => evaluate(`new Promise((resolve,reject) => {
  const end=performance.now()+15000;
  function check() { if (${condition}) return resolve(true);
    if(performance.now()>end) return reject(new Error(${JSON.stringify(condition)}+' '+document.body.innerText));
    requestAnimationFrame(check); } check();
})`)
async function reload() {
  await command('Page.navigate', { url: `${web}/tests/viewport-modes.html` })
  await wait(`document.querySelector('[data-device-id="7"]') && document.querySelector('[data-mining-job-id="42"]')`)
}
const mode = () => evaluate(`document.querySelector('.viewport-scene').dataset.interactionMode`)
async function openMenu() {
  await evaluate(`document.querySelector('.viewport-scene').focus()`)
  assert.equal(await evaluate(`(() => {
    const event=new KeyboardEvent('keydown',{code:'KeyR',key:'r',ctrlKey:true,bubbles:true,cancelable:true});
    document.activeElement.dispatchEvent(event);return event.defaultPrevented;
  })()`), true, 'Only the viewport Ctrl+R prevents reload')
  await wait(`document.querySelector('[data-viewport-mode-menu]')`)
}
async function choose(next) {
  await openMenu()
  await evaluate(`document.querySelector('[role="menuitemradio"][data-interaction-mode="${next}"]').click()`)
  await frame()
}
const eye = selector => `[...document.querySelectorAll('${selector} button')].find(b=>b.classList.contains('device-visibility-toggle'))`
const jobEye = `document.querySelector('[data-mining-job-id="42"] [aria-label$="in viewport"]')`
try {
  await command('Runtime.enable')
  await command('Page.bringToFront')
  await command('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false })
  await reload()
  await evaluate(`localStorage.clear()`)
  await reload()
  assert.equal(await mode(), 'object')
  // Exercise the actual browser chord as well as cancelable synthetic events.
  await evaluate(`document.querySelector('.viewport-scene').focus()`)
  await command('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyR', key: 'r', modifiers: 2, windowsVirtualKeyCode: 82 })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyR', key: 'r', modifiers: 2 })
  await wait(`document.querySelector('[data-viewport-mode-menu]')`)
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
  await frame()
  await choose('build')
  assert.equal(await mode(), 'build')
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.viewport-mode-toolbar')).color`), 'rgb(101, 203, 130)')
  await choose('mining')
  assert.equal(await mode(), 'mining', 'Entering mining works directly from Build')
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.viewport-mode-toolbar')).color`), 'rgb(239, 102, 102)')
  await choose('object')
  assert.equal(await mode(), 'object')
  await choose('pathfinding')
  assert.equal(await mode(), 'pathfinding')
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.viewport-mode-toolbar')).color`), 'rgb(242, 207, 84)')
  assert.match(await evaluate(`document.querySelector('.viewport-mode-toolbar').innerText`), /Select a turtle/)
  await evaluate(`document.querySelector('[data-device-id="7"]').click()`)
  await wait(`document.querySelector('[aria-label="Turtle route"]')`)
  assert.ok(await evaluate(`document.querySelector('[aria-label="Turtle route"]').textContent.includes('Enter confirm')`),
    'Existing route confirmation controls remain available')
  await choose('mining')
  assert.equal(await mode(), 'mining', 'Entering mining works directly from Pathfinding')
  // Existing Mine button still creates a draft; geometry previews cannot be abandoned.
  await evaluate(`document.querySelector('.viewport-mine-button').click()`)
  await frame()
  // The unlisted empty draft becomes an Explorer item when its first cube is added.
  await evaluate(`document.querySelector('[aria-label="Add cube"]').click()`)
  await wait(`document.querySelector('[data-mining-draft-id]')`)
  await evaluate(`document.querySelector('[aria-label="Edit cube 1"]').click()`)
  await wait(`[...document.querySelectorAll('button')].some(b=>b.textContent==='Discard preview')`)
  for (const next of ['object', 'build', 'pathfinding']) {
    await choose(next)
    assert.equal(await mode(), 'mining', 'Uncommitted geometry previews block mode departure')
  }
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Discard preview').click()`)
  await frame()
  await choose('object')
  assert.equal(await mode(), 'object')
  // Outside the viewport and in a viewport text field, Ctrl+R retains browser behavior.
  for (const target of [`document.querySelector('input[aria-label="Search devices"]')`, `document.body`]) {
    assert.equal(await evaluate(`(() => {
      const target=${target}; const e=new KeyboardEvent('keydown',{
        code:'KeyR',key:'r',ctrlKey:true,bubbles:true,cancelable:true});
      target.dispatchEvent(e);return e.defaultPrevented;
    })()`), false)
  }
  await openMenu()
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`)
  assert.equal(await evaluate(`document.activeElement.dataset.interactionMode`), 'mining')
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
  await frame()
  assert.equal(await evaluate(`!!document.querySelector('[data-viewport-mode-menu]')`), false)
  assert.equal(await evaluate(`document.activeElement.className`), 'viewport-scene')
  // Batch hide/show of a folder, then an individual explicit Show.
  await evaluate(`${eye('[data-explorer-folder-id="10"]')}.click()`)
  await frame()
  await reload()
  assert.match(await evaluate(`${eye('[data-explorer-folder-id="10"]')}.getAttribute('aria-label')`), /^Show/)
  await evaluate(`${eye('[data-device-id="7"]')}.click()`)
  await reload()
  assert.match(await evaluate(`${eye('[data-device-id="7"]')}.getAttribute('aria-label')`), /^Hide/)
  assert.match(await evaluate(`${eye('[data-device-id="8"]')}.getAttribute('aria-label')`), /^Show/)
  await evaluate(`${eye('[data-explorer-folder-id="10"]')}.click()`)
  await evaluate(`${jobEye}.click()`)
  await reload()
  assert.match(await evaluate(`${eye('[data-explorer-folder-id="10"]')}.getAttribute('aria-label')`), /^Hide/)
  assert.match(await evaluate(`${jobEye}.getAttribute('aria-label')`), /^Show/)
  await evaluate(`${jobEye}.click()`)
  await reload()
  assert.match(await evaluate(`${jobEye}.getAttribute('aria-label')`), /^Hide/)
  const draftEye = `document.querySelector('[data-mining-draft-id] [aria-label$="in viewport"]')`
  await evaluate(`${draftEye}.click()`)
  await reload()
  assert.match(await evaluate(`${draftEye}.getAttribute('aria-label')`), /^Show/)
  await evaluate(`${draftEye}.click()`)
  await reload()
  assert.match(await evaluate(`${draftEye}.getAttribute('aria-label')`), /^Hide/)
  await choose('mining')
  await evaluate(`document.querySelector('[aria-label="Cube Select"]').click();
    document.querySelector('[aria-label="Select shape 1"]').click()`)
  await frame()
  await evaluate(`(() => {
    const canvas=document.querySelector('.viewport-scene canvas'); canvas.focus();
    canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'h',code:'KeyH',bubbles:true,cancelable:true}));
  })()`)
  await frame()
  await reload()
  assert.match(await evaluate(`${draftEye}.getAttribute('aria-label')`), /^Show/,
    'Viewport Hide persists individual mining geometry')
  await evaluate(`${draftEye}.click()`)
  await reload()
  assert.match(await evaluate(`${draftEye}.getAttribute('aria-label')`), /^Hide/,
    'Explorer Show clears viewport geometry hiding durably')
  // Empty folder identity and world/account/dimension isolation.
  await evaluate(`${eye('[data-explorer-folder-id="11"]')}.click(); ${eye('[data-device-id="7"]')}.click()`)
  await reload()
  assert.match(await evaluate(`${eye('[data-explorer-folder-id="11"]')}.getAttribute('aria-label')`), /^Show/)
  for (const scope of [
    { account: 2, world: 1, dimension: 'minecraft:overworld' },
    { account: 1, world: 2, dimension: 'minecraft:overworld' },
    { account: 1, world: 1, dimension: 'minecraft:the_nether' }
  ]) {
    await evaluate(`modeFixture.setScope(${JSON.stringify(scope)})`)
    await frame()
    await wait(`${eye('[data-device-id="7"]')} && document.querySelector('[data-explorer-folder-id="10"]')`)
    assert.match(await evaluate(`${eye('[data-device-id="7"]')}.getAttribute('aria-label')`), /^Hide/)
  }
  await evaluate(`modeFixture.setScope({account:1,world:1,dimension:'minecraft:overworld'})`)
  await frame()
  await wait(`${eye('[data-device-id="7"]')} && document.querySelector('[data-explorer-folder-id="10"]')`)
  assert.match(await evaluate(`${eye('[data-device-id="7"]')}.getAttribute('aria-label')`), /^Show/)
  // Storage failure degrades to the current session, without breaking the toggle.
  await evaluate(`window.savedSetItem=Storage.prototype.setItem;
    Storage.prototype.setItem=function(){throw new Error('Blocked fixture storage')};
    ${eye('[data-device-id="7"]')}.click()`)
  await frame()
  assert.match(await evaluate(`${eye('[data-device-id="7"]')}.getAttribute('aria-label')`), /^Hide/)
  await evaluate(`Storage.prototype.setItem=window.savedSetItem`)
  assert.ok(await evaluate(`modeFixture.requests.every(request=>request.method==='GET')`),
    'Mode changes never submit mining/build/route jobs')
  assert.deepEqual(errors, [])
  console.log('PASS: radial modes, direct transitions, route controls, shortcut isolation, focus, folder/device/job visibility reopen and scope isolation')
} finally {
  socket.close()
  await fetch(`${debug}/json/close/${tab.id}`)
}
