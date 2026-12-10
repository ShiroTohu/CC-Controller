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
let onDrag
const pending = new Map(), errors = []
socket.on('message', raw => {
  const event = JSON.parse(raw)
  if (event.method === 'Input.dragIntercepted') onDrag?.(event.params.data)
  if (event.method === 'Runtime.exceptionThrown')
    errors.push(event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text)
  const item = pending.get(event.id)
  if (!item) return
  pending.delete(event.id)
  clearTimeout(item.timer)
  event.error ? item.reject(new Error(JSON.stringify(event.error))) : item.resolve(event.result)
})
function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const current = ++id
    const operation = method === 'Runtime.evaluate' ? params.expression.slice(0, 300) : method
    const timer = setTimeout(() => reject(new Error(`${operation} timed out`)), 20000)
    pending.set(current, { resolve, reject, timer })
    socket.send(JSON.stringify({ id: current, method, params }))
  })
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails) +
    (errors.length ? `\nBrowser errors:\n${errors.join('\n')}` : ''))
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
const currentJob = `document.querySelector('.turtle-current-job')`
const openCurrentJob = `${currentJob}?.querySelector('.turtle-job-open')`
const radialMenu = `document.querySelector('[data-viewport-mode-menu]')`
const dropdown = `document.querySelector('[aria-label="Viewport mode choices"]')`
const addJobs = `document.querySelector('[role="menu"][aria-label="Viewport add menu"]')`
async function openAddJobs() {
  await evaluate(`(() => {
    const canvas = modeFixture.canvasState().gl.domElement;
    canvas.focus();
    canvas.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'A', code: 'KeyA', shiftKey: true, bubbles: true, cancelable: true
    }));
  })()`)
  await wait(addJobs)
}
async function clickAt(point, button = 'left') {
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button, clickCount: 1 })
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button, clickCount: 1 })
}
async function clickAtCenter(selector, button = 'left') {
  const point = await evaluate(`(() => {
    const {left, top, width, height} = ${selector}.getBoundingClientRect();
    return {x:left+width/2,y:top+height/2};
  })()`)
  await clickAt(point, button)
}
async function openExplorerRowMenu(selector) {
  await wait(selector)
  const label = `(${selector}.querySelector('.device-tree-name') ?? ${selector})`
  await evaluate(`${label}.scrollIntoView({ block: 'center' })`)
  await wait(`(() => {
    const row = ${selector};
    const {x, y, width, height} = ${label}.getBoundingClientRect();
    return !row.hasAttribute('data-disabled') &&
      row.contains(document.elementFromPoint(x + width/2, y + height/2));
  })()`)
  // Virtualized job rows can move between separate pointer commands as the explorer reflows.
  await evaluate(`(() => {
    const row = ${label};
    const {x, y, width, height} = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2,
      clientX: x + width/2, clientY: y + height/2
    }));
  })()`)
}
async function moveJobToFolder(selector, destination) {
  await openExplorerRowMenu(selector)
  const trigger = `[...document.querySelectorAll('[role="menuitem"][aria-haspopup="menu"]')]
    .find(item => item.textContent.trim() === 'Move to folder')`
  const item = `[...document.querySelectorAll('[role="menuitem"]')]
    .find(item => item.textContent.trim() === ${JSON.stringify(destination)})`
  await wait(trigger)
  await evaluate(`${trigger}.focus()`)
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
  await wait(`${item} && !${item}.hasAttribute('data-disabled')`)
  await evaluate(`${item}.focus()`)
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await wait(`!document.querySelector('[role="menu"]')`)
}
async function dragJobToFolder(selector, folder) {
  await evaluate(`${selector}.scrollIntoView({ block: 'nearest' })`)
  const center = (row) => evaluate(`(() => {
    const bounds = ${row}.getBoundingClientRect()
    return { x: bounds.left + 65, y: bounds.top + bounds.height / 2 }
  })()`)
  const start = await center(selector)
  await wait(`${selector}.contains(document.elementFromPoint(${start.x},${start.y}))`)
  await command('Input.setInterceptDrags', { enabled: true })
  try {
    const intercepted = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Explorer job drag did not start')), 10000)
      onDrag = data => { clearTimeout(timeout); resolve(data) }
    })
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...start })
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 })
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x + 8, y: start.y, button: 'left', buttons: 1 })
    const data = await intercepted
    const end = await center(folder)
    await command('Input.dispatchDragEvent', { type: 'dragEnter', ...end, data })
    await command('Input.dispatchDragEvent', { type: 'dragOver', ...end, data })
    await wait(`${folder}.classList.contains('device-drop-target')`)
    // The virtualized list can scroll while the drag is active.
    const drop = await center(folder)
    await wait(`${folder}.contains(document.elementFromPoint(${drop.x},${drop.y}))`)
    await command('Input.dispatchDragEvent', { type: 'dragOver', ...drop, data })
    await command('Input.dispatchDragEvent', { type: 'drop', ...drop, data })
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...drop, button: 'left', clickCount: 1 })
  } finally {
    onDrag = undefined
    await command('Input.setInterceptDrags', { enabled: false })
  }
}
async function expectFrameJob(selector, center, distanceCheck) {
  const pose = await evaluate(`(() => {
    const { controls, camera } = modeFixture.canvasState()
    return { target: controls.target.toArray(), position: camera.position.toArray(), zoom: camera.zoom }
  })()`)
  const label = `${selector}.querySelector('.device-tree-name')`
  await evaluate(`${label}.scrollIntoView({ block: 'nearest' })`)
  const point = await evaluate(`(() => {
    const { x, y, width, height } = ${label}.getBoundingClientRect()
    return { x: x + width/2, y: y + height/2 }
  })()`)
  await wait(`${selector}.contains(document.elementFromPoint(${point.x},${point.y}))`)
  for (const clickCount of [1, 2]) {
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount })
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount })
  }
  await wait(`(() => {
    const { controls, camera } = modeFixture.canvasState()
    const distance = camera.position.distanceTo(controls.target)
    return controls.target.toArray().every((value, axis) => Math.abs(value - ${JSON.stringify(center)}[axis]) < 1e-8)
      && (${distanceCheck})
  })()`)
  await frame()
  await evaluate(`(() => {
    const { controls, camera } = modeFixture.canvasState()
    const pose = ${JSON.stringify(pose)}
    controls.target.fromArray(pose.target)
    camera.position.fromArray(pose.position)
    camera.zoom = pose.zoom
    camera.updateProjectionMatrix()
    controls.update()
  })()`)
}
async function renameExplorerRow(selector, name, cancel = false) {
  const renameItem = `[...document.querySelectorAll('[role="menuitem"]')]
    .find(item => item.textContent.trim() === 'Rename')`
  const dialog = `document.querySelector('[role="dialog"]')`
  await openExplorerRowMenu(selector)
  await wait(renameItem)
  await clickAtCenter(renameItem)
  await wait(`${dialog}?.querySelector('input') === document.activeElement`)
  await command('Input.insertText', { text: name })
  if (cancel) {
    await evaluate(`${dialog}.querySelector('button[type="button"]').click()`)
    await wait(`!${dialog}`)
    assert.equal(await evaluate(`${selector}.textContent.includes(${JSON.stringify(name)})`), false)
  } else {
    await evaluate(`${dialog}.querySelector('form').requestSubmit()`)
    await wait(`!${dialog} && ${selector}?.textContent.includes(${JSON.stringify(name)})`)
  }
}
const deleteJobItem = (label = 'Delete job') => `[...document.querySelectorAll('[role="menuitem"]')]
  .find(item => item.textContent.trim() === ${JSON.stringify(label)})`
const deleteJobDialog = `document.querySelector('[role="alertdialog"]')`
const deleteDialogButton = (label) => `[...${deleteJobDialog}.querySelectorAll('button')]
  .find(button => button.textContent.trim() === ${JSON.stringify(label)})`
async function pressDelete() {
  const key = { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 }
  await command('Input.dispatchKeyEvent', { type: 'keyDown', ...key })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
}
async function deleteExplorerJob(selector, name, { cancel = false, label } = {}) {
  const item = deleteJobItem(label)
  await openExplorerRowMenu(selector)
  await wait(`${item} && !${item}.hasAttribute('data-disabled')`)
  await clickAtCenter(item)
  await wait(`${deleteJobDialog}?.textContent.includes(${JSON.stringify(name)})`)
  await evaluate(`${deleteDialogButton(cancel ? 'Cancel' : 'Delete job')}.click()`)
  await wait(cancel ? `!${deleteJobDialog} && ${selector}` : `!${deleteJobDialog} && !${selector}`)
}
async function openMenu() {
  await evaluate(`document.querySelector('.viewport-scene').focus()`)
  assert.equal(await evaluate(`(() => {
    const event=new KeyboardEvent('keydown',{code:'Tab',key:'Tab',ctrlKey:true,bubbles:true,cancelable:true});
    document.activeElement.dispatchEvent(event);return event.defaultPrevented;
  })()`), true, 'Only the focused viewport handles Ctrl+Tab')
  await wait(radialMenu)
}
async function closeMenu() {
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
  await wait(`!${radialMenu}`)
}
async function choose(next) {
  await openMenu()
  await clickAtCenter(`${radialMenu}.querySelector('button[data-interaction-mode="${next}"]')`)
  await wait(`!${radialMenu}`)
  await frame()
}
const assignment = `document.querySelector('[aria-label="Job assignments"]')`
async function assignTo(kind, id) {
  const value = JSON.stringify(JSON.stringify([kind, id]))
  await wait(`${assignment}?.querySelector('select:not(:disabled)')`)
  await evaluate(`(() => {
    const select = ${assignment}.querySelector('select');
    select.value = ${value};
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`)
  await wait(`${assignment}.querySelector('button:not(:disabled)')`)
  await evaluate(`${assignment}.querySelector('button').click()`)
}
const executions = `modeFixture.requests.filter(r => r.method === 'POST' &&
  /\\/(building\\/jobs|program|routes|mine|mining\\/jobs(?:\\/\\d+\\/control)?)$/.test(r.path))`
const eye = selector => `[...document.querySelectorAll('${selector} button')].find(b=>b.classList.contains('device-visibility-toggle'))`
const jobEye = `document.querySelector('[data-mining-job-id="42"] [aria-label$="in viewport"]')`
const runningJobIcon = (id, mode) => `document.querySelector('[data-device-id="${id}"] .device-running-job${
  mode ? `[data-interaction-mode="${mode}"]` : ''
}')`
async function expectRunningJob(id, mode, name, { hover = false } = {}) {
  const icon = runningJobIcon(id, mode)
  await wait(`${icon}?.getAttribute('aria-label').endsWith(${JSON.stringify(name)})`)
  await evaluate(`${icon}.scrollIntoView({ block: 'nearest' })`)
  const geometry = `(() => {
    const icon = ${icon}
    if (!icon) return null
    const toggle = icon.nextElementSibling
    const bounds = icon.getBoundingClientRect(), eye = toggle.getBoundingClientRect()
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
    return {
      leftOfEye: toggle.matches('.device-visibility-toggle') && bounds.right <= eye.left && bounds.y === eye.y,
      reachable: icon.contains(document.elementFromPoint(center.x, center.y)),
      center
    }
  })()`
  // Wait for the virtualized tree to repaint after scrolling.
  if (hover) await wait(`${geometry}?.reachable`)
  await frame()
  const position = await evaluate(geometry)
  assert.ok(position.leftOfEye, 'The job icon is immediately left of the turtle visibility control')
  if (hover) {
    const { x, y } = position.center
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 1, y })
  } else await evaluate(`${icon}.focus({ preventScroll: true })`)
  const jobTooltip = `[...document.querySelectorAll('[role="tooltip"]')]
    .some(element => element.textContent === ${JSON.stringify(name)})`
  await wait(jobTooltip)
  if (!hover) {
    await evaluate(`${icon}.blur()`)
    await wait(`!(${jobTooltip})`)
  }
}
try {
  await command('Runtime.enable')
  await command('Page.bringToFront')
  await command('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false })
  await reload()
  await evaluate(`localStorage.clear(); sessionStorage.clear();
    localStorage.setItem('mining-drafts:' + JSON.stringify([location.origin, '1', '1', 'minecraft:overworld']) +
      ':exploration:8', '{}')`)
  await reload()
  assert.equal(await mode(), 'object')
  assert.equal(await evaluate(`document.querySelectorAll('[data-pathfinding-job-id]').length`), 0,
    'Exploration status and old local turtle drafts do not create Pathfinding jobs')
  await expectRunningJob(7, 'mining', 'Mine job #42', { hover: true })
  assert.equal(await evaluate(`!!${runningJobIcon(8)}`), false, 'Idle turtles have no job icon')
  assert.equal(await evaluate(`document.querySelectorAll('.viewport-quick-block-tool').length`), 0)
  const scanButton = `document.querySelector('.viewport-turtle-tools [aria-label="Scan with Geo Scanner"]')`
  const scanRequests = `modeFixture.requests.filter(request => request.path.endsWith('/geo-scan'))`
  assert.equal(await evaluate(`!!${scanButton}`), false, 'Geo Scanner needs a selected turtle')
  await evaluate(`document.querySelector('[data-device-id="8"]').click()`)
  await wait(`${currentJob}?.textContent.includes('No current job reported.')`)
  assert.equal(await evaluate(`!!${openCurrentJob}`), false)
  await evaluate(`modeFixture.updateComputer(8, {
    geo_scan_control: true,
    inventory: { 1: {name: 'advancedperipherals:geo_scanner', count: 1} }
  })`)
  await wait(`${scanButton}?.disabled && ${scanButton}.title.includes('Equip')`)
  await evaluate(`${scanButton}.click()`)
  assert.equal(await evaluate(`${scanRequests}.length`), 0, 'A scanner in inventory is not equipped')
  await evaluate(`modeFixture.updateComputer(8, { geo_scanner_equipped: true, geo_scan_control: true })`)
  await wait(`${scanButton} && !${scanButton}.disabled`)
  await clickAtCenter(scanButton)
  await wait(`${scanButton}.disabled && modeFixture.finishGeoScan`)
  await evaluate(`${scanButton}.click()`)
  assert.deepEqual(await evaluate(scanRequests), [{ path: '/api/v1/computers/8/geo-scan', method: 'POST' }])
  assert.deepEqual(await evaluate(`modeFixture.geoScanScope`), { world_id: '1', dimension: 'minecraft:overworld' })
  await evaluate(`modeFixture.finishGeoScan()`)
  await wait(`!${scanButton}.disabled && document.querySelector('.application-notice')?.textContent.includes('16-block radius')`)
  await evaluate(`modeFixture.updateComputer(8, {geo_scanner_equipped: false})`)
  await wait(`${scanButton}.disabled && ${scanButton}.title.includes('Equip')`)
  await evaluate(`document.querySelector('[data-device-id="7"]').click()`)
  await wait(`${openCurrentJob}?.textContent.trim() === 'Open current job'`)
  assert.equal(await evaluate(`${currentJob}.querySelector('progress').max`), 2)
  assert.equal(await evaluate(`${currentJob}.nextElementSibling.querySelector('h3 button > span').textContent`), 'Assignments')
  await evaluate(`modeFixture.updateComputer(7, { online: false })`)
  await wait(`!${runningJobIcon(7)} && ${openCurrentJob}?.textContent.trim() === 'Open last job'`)
  assert.match(await evaluate(`${currentJob}.textContent`), /Last reported.*Mine job #42/)
  await evaluate(`modeFixture.updateComputer(7, { online: true })`)
  await wait(`${openCurrentJob}?.textContent.trim() === 'Open current job'`)
  await evaluate(`(() => {
    const input = document.querySelector('[aria-label="Search devices"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Fixture turtle');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  await wait(`!document.querySelector('[data-mining-job-id="42"]')`)
  await evaluate(`${openCurrentJob}.click()`)
  await wait(`document.querySelector('.mining-focus-host:not([hidden]) h2')?.textContent === 'Mine job #42'`)
  assert.equal(await evaluate(`document.querySelector('[data-mining-job-id="42"]')?.getAttribute('aria-selected')`), 'true')
  assert.equal(await evaluate(`document.querySelector('[data-device-id="7"]')?.getAttribute('aria-selected')`), 'true')
  assert.equal(await evaluate(`${executions}.length`), 0, 'Opening the current job does not run it')
  await reload()

  const dimensionTrigger = `document.querySelector('.viewport-dimension-trigger')`
  const dimensionMenu = `document.querySelector('[role="menu"][aria-label="Viewport dimensions"]')`
  const dimensionChoice = (id) => `${dimensionMenu}?.querySelector('[data-dimension="${id}"]')`
  const overworld = dimensionChoice('minecraft:overworld')
  const nether = dimensionChoice('minecraft:the_nether')
  const end = dimensionChoice('minecraft:the_end')
  const custom = dimensionChoice('pack:skylands')
  async function openDimensions() {
    await wait(`${dimensionTrigger} && !${dimensionTrigger}.disabled`)
    await clickAtCenter(dimensionTrigger)
    await wait(`${overworld} && !${overworld}.hasAttribute('data-disabled')`)
  }
  assert.ok(await evaluate(`(() => {
    const trigger = ${dimensionTrigger};
    const mode = trigger.previousElementSibling;
    return mode.matches('.viewport-mode-trigger') &&
      mode.getBoundingClientRect().right < trigger.getBoundingClientRect().left;
  })()`), 'The dimension dropdown sits immediately to the right of the viewport mode selector')
  await openDimensions()
  assert.deepEqual(await evaluate(`[...${dimensionMenu}.querySelectorAll('[role="menuitemradio"]')]
    .map(item => item.textContent.trim())`), ['Overworld', 'Nether', 'The End'])
  const icons = await evaluate(`[...${dimensionMenu}.querySelectorAll('img.viewport-dimension-icon')].map(img => img.src)`)
  assert.equal(new Set(icons).size, 3, 'Each standard dimension has a distinct icon')
  assert.equal(await evaluate(`${overworld}.getAttribute('aria-checked')`), 'true')
  assert.equal(await evaluate(`${end}.getAttribute('aria-disabled')`), 'true')
  assert.equal(await evaluate(`getComputedStyle(${end}.querySelector('img')).filter`), 'grayscale(1)')
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(`!${dimensionMenu}`)

  const viewport = `document.querySelector('.viewport-scene')`
  const cameraMenu = `${viewport}.querySelector('.viewport-orientation .viewport-icon-menu')`
  const fullscreenButton = `${cameraMenu}.querySelector('.viewport-fullscreen-toggle')`
  await wait(fullscreenButton)
  assert.equal(await evaluate(`${fullscreenButton} === ${cameraMenu}.lastElementChild &&
    ${fullscreenButton}.previousElementSibling.getAttribute('aria-label') === 'Fly camera' &&
    ${fullscreenButton}.textContent.trim() === '' &&
    !!${fullscreenButton}.querySelector('svg.tabler-icon-maximize')`), true)
  const viewportSize = await evaluate(`[${viewport}.clientWidth, ${viewport}.clientHeight]`)
  await evaluate(`void (window.canvasBeforeFullscreen = ${viewport}.querySelector('canvas'))`)
  await clickAtCenter(fullscreenButton)
  await wait(`document.fullscreenElement === ${viewport} &&
    ${fullscreenButton}.getAttribute('aria-label') === 'Exit viewport fullscreen'`)
  assert.equal(await evaluate(`${viewport}.clientWidth === innerWidth && ${viewport}.clientHeight === innerHeight &&
    !${viewport}.contains(document.getElementById('device-explorer')) &&
    !${viewport}.contains(document.querySelector('.world-layout > .turtle-log-panel')) &&
    !!${fullscreenButton}.querySelector('svg.tabler-icon-minimize')`), true)
  await wait(`window.canvasBeforeFullscreen.width === innerWidth &&
    window.canvasBeforeFullscreen.height === innerHeight`)
  await openDimensions()
  assert.ok(await evaluate(`(() => {
    const menu = ${dimensionMenu};
    const bounds = menu.getBoundingClientRect();
    return ${viewport}.contains(menu) && menu.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + 6));
  })()`), 'Viewport menus remain usable in fullscreen')
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(`!${dimensionMenu}`)
  await clickAtCenter(fullscreenButton)
  await wait(`!document.fullscreenElement && ${fullscreenButton}.getAttribute('aria-label') === 'Fullscreen viewport'`)
  assert.deepEqual(await evaluate(`[${viewport}.clientWidth, ${viewport}.clientHeight]`), viewportSize)

  await evaluate(`const zoom = ${cameraMenu}.querySelector('[aria-label="Zoom"]');
    zoom.focus();
    zoom.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }))`)
  assert.equal(await evaluate(`document.activeElement === ${fullscreenButton}`), true)
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await wait(`document.fullscreenElement === ${viewport}`)
  await evaluate(`document.exitFullscreen()`)
  await wait(`${fullscreenButton}.getAttribute('aria-label') === 'Fullscreen viewport'`)
  assert.equal(await evaluate(`${viewport}.querySelector('canvas') === window.canvasBeforeFullscreen`), true,
    'Fullscreen transitions keep the current viewport canvas mounted')
  await evaluate(`delete window.canvasBeforeFullscreen`)

  await evaluate(`modeFixture.availableDimensions['pack:skylands'] = true`)
  await openDimensions()
  await wait(`${custom}?.querySelector('svg.viewport-dimension-icon') && !${custom}.hasAttribute('data-disabled')`)
  await clickAtCenter(custom)
  await wait(`${dimensionTrigger}?.getAttribute('aria-label') === 'Dimension: pack:skylands' &&
    modeFixture.currentScope.world === 1 && modeFixture.connectedDimension === 'pack:skylands'`)
  await evaluate(`delete modeFixture.availableDimensions['pack:skylands']`)
  await openDimensions()
  await clickAtCenter(nether)
  await wait(`${dimensionTrigger}?.getAttribute('aria-label') === 'Dimension: Nether' &&
    modeFixture.connectedDimension === 'minecraft:the_nether'`)
  await openDimensions()
  assert.ok(await evaluate(`${custom}?.hasAttribute('data-disabled')`), 'A discovered dimension stays listed when it empties')
  await clickAtCenter(overworld)
  await wait(`${dimensionTrigger}?.getAttribute('aria-label') === 'Dimension: Overworld' &&
    modeFixture.connectedDimension === 'minecraft:overworld'`)

  const viewportBounds = await evaluate(`document.querySelector('.viewport-scene').getBoundingClientRect().toJSON()`)
  const pointer = {
    x: Math.round(viewportBounds.left + 0.64 * viewportBounds.width),
    y: Math.round(viewportBounds.top + 0.43 * viewportBounds.height)
  }
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pointer })
  await evaluate(`document.querySelector('.viewport-scene').focus()`)
  await command('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Tab', key: 'Tab', modifiers: 2, windowsVirtualKeyCode: 9 })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Tab', key: 'Tab', modifiers: 2 })
  await wait(radialMenu)
  const wheelBounds = () => evaluate(`${radialMenu}.getBoundingClientRect().toJSON()`)
  let wheel = await wheelBounds()
  assert.ok(Math.abs(wheel.left + wheel.width / 2 - pointer.x) < 1)
  assert.ok(Math.abs(wheel.top + wheel.height / 2 - pointer.y) < 1)
  assert.equal(await evaluate(`${radialMenu}.querySelector('.viewport-mode-donut').getBoundingClientRect().width`), 56)
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.viewport-mode-backdrop')).backgroundColor`), 'rgba(0, 0, 0, 0)')
  assert.equal(await evaluate(`getComputedStyle(${radialMenu}).outlineStyle`), 'none', 'The focused wheel has no rectangular outline')
  assert.equal(await evaluate(`(() => {
    const label = ${radialMenu}.querySelector('button[data-interaction-mode="object"]');
    const icon = label.querySelector('svg').getBoundingClientRect();
    const text = label.querySelector('span').getBoundingClientRect();
    return icon.right < text.left && getComputedStyle(label).backgroundColor ===
      getComputedStyle(document.querySelector('.viewport-clock')).backgroundColor;
  })()`), true, 'The mode label uses the clock styling with its icon on the left')
  const arc = `${radialMenu}.querySelector('.viewport-mode-donut-arc')`
  await clickAt(pointer)
  assert.equal(await evaluate(`!!${radialMenu} && !${arc}`), true, 'The donut center does not pick a mode')
  assert.equal(await evaluate(`document.activeElement === ${radialMenu}`), true, 'A center click keeps the menu focused')
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pointer.x + 32, y: pointer.y })
  await wait(`${radialMenu}.querySelector('[data-pointed][data-interaction-mode="mining"]')`)
  const east = await evaluate(`${arc}.getAttribute('transform')`)
  const towardBuild = { x: pointer.x + 16, y: pointer.y + 33 }
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...towardBuild })
  await wait(`${radialMenu}.querySelector('[data-pointed][data-interaction-mode="build"]')`)
  assert.notEqual(await evaluate(`${arc}.getAttribute('transform')`), east)
  assert.equal(await mode(), 'object', 'Pointing at a different mode does not switch')
  await clickAt(towardBuild, 'right')
  await wait(`!${radialMenu} && document.activeElement.className === 'viewport-scene'`)
  assert.equal(await mode(), 'object', 'Right-clicking cancels the pointed mode')
  assert.equal(await evaluate(`!!document.querySelector('[data-build-draft-id]')`), false)

  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pointer })
  await openMenu()
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...towardBuild })
  await wait(`${radialMenu}.querySelector('[data-pointed][data-interaction-mode="build"]')`)
  await clickAt(towardBuild)
  await wait(`!${radialMenu}`)
  await wait(`document.querySelector('[data-build-draft-id]')`)
  assert.equal(await mode(), 'build', 'Clicking along the blue arc creates an unassigned Build draft')
  await choose('object')

  await command('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: viewportBounds.right - 14, y: viewportBounds.bottom - 14
  })
  await openMenu()
  wheel = await wheelBounds()
  assert.ok(wheel.right <= viewportBounds.right && wheel.right >= viewportBounds.right - 20)
  assert.ok(wheel.bottom <= viewportBounds.bottom && wheel.bottom >= viewportBounds.bottom - 20)
  await closeMenu()

  await command('Input.dispatchMouseEvent', {
    type: 'mouseMoved', x: pointer.x, y: viewportBounds.bottom + 20
  })
  await openMenu()
  wheel = await wheelBounds()
  assert.ok(Math.abs(wheel.left + wheel.width / 2 - (viewportBounds.left + viewportBounds.width / 2)) < 1)
  assert.ok(Math.abs(wheel.top + wheel.height / 2 - (viewportBounds.top + viewportBounds.height / 2)) < 1)
  await closeMenu()

  const dropdownButton = `document.querySelector('.viewport-icon-menu-left .viewport-mode-trigger')`
  assert.equal(await evaluate(`${dropdownButton}.offsetHeight`), 24)
  assert.equal(await evaluate(`(() => {
    const mode = ${dropdownButton}.getBoundingClientRect();
    const cursor = document.querySelector('.viewport-icon-menu-left [aria-label="Cursor"]').getBoundingClientRect();
    return mode.left === cursor.left && mode.bottom <= cursor.top;
  })()`), true, 'The compact dropdown sits above the top-left tool rail')
  assert.equal(await evaluate(`!!document.querySelector('.viewport-mine-button')`), false)
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Open radial mode menu"]')`), false)
  await clickAtCenter(dropdownButton)
  await wait(dropdown)
  assert.deepEqual(await evaluate(`[...${dropdown}.querySelectorAll('[role="menuitemradio"]')]
    .map(item => item.textContent.trim())`), ['Object Mode', 'Mining Mode', 'Build Mode', 'Pathfinding Mode'])
  assert.equal(await evaluate(`${dropdown}.querySelector('[aria-checked="true"]').textContent`), 'Object Mode')
  assert.deepEqual(await evaluate(`[...${dropdown}.querySelectorAll('[aria-disabled="true"]')]
    .map(item => item.dataset.interactionMode)`), ['mining', 'build', 'pathfinding'])
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
  await wait(`!${dropdown}`)
  assert.equal(await mode(), 'object')
  await openAddJobs()
  assert.deepEqual(await evaluate(`[...${addJobs}.querySelectorAll('[role="menuitem"]')]
    .map(item => item.textContent.trim())`), ['Add Mining Job', 'Add Pathfinding Job', 'Add Build Job'])
  assert.equal(await evaluate(`${addJobs}.querySelectorAll('[aria-disabled="true"]').length`), 0)
  await clickAtCenter(`${addJobs}.querySelector('[data-interaction-mode="pathfinding"]')`)
  await wait(`!${addJobs}`)
  await wait(`document.querySelector('.viewport-scene').dataset.interactionMode === 'pathfinding'`)
  assert.equal(await evaluate(`getComputedStyle(${dropdownButton}).color`), 'rgb(242, 207, 84)')
  const pathfindingPanel = `document.querySelector('#device-explorer [aria-label="Exploration region"]')`
  const surveyAction = `${pathfindingPanel}?.querySelector('.mining-focus-primary')`
  const regionPreviewSummary = `${pathfindingPanel}?.querySelector('.mining-focus-progress-label small')`
  const explorationCube = `document.querySelector('.viewport-icon-menu-left [aria-label="Exploration edit tools"] [aria-label="Add cube"]')`
  const deviceTab = (label) => `document.querySelector('.device-selector-rail [aria-label="${label}"]')`
  const pathfindingJob = `document.querySelector('#device-explorer [data-pathfinding-job-id]')`
  await wait(`${pathfindingPanel}?.getClientRects().length && ${explorationCube} &&
    document.querySelector('.viewport-mode-row [aria-label="Exploration element selection"]') && ${pathfindingJob}`)
  assert.equal(await evaluate(`${pathfindingPanel}.querySelector('[aria-label="Survey style"]').value`), 'terrain')
  const geoScanner = `${pathfindingPanel}.querySelector('input[type="checkbox"]')`
  assert.equal(await evaluate(`${geoScanner}.checked`), true)
  assert.equal(await evaluate(`${surveyAction}.disabled &&
    ${pathfindingPanel}.textContent.includes('Set a region before starting.')`), true)
  assert.equal(await evaluate(`${pathfindingJob}.matches('[role="treeitem"][aria-level="1"]') &&
    !!${pathfindingJob}.closest('[role="tree"]') &&
    !document.querySelector('section[aria-label="Pathfinding jobs"]')`), true,
    'Pathfinding jobs are individual top-level Explorer items')
  assert.equal(await evaluate(`!!document.querySelector('.viewport-mode-toolbar button')`), false)
  const viewportSurveyActions = `document.querySelector(${JSON.stringify(
    ['Exploration actions', 'Start / resume', 'Pause exploration', 'Apply region']
      .map(label => `.viewport-icon-menu-left [aria-label="${label}"]`).join(', ')
  )})`
  assert.equal(await evaluate(`!${viewportSurveyActions} &&
    ${surveyAction}?.textContent.trim() === 'Start survey' &&
    ${pathfindingPanel}.querySelectorAll('.mining-focus-section [aria-expanded="true"]').length === 3`), true,
  'Pathfinding has one survey action in the expanded side panel, with no toolbar survey controls')
  assert.equal(await evaluate(`!!document.querySelector('[aria-label="Turtle route"]')`), false)
  await evaluate(`document.querySelector('[data-device-id="7"]').click()`)
  await clickAtCenter(deviceTab('Turtle inventory'))
  await wait(`document.querySelector('.selected-device-diagnostics .turtle-inventory') &&
    !${pathfindingPanel}.getClientRects().length && ${explorationCube}.getClientRects().length`)
  await clickAtCenter(deviceTab('Turtle details'))
  await wait(`${deviceTab('Turtle details')}.getAttribute('aria-pressed') === 'true'`)
  await clickAtCenter(deviceTab('Pathfinding'))
  await wait(`${pathfindingPanel}.getClientRects().length`)
  await clickAtCenter(`document.querySelector('.viewport-icon-menu-left [aria-label="Route"]')`)
  await wait(`document.querySelector('[aria-label="Turtle route"]') && ${explorationCube}`)
  assert.ok(await evaluate(`document.querySelector('[aria-label="Turtle route"]').textContent.includes('Enter confirm')`),
    'Existing route confirmation controls remain available')
  await evaluate(`modeFixture.holdNextRegionUpdate = true`)
  await clickAtCenter(explorationCube)
  await wait(`!document.querySelector('[aria-label="Turtle route"]') &&
    ${pathfindingPanel}.querySelector('[aria-label="lower X"]') && modeFixture.finishRegionUpdate`)
  assert.equal(await evaluate(`${surveyAction}.disabled && ${pathfindingPanel}.textContent.includes('Updating region')`), true,
    'The survey cannot start while its region is being updated')
  const upperInput = `${pathfindingPanel}.querySelector('[aria-label="upper X"]')`
  const upperX = await evaluate(`${pathfindingPanel}.querySelector('[aria-label="lower X"]').valueAsNumber + 8191`)
  await evaluate(`${upperInput}.focus()`)
  await wait(`document.activeElement === ${upperInput}`)
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2 })
  await command('Input.insertText', { text: String(upperX) })
  await wait(`${upperInput}.valueAsNumber === ${upperX}`)
  const firstSurveyWrites = `modeFixture.requests.filter(r => r.method === 'PATCH' &&
    r.path === '/api/v1/exploration/jobs/101' && 'region' in r.body)`
  assert.equal(await evaluate(`${firstSurveyWrites}.length`), 1, 'A new edit waits for the in-flight write')
  await evaluate('modeFixture.finishRegionUpdate()')
  await wait(`${firstSurveyWrites}.at(-1)?.body.region.boxes[0].upper.x === ${upperX} &&
    ${pathfindingPanel}.textContent.includes('Assign a turtle to this job')`)
  assert.equal(await evaluate(`${firstSurveyWrites}.length`), 2, 'The newest bounds are sent automatically')
  const { lower, upper } = await evaluate(`${firstSurveyWrites}.at(-1).body.region.boxes[0]`)
  assert.ok((upper.x - lower.x + 1) * (upper.y - lower.y + 1) * (upper.z - lower.z + 1) > 65_536)
  const regionToggle = `${pathfindingPanel}.querySelector('.mining-focus-section h3 > button')`
  await evaluate(`${regionToggle}.click()`)
  await wait(`${regionToggle}.getAttribute('aria-expanded') === 'false'`)
  await evaluate(`${pathfindingPanel}.querySelector('[aria-label="Select cube 1"]').click()`)
  await wait(`${regionToggle}.getAttribute('aria-expanded') === 'true' &&
    ${pathfindingPanel}.querySelector('[aria-label="upper X"]')?.valueAsNumber === ${upperX}`)
  assert.equal(await evaluate(`${surveyAction}.textContent.trim()`), 'Start survey')
  const surveyStyle = `${pathfindingPanel}.querySelector('[aria-label="Survey style"]')`
  await evaluate(`${surveyStyle}.value = 'exact';
    ${surveyStyle}.dispatchEvent(new Event('change', { bubbles: true }))`)
  const surveyStyleWrite = `modeFixture.requests.find(r => r.method === 'PATCH' &&
    r.path === '/api/v1/exploration/jobs/101' && r.body.survey_mode === 'exact')`
  await wait(`${surveyStyleWrite} && ${pathfindingPanel}.textContent.includes('Assign a turtle to this job')`)
  assert.deepEqual(await evaluate(`${surveyStyleWrite}.body`), { survey_mode: 'exact' },
    'Changing the survey style updates only that setting')
  await evaluate(`${geoScanner}.click()`)
  await wait(`!${geoScanner}.checked && ${pathfindingPanel}.textContent.includes('Geo Scanner disabled.')`)
  const scanToggle = await evaluate(`modeFixture.requests.find(r => r.method === 'PATCH' &&
    r.path === '/api/v1/exploration/jobs/101' && 'use_geo_scanner' in r.body).body`)
  assert.deepEqual(scanToggle, { use_geo_scanner: false })
  assert.equal(await evaluate(`${regionPreviewSummary}.textContent`), '1 cube')
  const pathfindingEye = eye('[data-shared-pathfinding-job-id="101"]')
  const regionOverlay = `modeFixture.canvasState()?.scene.getObjectByName('Pathfinding region')`
  const pathfindingOverlay = `modeFixture.canvasState()?.scene.getObjectByName('Pathfinding job #101')`
  await wait(regionOverlay)
  const boundsBeforeHide = await evaluate(`${pathfindingPanel}.querySelector('[aria-label="lower X"]').value`)
  await evaluate(`(() => {
    const canvas = modeFixture.canvasState().gl.domElement;
    canvas.focus();
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', code: 'KeyH', bubbles: true, cancelable: true }));
  })()`)
  await wait(`${pathfindingEye}?.getAttribute('aria-pressed') === 'false' && !${regionOverlay}`)
  assert.equal(await evaluate(`${pathfindingPanel}.querySelector('[aria-label="lower X"]').value`), boundsBeforeHide,
    'H hides the job without deleting its draft geometry')
  await evaluate(`${pathfindingEye}.click()`)
  await wait(`${pathfindingEye}?.getAttribute('aria-pressed') === 'true' && ${regionOverlay}`)
  const pathfindingId = await evaluate(`Number(${pathfindingJob}.dataset.pathfindingJobId)`)
  await clickAtCenter(deviceTab('Turtle details'))
  await assignTo('pathfinding', pathfindingId)
  await wait(`${pathfindingJob}.textContent.includes('Fixture turtle')`)
  const completionTick = `${pathfindingJob}?.querySelector('.device-job-completed')`
  const setPathfindingStatus = (status) => evaluate(`(() => {
    const key = 'fixture-pathfinding:' + JSON.stringify(modeFixture.currentScope);
    const jobs = JSON.parse(sessionStorage.getItem(key));
    const job = jobs.find(job => job.id === ${pathfindingId});
    job.active = ${status === 'running'};
    job.active_computer_id = ${status === 'running' ? 7 : 'null'};
    job.paused_computer_ids = ${status === 'paused' ? '[7]' : '[]'};
    job.completed = ${status === 'completed'};
    sessionStorage.setItem(key, JSON.stringify(jobs));
  })()`)
  await clickAtCenter(deviceTab('Pathfinding'))
  await evaluate(`modeFixture.seedMine.status = 'paused'`)
  await setPathfindingStatus('running')
  const editBlocked = 'Pause the active turtle to edit this job.'
  await wait(`${explorationCube}?.disabled && ${explorationCube}.title === ${JSON.stringify(editBlocked)}`)
  assert.equal(await evaluate(`${geoScanner}.disabled`), true)
  assert.equal(await evaluate(`!!${viewportSurveyActions}`), false)
  assert.equal(await evaluate(`${surveyAction}.textContent.trim()`), 'Pause survey')
  assert.equal(await evaluate(`${pathfindingPanel}.querySelector('.mining-focus-status').textContent`), 'Surveying')
  await expectRunningJob(7, 'pathfinding', 'Pathfinding job #101')
  await choose('object')
  await wait(`${openCurrentJob}?.textContent.trim() === 'Open current job'`)
  assert.match(await evaluate(`${currentJob}.textContent`), /Surveying.*Pathfinding job #101/)
  assert.equal(await evaluate(`!!${currentJob}.querySelector('button[data-action]')`), false)
  await evaluate(`${openCurrentJob}.click()`)
  await wait(`${pathfindingPanel}?.getClientRects().length && ${surveyAction}.textContent.trim() === 'Pause survey'`)
  assert.equal(await mode(), 'pathfinding')
  assert.equal(await evaluate(`${pathfindingPanel}.querySelector('h2').textContent`), 'Pathfinding job #101')
  await setPathfindingStatus('paused')
  await wait(`${explorationCube} && !${explorationCube}.disabled && !${runningJobIcon(7)} &&
    ${surveyAction}.textContent.trim() === 'Resume survey'`)
  assert.equal(await evaluate(`!!${completionTick}`), false, 'A paused Pathfinding job is unfinished')
  await setPathfindingStatus('completed')
  await wait(completionTick)
  assert.ok(await evaluate(`(() => {
    const tick = ${completionTick}, eye = ${pathfindingEye}, row = ${pathfindingJob};
    return tick.nextElementSibling === eye &&
      tick.getBoundingClientRect().right <= eye.getBoundingClientRect().left &&
      row.querySelector('svg.tabler-icon-route-square-2') &&
      row.getAttribute('aria-label').endsWith('Completed');
  })()`), 'A separate completion tick sits just left of the eye, with the Pathfinding icon still present')
  await clickAtCenter(deviceTab('Turtle details'))
  await evaluate(`document.querySelector('[data-device-id="8"]').dispatchEvent(
    new MouseEvent('click', { bubbles: true, ctrlKey: true }))`)
  await wait(`${assignment}?.querySelector('button').textContent === 'Assign all'`)
  await assignTo('pathfinding', pathfindingId)
  await wait(`${pathfindingJob}.textContent.includes('Other turtle')`)
  assert.deepEqual(await evaluate(`modeFixture.requests.find(r =>
    r.path === '/api/v1/exploration/jobs/${pathfindingId}/assignments').body`), { computer_ids: [7, 8] })
  assert.equal(await evaluate(`document.querySelectorAll('[data-shared-pathfinding-job-id="${pathfindingId}"]').length`), 1)
  assert.equal(await evaluate(`${executions}.length`), 0, 'Assigning both turtles does not start exploration')
  const fixtureFolder = `document.querySelector('[data-explorer-folder-id="10"]')`
  await dragJobToFolder(pathfindingJob, fixtureFolder)
  await wait(`${pathfindingJob}?.getAttribute('aria-level') === '3'`)
  assert.deepEqual(await evaluate(`modeFixture.requests.find(request => request.path.endsWith('/folders/move')).body`),
    { computer_ids: [], jobs: [{ kind: 'pathfinding', id: pathfindingId }], folder_id: 10 })
  await choose('object')
  await wait(pathfindingOverlay)
  await evaluate(`${pathfindingEye}.click()`)
  await wait(`!${pathfindingOverlay} && ${pathfindingEye}?.getAttribute('aria-pressed') === 'false'`)
  await reload()
  await wait(`${pathfindingEye}?.getAttribute('aria-pressed') === 'false' && !${pathfindingOverlay} && ${completionTick}`)
  assert.equal(await evaluate(`${pathfindingJob}.getAttribute('aria-level')`), '3', 'Saved job placement survives reload')
  await moveJobToFolder(pathfindingJob, 'Devices (root)')
  await wait(`${pathfindingJob}?.getAttribute('aria-level') === '1'`)
  await evaluate(`${pathfindingEye}.click()`)
  await wait(pathfindingOverlay)
  assert.equal(await mode(), 'object', 'Showing a job does not switch the viewport mode')
  await wait(`document.querySelector('[data-device-id="8"]')`)
  await evaluate(`document.querySelector('[data-device-id="8"]').click()`)
  await evaluate(`(() => {
    const job = ${pathfindingJob};
    job.focus();
    job.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  })()`)
  await wait(`${pathfindingPanel}?.getClientRects().length && ${pathfindingPanel}.querySelector('[aria-label="lower X"]')`)
  assert.equal(await mode(), 'pathfinding', 'The persisted Explorer entry reopens the job’s region')
  assert.equal(await evaluate(`${surveyStyle}.value`), 'exact', 'Survey style survives reload')
  assert.equal(await evaluate(`${geoScanner}.checked`), false, 'The Geo Scanner setting survives reload')
  await wait(`${pathfindingJob}?.getAttribute('aria-current') === 'true'`)
  assert.equal(await evaluate(`document.querySelector('.turtle-log-panel header strong').textContent.includes('#8')`), true,
    'Opening a shared job preserves the selected turtle')
  const setRoster = (ids) => evaluate(`(() => {
    const key = 'fixture-pathfinding:' + JSON.stringify(modeFixture.currentScope);
    const jobs = JSON.parse(sessionStorage.getItem(key));
    jobs.find(job => job.id === ${pathfindingId}).computer_ids = ${JSON.stringify(ids)};
    sessionStorage.setItem(key, JSON.stringify(jobs));
  })()`)
  await setRoster([7, 8, 81, 82, 83, 84, 85, 86])
  const roster = `${pathfindingPanel}.querySelector('.pathfinding-roster')`
  await wait(`${roster}?.querySelectorAll('input[type="radio"]').length === 8`)
  const lastRunner = `${roster}.querySelector('.pathfinding-turtle-row:last-child input')`
  await evaluate(`${lastRunner}.scrollIntoView({ block: 'center' })`)
  await clickAtCenter(lastRunner)
  await wait(`${lastRunner}.checked`)
  assert.equal(await evaluate(`${surveyAction}.disabled &&
    ${pathfindingPanel}.textContent.includes('The assigned turtle is offline.')`), true,
  'The eight-turtle roster scrolls to the last turtle and an offline target cannot start')
  assert.equal(await evaluate(`(() => {
    const panel = ${pathfindingPanel};
    const footer = panel.querySelector('footer').getBoundingClientRect();
    const scroller = panel.closest('.selected-device-diagnostics');
    return scroller.scrollTop > 0 && footer.bottom <= scroller.getBoundingClientRect().bottom + 1;
  })()`), true, 'The primary action stays reachable while scrolling the roster')
  await setRoster([7, 8])
  await wait(`${roster}?.querySelectorAll('input[type="radio"]').length === 2`)
  await expectFrameJob(pathfindingJob, ['x', 'y', 'z'].map(axis => (lower[axis] + upper[axis]) / 2),
    'distance > 4096')
  await evaluate(`${pathfindingEye}.click()`)
  await wait(`${pathfindingEye}?.getAttribute('aria-pressed') === 'false' && !${regionOverlay}`)
  await choose('mining')
  assert.equal(await mode(), 'mining', 'The radial action creates a Mining draft directly from Pathfinding')
  await wait(`!${pathfindingPanel} && !${explorationCube} && !${deviceTab('Pathfinding')}`)
  assert.equal(await evaluate(`getComputedStyle(${dropdownButton}).color`), 'rgb(239, 102, 102)')
  assert.equal(await evaluate(`${dimensionTrigger}.nextElementSibling?.getAttribute('aria-label')`), 'Mining element selection')
  await evaluate(`document.querySelector('[data-device-id="7"]').click()`)
  const depositButton = `document.querySelector('.viewport-mining-tools [aria-label="Set deposit point"]')`
  assert.equal(await evaluate(`!!${depositButton}.querySelector('svg.tabler-icon-archive')`), true)
  assert.equal(await evaluate(`${depositButton}.title`), 'Set deposit point')
  await clickAtCenter(depositButton)
  await wait(`${depositButton}.getAttribute('aria-pressed') === 'true'`)
  await clickAtCenter(depositButton)
  await wait(`${depositButton}.getAttribute('aria-pressed') === 'false'`)
  await wait(`modeFixture.canvasState()?.scene.children.some(object => object.userData.terrainChunk)`)
  const depositMarker = `modeFixture.canvasState().scene.getObjectByName('Deposit point')`
  const depositFields = `[...document.querySelectorAll('fieldset')].find(
    fieldset => fieldset.querySelector('legend')?.textContent === 'Deposit container')`
  const depositX = `${depositFields}?.querySelector('input[type="number"]')`
  const gesture = `modeFixture.canvasState().gl.domElement.getAttribute('data-mining-gesture')`
  const depositKey = key => evaluate(`modeFixture.canvasState().gl.domElement.dispatchEvent(
    new KeyboardEvent('keydown', {key: ${JSON.stringify(key)}, bubbles: true, cancelable: true}))`)
  const jobWrites = () => evaluate(`modeFixture.requests.filter(
    ({path,method}) => path.startsWith('/api/v1/mining/jobs') && method !== 'GET').length`)
  const writesBeforeMoving = await jobWrites()
  await clickAtCenter(depositButton)
  await clickAt(await evaluate(`modeFixture.project(3, 62.5, 2)`))
  await wait(`${depositMarker} && ${depositX}?.value === '3'`)
  assert.deepEqual(await evaluate(`(() => {
    const marker = ${depositMarker}, mesh = marker.children[0]
    const {width, height, depth} = mesh.geometry.parameters
    return [marker.position.toArray(), [width, height, depth], mesh.material.color.getHexString()]
  })()`), [[3, 62, 2], [1, 1, 1], '339dff'])
  await depositKey('s')
  await depositKey('e')
  assert.equal(await evaluate(gesture), null, 'The deposit marker cannot be scaled or extruded')
  await depositKey('g')
  await wait(`${gesture} === 'move-deposit'`)
  const moveMarker = await evaluate(`modeFixture.project(5, 62, 2)`)
  await depositKey('x')
  await command('Input.dispatchMouseEvent', {type: 'mouseMoved', ...moveMarker})
  await wait(`${depositMarker}.position.x > 3`)
  assert.equal(await evaluate(`${depositX}.value`), '3', 'A preview leaves the exact coordinates alone')
  await depositKey('Escape')
  await wait(`!${gesture} && ${depositMarker}.position.x === 3`)
  await clickAtCenter(`document.querySelector('.viewport-mining-tools [aria-label="Move"]')`)
  await wait(`${gesture} === 'move-deposit'`)
  await depositKey('x')
  await clickAt(moveMarker)
  await wait(`!${gesture} && Number(${depositX}.value) > 3 &&
    ${depositMarker}?.position.x === Number(${depositX}.value)`)
  const x = Number(await evaluate(`${depositX}.value`))
  assert.deepEqual(await evaluate(`${depositMarker}.position.toArray()`), [x, 62, 2])
  assert.equal(await jobWrites(), writesBeforeMoving, 'Moving the marker never retargets an existing job')
  await evaluate(`${depositFields}.querySelector('input[type="checkbox"]').click()`)
  await wait(`!${depositMarker}`)
  await wait(`document.querySelector('[data-mining-draft-id]')`)
  // Geometry previews cannot be abandoned by opening another job.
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
  await clickAtCenter(dropdownButton)
  await wait(dropdown)
  assert.equal(await evaluate(`${dropdown}.querySelector('[data-interaction-mode="mining"]').hasAttribute('aria-disabled')`),
    false, 'A selected mining cube enables its edit mode')
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
  await wait(`!${dropdown} && document.activeElement === ${dropdownButton}`)
  // Outside the viewport and in text fields, the app leaves Ctrl+Tab alone.
  for (const target of [`document.querySelector('input[aria-label="Search devices"]')`, `document.body`]) {
    assert.equal(await evaluate(`(() => {
      const target=${target}; const e=new KeyboardEvent('keydown',{
        code:'Tab',key:'Tab',ctrlKey:true,bubbles:true,cancelable:true});
      target.dispatchEvent(e);return e.defaultPrevented;
    })()`), false)
  }
  await openMenu()
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`)
  assert.equal(await evaluate(`document.activeElement.dataset.interactionMode`), 'mining')
  assert.equal(await evaluate(`(() => {
    const r = document.querySelector('.turtle-label').getBoundingClientRect();
    return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      ?.closest('.viewport-mode-backdrop');
  })()`), true, 'The wheel overlays interactive world labels')
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
  await wait(`!${radialMenu} && document.activeElement.className === 'viewport-scene'`)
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
  await wait(draftEye)
  const miningDraft = `document.querySelector('[data-mining-draft-id]')`
  await moveJobToFolder(miningDraft, 'Fixture folder')
  await wait(`${miningDraft}?.getAttribute('aria-level') === '3'`)
  await evaluate(`${draftEye}.click()`)
  await reload()
  await wait(`${draftEye}?.getAttribute('aria-label').startsWith('Show')`)
  assert.equal(await evaluate(`${miningDraft}.getAttribute('aria-level')`), '3', 'Mining draft folders follow local drafts')
  await evaluate(`${draftEye}.click()`)
  await reload()
  await wait(`${draftEye}?.getAttribute('aria-label').startsWith('Hide')`)
  await evaluate(`document.querySelector('[data-device-id="7"]').click()`)
  await evaluate(`document.querySelector('[data-mining-draft-id]').click()`)
  await wait(`document.querySelector('[aria-label="Cube Select"]')`)
  await evaluate(`document.querySelector('[aria-label="Cube Select"]').click();
    document.querySelector('[aria-label="Select shape 1"]').click()`)
  await frame()
  await evaluate(`(() => {
    const canvas=document.querySelector('.viewport-scene canvas'); canvas.focus();
    canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'h',code:'KeyH',bubbles:true,cancelable:true}));
  })()`)
  await frame()
  await reload()
  await wait(`${draftEye}?.getAttribute('aria-label').startsWith('Show')`)
  await evaluate(`${draftEye}.click()`)
  await reload()
  await wait(`${draftEye}?.getAttribute('aria-label').startsWith('Hide')`)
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
    assert.equal(await evaluate(`!!${pathfindingJob}`), false, 'Pathfinding entries stay scoped')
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
  assert.equal(await evaluate(`${executions}.length`), 0,
    'Mode changes never submit mining/build/route jobs')

  // Place an actual hologram through the App canvas, then submit exactly once.
  await evaluate(`document.querySelector('[data-device-id="8"]').click()`)
  await openAddJobs()
  await clickAtCenter(`${addJobs}.querySelector('[data-interaction-mode="build"]')`)
  await wait(`!${addJobs}`)
  const buildId = await evaluate(`document.querySelector('[data-build-draft-id][aria-current="true"]').dataset.buildDraftId`)
  const buildDraftRow = `document.querySelector('[data-build-draft-id="${buildId}"]')`
  await renameExplorerRow(buildDraftRow, 'East wall')
  await moveJobToFolder(buildDraftRow, 'Fixture folder')
  await wait(`${buildDraftRow}?.getAttribute('aria-level') === '3'`)
  await clickAtCenter(deviceTab('Turtle details'))
  await assignTo('build', buildId)
  const material = `document.querySelector('[aria-label="Build inventory material"]')`
  await wait(`${material}?.querySelector('option[value="minecraft:stone"]:not(:disabled)')`)
  await evaluate(`${material}.value='minecraft:stone'; ${material}.dispatchEvent(new Event('change',{bubbles:true}))`)
  await wait(`modeFixture.canvasState()?.scene.children.some(o=>o.userData.terrainChunk)`)
  const point = await evaluate(`modeFixture.project(3,62.5,2)`)
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 })
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 })
  await wait(`document.querySelector('[aria-label="Build plan"]').textContent.includes('1/256 planned blocks')`)
  const buildHologram = `modeFixture.canvasState().scene.getObjectByName('Build holograms — not terrain')?.children[0]`
  await wait(buildHologram)
  assert.equal(await evaluate(`${buildHologram}.material.color.getHexString()`), '65cb82')
  await expectFrameJob(buildDraftRow, [3, 63, 2], 'distance < 5')
  const buildDraftEye = `${buildDraftRow}.querySelector('.device-visibility-toggle')`
  await evaluate(`${buildDraftEye}.click()`)
  await wait(`${buildDraftEye}.getAttribute('aria-pressed') === 'false' && !${buildHologram}`)
  await evaluate(`${buildDraftEye}.click()`)
  await wait(`${buildDraftEye}.getAttribute('aria-pressed') === 'true' && ${buildHologram}`)
  assert.equal(await evaluate(`${executions}.length`), 0)
  await choose('object')
  await clickAt(await evaluate(`modeFixture.project(3,63,2)`))
  assert.equal(await mode(), 'object', 'Selecting a hologram does not switch modes')
  await clickAtCenter(dropdownButton)
  await wait(dropdown)
  const editBuild = `${dropdown}.querySelector('[data-interaction-mode="build"]:not([aria-disabled="true"])')`
  await wait(editBuild)
  await clickAtCenter(editBuild)
  await wait(`!${dropdown} && document.querySelector('.viewport-scene').dataset.interactionMode === 'build'`)
  await evaluate(`[...document.querySelectorAll('[aria-label="Build plan"] button')].find(b=>b.textContent==='Confirm Build').click()`)
  const submittedBuild = `document.querySelector('[data-build-job-id="19"]')`
  await wait(`${submittedBuild}?.textContent.includes('East wall') && ${submittedBuild}.getAttribute('aria-level') === '3'`)
  const build = await evaluate(`modeFixture.requests.find(r=>r.path.endsWith('/building/jobs')&&r.method==='POST').body`)
  assert.equal(build.computer_id, 8)
  assert.deepEqual(build.blocks, [{ x: 3, y: 63, z: 2, block_type: 'minecraft:stone' }])
  await renameExplorerRow(`document.querySelector('[data-build-job-id="19"]')`, 'Harbor wall')
  await expectRunningJob(8, 'build', 'Harbor wall')
  await wait(`${openCurrentJob}?.textContent.trim() === 'Open current job'`)
  assert.match(await evaluate(`${currentJob}.textContent`), /Harbor wall/)
  assert.equal(await evaluate(`${currentJob}.querySelector('progress').max`), 1)
  await evaluate(`${openCurrentJob}.click()`)
  await wait(`document.querySelector('.build-job-details[aria-label="Build controls for Harbor wall"]')?.textContent.includes('Turtle #8 · 0/1 · running')`)
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(`!document.querySelector('.build-job-details')`)
  const submittedBuildEye = `${submittedBuild}.querySelector('.device-visibility-toggle')`
  const submittedBuildOverlay = `modeFixture.canvasState().scene.getObjectByName('Harbor wall')`
  await wait(`${submittedBuildEye}.getAttribute('aria-pressed') === 'false' && !${submittedBuildOverlay}`)
  await expectFrameJob(submittedBuild, [3, 63, 2], 'distance < 5')
  await evaluate(`${submittedBuildEye}.click()`)
  await wait(`${submittedBuildOverlay}?.children[0]?.position.y === 63`)
  assert.equal(await evaluate(`!!document.querySelector('.build-job-details')`), false)
  await evaluate(`${submittedBuildEye}.click()`)
  await wait(`${submittedBuildEye}.getAttribute('aria-pressed') === 'false' && !${submittedBuildOverlay}`)
  await clickAtCenter(`${submittedBuild}.querySelector('.build-job-controls')`)
  await wait(`document.querySelector('.build-job-details')?.textContent.includes('Turtle #8 · 0/1 · running')`)
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(`!document.querySelector('.build-job-details')`)
  await openExplorerRowMenu(submittedBuild)
  await wait(`${deleteJobItem()}?.hasAttribute('data-disabled')`)
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(`!document.querySelector('[role="menu"]')`)
  await evaluate(`modeFixture.builds[0] = { ...modeFixture.builds[0], status: 'completed' }`)
  await wait(`${submittedBuild}.textContent.includes('completed') && !${runningJobIcon(8)}`)

  await choose('object')
  const minePoint = await evaluate(`modeFixture.project(3,62.5,2)`)
  const mineTool = `document.querySelector('.viewport-quick-block-tool[data-interaction-mode="mining"]')`
  const buildTool = `document.querySelector('.viewport-quick-block-tool[data-interaction-mode="build"]')`
  const pickTool = `document.querySelector('.viewport-scene').dataset.quickBlockTool`
  const selectViewportTurtle = async (id) => {
    const label = `document.querySelector('.turtle-label[data-turtle-id="${id}"]')`
    await wait(label)
    await evaluate(`${label}.click()`)
    await wait(`${label}?.getAttribute('aria-pressed') === 'true'`)
  }
  await openMenu()
  await clickAt(minePoint, 'right')
  await wait(`!${radialMenu}`)
  assert.equal(await evaluate(`!!document.querySelector('[role="menu"]')`), false, 'Cancelling does not open the block menu underneath')
  await clickAt(minePoint, 'right')
  await wait(`[...document.querySelectorAll('[role="menuitem"]')].some(item=>item.textContent.trim()==='Mine')`)
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(`!document.querySelector('[role="menu"]')`)

  await selectViewportTurtle(7)
  await wait(`${mineTool}?.disabled && ${buildTool} && !${buildTool}.disabled`)
  assert.deepEqual(await evaluate(`[${mineTool}, ${buildTool}].map(
    button => [button.getAttribute('aria-label'), button.textContent.trim()])`),
    [['Mine', ''], ['Build', '']])
  assert.match(await evaluate(`${mineTool}.title`), /Equip a diamond pickaxe/,
    'A pickaxe in inventory does not enable Mine')
  const contextMine = `[...document.querySelectorAll('[role="menuitem"]')]
    .find(item => item.textContent.trim() === 'Mine')`
  await clickAt(await evaluate(`modeFixture.project(3,62.5,2)`), 'right')
  await wait(`${contextMine}?.getAttribute('aria-disabled') === 'true'`)
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(`!document.querySelector('[role="menu"]')`)
  await evaluate(`modeFixture.updateComputer(7, { equipped: { left: 'minecraft:diamond_pickaxe' } })`)
  await wait(`!${mineTool}.disabled`)
  await clickAtCenter(mineTool)
  await wait(`${pickTool} === 'mine'`)
  await evaluate(`modeFixture.updateComputer(7, { equipped: {} })`)
  await wait(`${mineTool}.disabled && !${pickTool}`)
  await evaluate(`modeFixture.updateComputer(7, { equipped: { left: 'minecraft:diamond_pickaxe' } })`)
  await wait(`!${mineTool}.disabled`)
  await clickAtCenter(mineTool)
  await wait(`${pickTool} === 'mine'`)
  assert.equal(await evaluate(`${executions}.length`), 1, 'Arming Mine does not submit a job')
  await selectViewportTurtle(8)
  await wait(`!${pickTool} && !${mineTool}.disabled`)
  await clickAtCenter(mineTool)
  await wait(`${pickTool} === 'mine'`)
  await frame()
  await clickAt(await evaluate(`modeFixture.project(3,62.5,2)`), 'right')
  await wait(`!${pickTool} && !document.querySelector('[role="menu"]')`)
  await clickAtCenter(mineTool)
  await wait(`${pickTool} === 'mine'`)
  await frame()
  await clickAt(await evaluate(`modeFixture.project(3,62.5,2)`))
  await wait(`modeFixture.mine?.status === 'running'`)
  await wait(`document.querySelector('[data-mining-job-id="43"]')`)
  assert.deepEqual(await evaluate(`${executions}.map(r=>r.path)`), [
    '/api/v1/building/jobs', '/api/v1/mining/jobs', '/api/v1/mining/jobs/43/control'
  ])
  assert.equal(await evaluate(`modeFixture.mine.computer_id`), 8)
  await renameExplorerRow(`document.querySelector('[data-mining-job-id="43"]')`, 'Stone supply')
  await expectRunningJob(8, 'mining', 'Stone supply')
  assert.deepEqual(await evaluate(`${executions}.find(r => r.path.endsWith('/mining/jobs')).body.selection.painted`),
    [{ x: 3, y: 62, z: 2, block_type: 'minecraft:stone' }])
  assert.equal(await mode(), 'object')

  await selectViewportTurtle(7)
  await clickAtCenter(buildTool)
  await wait(`${pickTool} === 'build'`)
  await evaluate(`${buildTool}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  await wait(`!${pickTool}`)
  await clickAtCenter(buildTool)
  await wait(`${pickTool} === 'build'`)
  await frame()
  await clickAt(await evaluate(`modeFixture.project(3,62,2.5)`))
  const quickMaterial = `[...document.querySelectorAll('[role="menuitem"]')]
    .find(item => item.textContent.trim() === 'minecraft:stone ×3')`
  await wait(quickMaterial)
  assert.equal(await evaluate(`modeFixture.builds.length`), 1, 'Picking a face does not place a block until a material is chosen')
  await clickAtCenter(quickMaterial)
  await wait(`modeFixture.builds.length === 2`)
  const quickRequest = await evaluate(`${executions}.filter(r => r.path.endsWith('/building/jobs')).at(-1).body`)
  assert.equal(quickRequest.computer_id, 7)
  assert.deepEqual(quickRequest.blocks, [{ x: 3, y: 62, z: 3, block_type: 'minecraft:stone' }])
  assert.equal(await mode(), 'object')
  await deleteExplorerJob(submittedBuild, 'Harbor wall')

  const clouds = `modeFixture.canvasState()?.scene.getObjectByName('Viewport clouds')`
  const cloudToggle = `[...document.querySelectorAll('.world-settings label')]
    .find(label => label.textContent.trim() === 'Show clouds')?.querySelector('input')`
  const appearance = (label) =>
    `document.querySelector('[aria-label="Viewport appearance"] [aria-label="${label}"]')`
  await evaluate(`document.querySelector('.device-selector-rail [aria-label="World settings"]').click()`)
  await wait(`${cloudToggle}?.checked === false && !${clouds}`)
  await wait(appearance('Textures'))
  await evaluate(`${appearance('Textures')}.click()`)
  await wait(`${appearance('Textures')}.dataset.state === 'on'`)
  await evaluate(`${cloudToggle}.click()`)
  await wait(`${cloudToggle}?.checked === true`)
  await frame()
  assert.equal(await evaluate(`!!${clouds}`), false, 'Textures cannot show clouds')
  await evaluate(`${appearance('Time-of-day lighting')}.click()`)
  await wait(clouds)
  await evaluate(`${appearance('Flat colors')}.click()`)
  await wait(`!${clouds}`)
  await evaluate(`${appearance('Skybox')}.click()`)
  await wait(clouds)
  assert.ok(await evaluate(`(() => {
    const group = ${clouds}, mesh = group.children[0], geometry = mesh.geometry;
    geometry.computeBoundingBox();
    return group.children.length === 9 && group.children.every(tile => tile.geometry === geometry) &&
      Math.abs(group.position.y - 192.33) < 0.001 && geometry.boundingBox.max.y === 4 &&
      geometry.boundingBox.min.y === 0 && !mesh.material.depthWrite;
  })()`), 'Clouds use a shared four-block-thick tile at the Overworld cloud height')
  await wait(`${clouds}.position.x !== 0`)
  const firstCloudX = await evaluate(`${clouds}.position.x`)
  await wait(`((${clouds}.position.x - ${firstCloudX} + 1024) % 1024 + 1024) % 1024 > 1020`)
  assert.ok(await evaluate(`(() => {
    const { gl, scene, camera } = modeFixture.canvasState(), context = gl.getContext();
    const group = ${clouds}, position = camera.position.clone(), rotation = camera.quaternion.clone();
    const tile = group.children[4], vertices = tile.geometry.attributes.position;
    const cell = tile.localToWorld(camera.position.clone().set(
      (vertices.getX(4) + vertices.getX(6)) / 2, 0, (vertices.getZ(4) + vertices.getZ(6)) / 2
    ));
    camera.position.copy(cell).add(camera.position.clone().set(0, -24, 1));
    camera.lookAt(cell);
    const pixels = new Uint8Array(context.drawingBufferWidth * context.drawingBufferHeight * 4);
    gl.render(scene, camera);
    context.readPixels(0, 0, context.drawingBufferWidth, context.drawingBufferHeight,
      context.RGBA, context.UNSIGNED_BYTE, pixels);
    group.visible = false;
    gl.render(scene, camera);
    const clear = new Uint8Array(pixels.length);
    context.readPixels(0, 0, context.drawingBufferWidth, context.drawingBufferHeight,
      context.RGBA, context.UNSIGNED_BYTE, clear);
    group.visible = true;
    camera.position.copy(position);
    camera.quaternion.copy(rotation);
    return pixels.some((channel, index) => index % 4 !== 3 && Math.abs(channel - clear[index]) > 20);
  })()`), 'Looking up draws visible clouds in WebGL')
  await reload()
  await wait(clouds)
  await evaluate(`modeFixture.setScope({account:1,world:1,dimension:'minecraft:the_nether'})`)
  await wait(`modeFixture.canvasState()?.scene && !${clouds}`)
  await evaluate(`modeFixture.setScope({account:1,world:1,dimension:'minecraft:overworld'})`)
  await wait(clouds)
  await evaluate(`document.querySelector('.device-selector-rail [aria-label="World settings"]').click()`)
  await wait(`${cloudToggle}?.checked === true`)
  await evaluate(`${cloudToggle}.click()`)
  await wait(`!${clouds}`)

  const explorerAdd = `document.querySelector('[data-explorer-add-trigger]')`
  const explorerAddMenu = `document.querySelector('[role="menu"][aria-label="Add to explorer"]')`
  const chooseExplorerJob = async (kind) => {
    await clickAtCenter(explorerAdd)
    await wait(explorerAddMenu)
    await clickAtCenter(`${explorerAddMenu}.querySelector('[data-interaction-mode="${kind}"]')`)
    await wait(`!${explorerAddMenu}`)
  }
  await clickAtCenter(explorerAdd)
  await wait(explorerAddMenu)
  assert.deepEqual(await evaluate(`[...${explorerAddMenu}.querySelectorAll('[role="menuitem"]')]
    .map(item => item.textContent.trim())`),
    ['Folder', 'Add turtle', 'GPS', 'Add Mining Job', 'Add Pathfinding Job', 'Add Build Job'])
  assert.equal(await evaluate(`${explorerAddMenu}.querySelectorAll('[data-interaction-mode][aria-disabled="true"]').length`), 0)
  await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
  await wait(`!${explorerAddMenu}`)
  await wait(`document.querySelector('[data-device-id="8"]')`)
  await evaluate(`document.querySelector('[data-device-id="8"]').click()`)
  const draftsBefore = await evaluate(`document.querySelectorAll('[data-mining-draft-id]').length`)
  await chooseExplorerJob('mining')
  await wait(`document.querySelectorAll('[data-mining-draft-id]').length > ${draftsBefore}`)
  assert.equal(await mode(), 'mining')
  await renameExplorerRow(`document.querySelector('[data-mining-draft-id][aria-selected="true"]')`, 'West seam')
  await chooseExplorerJob('pathfinding')
  await wait(`document.querySelectorAll('[data-shared-pathfinding-job-id]').length >= 2 &&
    ${pathfindingPanel}?.getClientRects().length`)
  assert.equal(await mode(), 'pathfinding')
  const westSurvey = `document.querySelector('[data-shared-pathfinding-job-id="102"]')`
  await renameExplorerRow(westSurvey, 'West survey')
  await deleteExplorerJob(westSurvey, 'West survey', { cancel: true })
  await clickAtCenter(`${westSurvey}.querySelector('.device-tree-name')`)
  await wait(`${westSurvey} === document.activeElement && ${westSurvey}.getAttribute('aria-selected') === 'true'`)
  await pressDelete()
  await wait(`${deleteJobDialog}?.textContent.includes('West survey')`)
  await clickAtCenter(deleteDialogButton('Cancel'))
  await wait(`!${deleteJobDialog} && ${westSurvey} === document.activeElement`)
  assert.ok(await evaluate(`!modeFixture.requests.some(({method, path}) =>
    method === 'DELETE' && path.endsWith('/exploration/jobs/102'))`))
  await chooseExplorerJob('build')
  const buildDraft = `document.querySelector('[data-build-draft-id][aria-current="true"]')`
  await wait(`${buildDraft} && document.querySelector('[aria-label="Build plan"]')`)
  const westMine = `document.querySelector('[data-mining-draft-id][aria-label="West seam, mining draft"]')`
  await evaluate(`${westSurvey}.click()`)
  await wait(`${pathfindingPanel}?.getClientRects().length &&
    ${westSurvey}.getAttribute('aria-selected') === 'true'`)
  await evaluate(`${buildDraft}.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`)
  await wait(`${buildDraft}.getAttribute('aria-selected') === 'true' &&
    ${westSurvey}.getAttribute('aria-selected') === 'true'`)
  assert.equal(await mode(), 'pathfinding', 'A job range is selected without opening its endpoint')
  await evaluate(`${westMine}.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`)
  await wait(`${westMine}.getAttribute('aria-selected') === 'true' &&
    ${westSurvey}.getAttribute('aria-selected') === 'true' &&
    ${buildDraft}.getAttribute('aria-selected') === 'false'`)
  const surveyCubes = [0, 6].map((x) => ({
    lower: { x, y: 63, z: 3 }, upper: { x: x + 2, y: 65, z: 5 }
  }))
  await evaluate(`(() => {
    const key = 'fixture-pathfinding:' + JSON.stringify(modeFixture.currentScope);
    const jobs = JSON.parse(sessionStorage.getItem(key));
    jobs.find(job => job.id === 102).region = { boxes: ${JSON.stringify(surveyCubes)} };
    sessionStorage.setItem(key, JSON.stringify(jobs));
  })()`)
  await wait(`${regionPreviewSummary}?.textContent === '2 cubes'`)
  assert.equal(await evaluate(`(() => {
    const canvas = ${pathfindingPanel}.querySelector('.pathfinding-preview-terrain');
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    return pixels[3] === 0 && pixels.some((value, i) => i % 4 === 3 && value === 255);
  })()`), true, 'The region preview displays mapped terrain and leaves unknown areas transparent')
  const westSurveyWrites = `modeFixture.requests.filter(r => r.method === 'PATCH' &&
    r.path === '/api/v1/exploration/jobs/102' && 'region' in r.body)`
  await evaluate(`${explorationCube}.click()`)
  await wait(`${westSurveyWrites}.at(-1)?.body.region?.boxes.length === 3 &&
    ${pathfindingPanel}.textContent.includes('Assign a turtle to this job')`)
  assert.deepEqual(await evaluate(`${westSurveyWrites}.at(-1).body.region.boxes.slice(0, 2)`), surveyCubes,
    'Adding a cube keeps the existing server bounds')
  await evaluate(`(() => {
    const canvas = modeFixture.canvasState().gl.domElement;
    canvas.focus();
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true,
      bubbles: true, cancelable: true }));
  })()`)
  await wait(`${westSurveyWrites}.at(-1)?.body.region?.boxes.length === 2 &&
    ${pathfindingPanel}.textContent.includes('Assign a turtle to this job')`)
  await expectFrameJob(westSurvey, [4, 64, 4], 'distance < 30')
  await clickAt(await evaluate(`modeFixture.project(7, 64, 4)`), 'right')
  const splitMenu = `document.querySelector('[role="menu"][aria-label="Pathfinding cube actions"]')`
  await wait(`${splitMenu} && ${deleteJobItem()}`)
  await clickAtCenter(`${splitMenu}.querySelector('[role="menuitem"]')`)
  const detachedSurvey = `document.querySelector('[data-pathfinding-job-id="103"]')`
  await wait(`${detachedSurvey} && ${regionPreviewSummary}?.textContent === '1 cube'`)
  assert.deepEqual(await evaluate(`modeFixture.requests.find(r => r.path.endsWith('/102/split-cube')).body`),
    { cube: surveyCubes[1], expected_boxes: surveyCubes })
  await deleteExplorerJob(detachedSurvey, 'West survey — cube')

  const surveyPoint = await evaluate(`modeFixture.project(1, 64, 4)`)
  const surveyMenu = `document.querySelector('[role="menu"][aria-label="Pathfinding job actions"]')`
  const sceneCanvas = `modeFixture.canvasState().gl.domElement`
  await clickAt(surveyPoint, 'right')
  await wait(`${surveyMenu} && ${deleteJobItem()} && !${deleteJobItem()}.hasAttribute('data-disabled')`)
  await clickAtCenter(deleteJobItem())
  await wait(`${deleteJobDialog}?.textContent.includes('West survey')`)
  await clickAtCenter(deleteDialogButton('Cancel'))
  await wait(`!${deleteJobDialog} && ${sceneCanvas} === document.activeElement`)
  assert.ok(await evaluate(`!modeFixture.requests.some(({method, path}) =>
    method === 'DELETE' && path.endsWith('/exploration/jobs/102'))`))

  await clickAtCenter(fullscreenButton)
  await wait(`document.fullscreenElement === ${viewport}`)
  await evaluate(`${sceneCanvas}.focus()`)
  await pressDelete()
  await wait(`${deleteJobDialog}?.textContent.includes('West survey') && ${viewport}.contains(${deleteJobDialog})`)
  await clickAtCenter(deleteDialogButton('Delete job'))
  await wait(`!${deleteJobDialog} && !${westSurvey} && ${viewport}.contains(document.activeElement)`)
  await clickAtCenter(fullscreenButton)
  await wait(`!document.fullscreenElement`)
  await wait(`!${pathfindingPanel} && ${pathfindingJob}`)
  assert.ok(await evaluate(`modeFixture.requests.some(({method, path}) =>
    method === 'DELETE' && path === '/api/v1/exploration/jobs/102')`))
  const wideDraft = {
    id: 'wide-survey-draft', name: 'Wide survey', painted: [], keep: [], include_unmapped: true,
    shapes: [{
      id: 'slope', block_types: null,
      geometry: {
        kind: 'mesh',
        vertices: [3, 5].flatMap((z) =>
          [[-100_000, 63], [100_000, 63], [100_000, 65]].map(([x, y]) => ({ x, y, z }))),
        faces: [[2, 1, 0], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [2, 0, 3, 5]]
          .map((vertices) => ({ vertices }))
      }
    }]
  }
  await evaluate(`localStorage.setItem('mining-drafts:' +
    JSON.stringify([location.origin, '1', '1', 'minecraft:overworld']) + ':exploration:shared:102',
    ${JSON.stringify(JSON.stringify({ version: 1, drafts: [wideDraft], rememberedId: wideDraft.id }))})`)
  const previousWestSurveyWrites = await evaluate(`${westSurveyWrites}.length`)
  await chooseExplorerJob('pathfinding')
  const restoreLocal = `[...${pathfindingPanel}.querySelectorAll('button')]
    .find(button => button.textContent.trim() === 'Restore local edits')`
  await wait(`${pathfindingPanel}?.getClientRects().length && ${restoreLocal}`)
  assert.equal(await evaluate(`${westSurveyWrites}.length`), previousWestSurveyWrites,
    'Opening a job does not publish older local geometry')
  await evaluate(`${restoreLocal}.click()`)
  await wait(`${westSurveyWrites}.at(-1)?.body.region?.runs &&
    ${pathfindingPanel}.textContent.includes('Assign a turtle to this job')`)
  const wideRuns = await evaluate(`${westSurveyWrites}.at(-1).body.region.runs`)
  assert.equal(wideRuns.length, 4)
  assert.ok(wideRuns[0].max_x - wideRuns[0].min_x + 1 > 65_536)
  await wait(`${regionOverlay} && ${pathfindingPanel}.querySelector('.pathfinding-preview-mask path')?.getAttribute('d')`)
  await deleteExplorerJob(westSurvey, 'Pathfinding job #102')
  await choose('object')
  await evaluate(`${buildDraft}.click()`)
  await wait(`document.querySelector('[aria-label="Build plan"]')`)
  assert.equal(await mode(), 'build')
  await wait(`${buildDraft} && document.querySelector('[aria-label="Build plan"]').innerText.includes('Unassigned')`)
  assert.equal(await evaluate(`${executions}.length`), 0,
    'Adding from Explorer creates drafts without submitting a job')
  const draftId = await evaluate(`${buildDraft}.dataset.buildDraftId`)
  const draftName = await evaluate(`${buildDraft}.querySelector('.device-tree-name').textContent`)
  await deleteExplorerJob(`document.querySelector('[data-build-draft-id="${draftId}"]')`,
    draftName, { label: 'Delete draft' })
  const finishedMine = `document.querySelector('[data-mining-job-id="42"]')`
  const minePolls = `modeFixture.requests.filter(r => r.method === 'GET' && r.path.endsWith('/mining/jobs')).length`
  const previousPolls = await evaluate(minePolls)
  await evaluate(`modeFixture.seedMine.status = 'completed'`)
  await wait(`${minePolls} > ${previousPolls}`)
  await frame()
  await moveJobToFolder(finishedMine, 'Fixture folder')
  await wait(`${finishedMine}?.getAttribute('aria-level') === '3'`)
  await expectFrameJob(finishedMine, [3.5, 63, 0], 'distance < 5')
  await deleteExplorerJob(finishedMine, 'Mine job #42')
  await wait(`modeFixture.deletedMines.has(42)`)

  const terminalTab = `document.querySelector('.turtle-log-panel [role="tab"][aria-controls$="-terminal-panel"]')`
  const logTab = `document.querySelector('.turtle-log-panel [role="tab"][aria-controls$="-logs-panel"]')`
  const commandLine = `document.querySelector('[aria-label="Turtle shell command"]')`
  const terminalOutput = `document.querySelector('[aria-label="Terminal output"]')`
  await wait(`document.querySelector('[data-device-id="8"]')`)
  await evaluate(`document.querySelector('[data-device-id="8"]').click()`)
  await evaluate(`${terminalTab}.click()`)
  await wait(`!${commandLine}.readOnly && document.querySelector('.turtle-log-panel header strong').textContent.includes('#8')`)
  await evaluate(`modeFixture.updateComputer(8, { terminal_ready: false, program_status: 'exploring' })`)
  await wait(`${commandLine}.readOnly && document.body.innerText.includes('Wait until the turtle is idle')`)
  await evaluate(`modeFixture.updateComputer(8, { terminal_ready: true, program_status: 'idle' });
    modeFixture.holdTerminal = true`)
  await wait(`!${commandLine}.readOnly`)
  await evaluate(`${commandLine}.focus()`)
  await command('Input.insertText', { text: 'dir' })
  await wait(`!document.querySelector('.turtle-terminal-command button').disabled`)
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await wait(`modeFixture.finishTerminal && ${commandLine}.readOnly`)
  await evaluate(`${logTab}.click(); modeFixture.finishTerminal()`)
  await wait(`${terminalOutput}.textContent.includes('startup.lua')`)
  assert.equal(await evaluate(`document.querySelector('[aria-label="Device log history"]').textContent.includes('startup.lua')`), false)
  await evaluate(`${terminalTab}.click()`)
  assert.equal(await evaluate(`${terminalOutput}.textContent.includes('> dir')`), true)
  assert.deepEqual(await evaluate(`modeFixture.requests.filter(request => request.path.endsWith('/terminal')).map(
    ({ path, body }) => ({ path, body }))`), [{ path: '/api/v1/computers/8/terminal', body: { command: 'dir' } }])
  await wait(`document.querySelector('[data-device-id="7"]')`)
  await evaluate(`document.querySelector('[data-device-id="7"]').click()`)
  await wait(`!${terminalOutput}.textContent.includes('startup.lua')`)
  await renameExplorerRow(`document.querySelector('[data-device-id="7"]')`, 'Discarded name', true)
  assert.equal(await evaluate(`modeFixture.requests.some(request => request.method === 'PUT' &&
    request.path === '/api/v1/computers/7')`), false)
  await renameExplorerRow(`document.querySelector('[data-device-id="7"]')`, 'West scout')
  assert.equal(await evaluate(`document.querySelector('.turtle-log-panel header strong').textContent.includes('West scout')`), true)

  // Open a full draft, then exercise the shared viewport/sidebar job action.
  await evaluate(`(() => {
    const scope = modeFixture.currentScope
    const key = 'mining-drafts:' + JSON.stringify([location.origin, String(scope.account), String(scope.world), scope.dimension])
    const store = JSON.parse(localStorage.getItem(key) || '{"version":1,"drafts":[]}')
    store.drafts.push({
      id: 'focus-card-smoke', name: 'West Seam', listed: true, include_unmapped: true, painted: [], keep: [],
      shapes: Array.from({ length: 32 }, (_, index) => {
        const point = { x: 3 + index, y: 63, z: 0 }
        return { id: 'focus-' + index, block_types: null, geometry: { kind: 'box', lower: point, upper: point } }
      })
    })
    localStorage.setItem(key, JSON.stringify(store))
  })()`)
  await reload()
  const focusDraft = `document.querySelector('[data-mining-draft-id="focus-card-smoke"]')`
  await wait(focusDraft)
  await evaluate(`${focusDraft}.scrollIntoView({ block: 'nearest' }); ${focusDraft}.click()`)
  const miningPanel = `document.querySelector('.mining-focus-host:not([hidden]) .mining-focus-panel')`
  const panelAction = `${miningPanel}?.querySelector('.mining-focus-primary')`
  const miningAction = `document.querySelector('.viewport-mining-action > button')`
  const details = (title) => `[...${miningPanel}.querySelectorAll('.mining-focus-section h3 > button')]
    .find(button => button.firstElementChild.textContent === ${JSON.stringify(title)})`
  const turtlePicker = `${miningPanel}.querySelector('[aria-label="Turtle to assign"]')`
  await wait(`${panelAction}?.disabled && ${miningAction}?.disabled && ${turtlePicker}`)
  await evaluate(`${turtlePicker}.value = '8'; ${turtlePicker}.dispatchEvent(new Event('change', { bubbles: true }));
    ${turtlePicker}.form.querySelector('button').click()`)
  await wait(`${panelAction}?.textContent.trim() === 'Start mining' && !${panelAction}.disabled`)
  await evaluate(`${details('Deposit point')}.click()`)
  await wait(`${miningPanel}.querySelector('fieldset input[type="checkbox"]')`)
  await evaluate(`${miningPanel}.querySelector('fieldset input[type="checkbox"]').click()`)
  await wait(`${miningPanel}.querySelector('.mining-deposit-axes')`)
  assert.deepEqual(await evaluate(`[...${miningPanel}.querySelectorAll('.mining-deposit-axes dd')].map(axis => Number(axis.textContent))`), [6, 63, 0])
  await evaluate(`${details('Shapes (32)')}.click()`)
  for (const first of [9, 17, 25]) {
    await evaluate(`${miningPanel}.querySelector('[aria-label="Next shapes"]').click()`)
    await wait(`${miningPanel}.querySelector('[aria-label="Select shape ${first}"]')`)
  }
  assert.equal(await evaluate(`${miningPanel}.querySelector('[aria-label="Next shapes"]').disabled`), true)
  assert.equal(await evaluate(`(() => {
    const body = ${miningPanel}.querySelector('.mining-focus-body')
    const top = ${panelAction}.getBoundingClientRect().top
    body.scrollTop = body.scrollHeight
    return body.scrollTop > 0 && ${panelAction}.getBoundingClientRect().top === top
  })()`), true, 'The action stays visible when scrolling a large draft')
  await evaluate(`${deviceTab('Filter blocks')}.click()`)
  await wait(`!${miningPanel} && ${miningAction}?.getAttribute('aria-label') === 'Start mining from the viewport'`)
  await clickAtCenter(fullscreenButton)
  await wait(`document.fullscreenElement === ${viewport} &&
    ${fullscreenButton}.getAttribute('aria-label') === 'Exit viewport fullscreen'`)
  await clickAtCenter(miningAction)
  const miningReview = `${miningPanel}?.querySelector('[aria-label="Review Mine job"]')`
  await wait(`!document.fullscreenElement && ${miningReview} === document.activeElement`)
  assert.equal(await evaluate(`${executions}.length`), 0, 'Start opens review without creating a job')
  await evaluate(`[...${miningReview}.querySelectorAll('button')].find(button => button.textContent === 'Confirm and start').click()`)
  await wait(`${panelAction}?.textContent.trim() === 'Pause' && ${miningAction}?.getAttribute('aria-label') === 'Pause from the viewport' && !${miningAction}.disabled`)
  assert.equal(await evaluate(`${executions}[0].body.computer_id`), 8)
  assert.deepEqual(await evaluate(`${executions}[0].body.deposit_point`), { x: 6, y: 63, z: 0 })
  await clickAtCenter(miningAction)
  await wait(`${panelAction}?.textContent.trim() === 'Resume' && !${panelAction}.disabled && ${miningAction}?.getAttribute('aria-label') === 'Resume from the viewport'`)
  await evaluate(`${panelAction}.click()`)
  await wait(`${panelAction}?.textContent.trim() === 'Pause' && ${miningAction}?.getAttribute('aria-label') === 'Pause from the viewport'`)
  assert.deepEqual(await evaluate(`${executions}.filter(request => request.path.endsWith('/control')).map(request => request.body.action)`),
    ['resume', 'pause', 'resume'])

  assert.deepEqual(errors, [])
  console.log('PASS: viewport modes and dimensions, Explorer jobs, bounded exploration, builds, mining, Overworld clouds, and turtle Terminal')
} finally {
  socket.close()
  await fetch(`${debug}/json/close/${tab.id}`)
}
