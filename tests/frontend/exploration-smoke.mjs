// Starts only an isolated local fixture and a disposable browser. No API or live app.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdirSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createServer as createHTTPServer } from 'node:http'
const frontend = resolve('frontend')
const require = createRequire(resolve(frontend, 'package.json'))
const { createServer } = await import(pathToFileURL(require.resolve('vite')))
const react = (await import(pathToFileURL(require.resolve('@vitejs/plugin-react')))).default
const { WebSocket } = require('ws')
const output = resolve(frontend, 'out/exploration-probe')
mkdirSync(output, { recursive: true })
const server = await createServer({
  configFile: false, root: resolve(frontend, 'src/renderer'),
  cacheDir: resolve(output, 'vite'), plugins: [react()],
  server: { middlewareMode: true, hmr: false }
})
const http = createHTTPServer(server.middlewares)
let browser, socket
try {
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve))
  const web = `http://127.0.0.1:${http.address().port}/`
  browser = spawn('chromium', [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader',
    '--disable-background-networking',
    '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
    `--user-data-dir=${resolve(output, 'browser')}`, 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  const debuggerURL = await new Promise((resolve, reject) => {
    let text = ''
    const timer = setTimeout(() => reject(new Error('Browser startup timeout')), 20000)
    browser.once('error', reject)
    browser.stderr.on('data', (data) => {
      text += data.toString()
      const match = text.match(/DevTools listening on (ws:\/\/[^\s]+)/)
      if (match) { clearTimeout(timer); resolve(match[1]) }
    })
  })
  const origin = new URL(debuggerURL)
  const tab = await (await fetch(`http://${origin.host}/json/new?about:blank`, { method: 'PUT' })).json()
  socket = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((resolve) => socket.once('open', resolve))
  let id = 0
  const pending = new Map(), errors = []
  socket.on('message', (raw) => {
    const event = JSON.parse(raw)
    if (event.method === 'Runtime.exceptionThrown') errors.push(event.params.exceptionDetails.text)
    const entry = pending.get(event.id)
    if (!entry) return
    pending.delete(event.id); clearTimeout(entry.timer)
    event.error ? entry.reject(new Error(JSON.stringify(event.error))) : entry.resolve(event.result)
  })
  const command = (method, params = {}) => new Promise((resolve, reject) => {
    const current = ++id
    const timer = setTimeout(() => reject(new Error(`Timeout: ${method} ${params.expression?.slice(0, 180) ?? ''}; errors: ${errors.join('; ')}`)), 20000)
    pending.set(current, { resolve, reject, timer })
    socket.send(JSON.stringify({ id: current, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const wait = (expression) => evaluate(`new Promise((resolve,reject)=>{
    const until=performance.now()+12000;function check(){
      if(${expression})return resolve(true);
      if(performance.now()>until)return reject(new Error(document.body.innerText));
      setTimeout(check,25)}check()})`)
  const button = (label) => `[...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label') || b.textContent.trim())===${JSON.stringify(label)})`
  const click = async (label) => {
    await wait(`!!${button(label)} && !${button(label)}.disabled`)
    assert.equal(await evaluate(`!!${button(label)} && !${button(label)}.disabled`), true, label)
    await evaluate(`${button(label)}.click();new Promise(resolve=>setTimeout(resolve,40))`)
  }
  const clickAt = async (point) => {
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 })
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 })
  }
  const pressShortcut = (key, code, modifiers = 0) => evaluate(`(() => {
    const canvas = document.querySelector('canvas');
    canvas.focus();
    return !canvas.dispatchEvent(new KeyboardEvent('keydown', {
      key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, ctrlKey: ${!!(modifiers & 2)},
      shiftKey: ${!!(modifiers & 8)}, bubbles: true, cancelable: true
    }));
  })()`)
  await command('Runtime.enable')
  await command('Page.enable')
  await command('Page.bringToFront')
  await command('Emulation.setDeviceMetricsOverride', { width: 1100, height: 850, deviceScaleFactor: 1, mobile: false })
  await command('Page.navigate', { url: `${web}tests/exploration.html` })
  await wait(`document.querySelector('[aria-label="Exploration region"]') && document.body.innerText.includes('Apply a region before starting')`)
  await wait(`${button('Add cube')} && ${button('Cube Select')} && ${button('Face Select')}`)
  const rail = `document.querySelector('.viewport-icon-menu-left')`
  const panel = `document.querySelector('.selected-device-diagnostics [aria-label="Exploration region"]')`
  for (const label of ['Add cube', 'Move', 'Scale', 'Extrude face', 'Loop Cut', 'Duplicate',
    'Chunk Select', 'Fill Mode', 'Pause exploration', 'Apply region', 'Start / resume', 'Remove applied bounds']) {
    assert.equal(await evaluate(`${rail}.contains(${button(label)}) &&
      ${button(label)}.getBoundingClientRect().left === ${button('Add cube')}.getBoundingClientRect().left`), true, label)
  }
  for (const label of ['Undo', 'Redo', 'Delete shape']) {
    assert.equal(await evaluate(`!!${button(label)}`), false, label)
  }
  assert.equal(await evaluate(`${button('Cube Select')}.parentElement === ${button('Face Select')}.parentElement &&
    ${button('Cube Select')}.closest('.viewport-mode-row')?.contains(${button('Pathfinding Mode')})`), true)
  assert.equal(await evaluate(`${button('Cube Select')}.dataset.state`), 'on')
  assert.equal(await evaluate(`!!${panel} && !${panel}.closest('.viewport-scene') && !${panel}.querySelector('button')`), true)
  const addPoint = await evaluate(`(()=>{const r=${button('Add cube')}.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await clickAt(addPoint)
  await wait(`document.querySelector('[aria-label="lower X"]') && !${button('Apply region')}.disabled`)
  assert.equal(await evaluate(`document.body.innerText.includes('selected cells')`), true)
  assert.equal(await evaluate(`!${button('Scale')}.disabled && !${button('Loop Cut')}.disabled`), true)
  await click('Face Select')
  assert.equal(await evaluate(`${button('Face Select')}.dataset.state === 'on' && ${button('Scale')}.disabled &&
    ${button('Extrude face')}.disabled`), true)
  const face = await evaluate(`(() => {
    const {left, top, width, height} = document.querySelector('canvas').getBoundingClientRect();
    return {x:left+width/2, y:top+height/2};
  })()`)
  await clickAt(face)
  await wait(`!${button('Extrude face')}.disabled`)
  await click('Extrude face')
  await wait(`document.querySelector('canvas').getAttribute('data-mining-gesture')==='extrude'`)
  assert.equal(await pressShortcut('Escape', 'Escape'), true)
  await click('Cube Select')
  assert.equal(await evaluate(`!${button('Scale')}.disabled && ${button('Extrude face')}.disabled`), true)
  assert.equal(await pressShortcut('2', 'Digit2'), true)
  await wait(`${button('Face Select')}.dataset.state === 'on'`)
  assert.equal(await pressShortcut('1', 'Digit1'), true)
  await wait(`${button('Cube Select')}.dataset.state === 'on'`)
  await click('Scale')
  await wait(`document.querySelector('canvas').getAttribute('data-mining-gesture')==='scale-shape'`)
  assert.equal(await pressShortcut('Escape', 'Escape'), true)
  await wait(`!document.querySelector('canvas').hasAttribute('data-mining-gesture')`)
  await click('Loop Cut')
  await wait(`document.querySelector('canvas').getAttribute('data-mining-gesture')==='cut'`)
  assert.equal(await pressShortcut('Escape', 'Escape'), true)
  await wait(`!document.querySelector('canvas').hasAttribute('data-mining-gesture')`)
  assert.equal(await pressShortcut('R', 'KeyR', 10), true)
  await wait(`document.querySelector('canvas').getAttribute('data-mining-gesture')==='cut'`)
  assert.equal(await pressShortcut('Escape', 'Escape'), true)
  await wait(`!document.querySelector('canvas').hasAttribute('data-mining-gesture')`)
  assert.equal(await evaluate(`document.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',code:'Tab',ctrlKey:true,bubbles:true,cancelable:true}))`), true,
    'Exploration leaves Ctrl+Tab available for the radial mode owner')
  const upperX = `${panel}.querySelector('[aria-label="upper X"]')`
  const newUpperX = await evaluate(`${upperX}.valueAsNumber + 1`)
  await evaluate(`(() => {
    const input = ${upperX};
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '${newUpperX}');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  await click('Apply region')
  await wait(`window.appliedRegion && document.body.innerText.includes('Region applied.')`)
  assert.equal(await evaluate(`Math.max(...window.appliedRegion.runs.map(r => r.max_x))`), newUpperX)
  await click('Chunk Select')
  assert.equal(await evaluate(`${button('Chunk Select')}.getAttribute('aria-pressed')`), 'true')
  const addChunks = button('Add Chunks as Shapes')
  const clearChunks = button('Clear chunk preview')
  await wait(`${addChunks}?.disabled && ${clearChunks}?.disabled`)
  await clickAt(face)
  await wait(`${rail}.contains(${addChunks}) && !${addChunks}.disabled`)
  assert.equal(await evaluate(`(() => {
    const colors = [];
    explorationScene.getObjectByName('Chunk preview').traverse(object => {
      const color = object.material?.uniforms?.ink?.value || object.material?.color;
      if (color) colors.push(color.getHexString());
    });
    return colors.length >= 4 && colors.every(color => color === 'f2cf54');
  })()`), true, 'Pathfinding chunk fill and outlines are yellow')
  await click('Clear chunk preview')
  await wait(`${addChunks}.disabled`)
  await clickAt(face)
  await click('Add Chunks as Shapes')
  await wait(`!${addChunks} && ${button('Chunk Select')}.getAttribute('aria-pressed') === 'false'`)
  assert.equal(await pressShortcut('z', 'KeyZ', 2), true)
  await wait(`!${button('Apply region')}.disabled`)
  await click('Fill Mode')
  assert.equal(await evaluate(`${rail}.contains(${button('Select enclosed gap')})`), true)
  await clickAt(face)
  await wait(`${panel}.querySelector('[aria-label="Seed Y"]').valueAsNumber === 64`)
  await click('Select enclosed gap')
  await wait(`document.body.innerText.includes('Fill preview')`)
  assert.equal(await evaluate(`${rail}.contains(${button('Use cube region')})`), true)
  await click('Apply region')
  await wait(`window.appliedRegion.runs[0].min_x === 10`)
  assert.deepEqual(await evaluate('window.appliedRegion'), { runs: [{ y: 63, z: 0, min_x: 10, max_x: 10 }] })
  await evaluate('window.openGap=true')
  await click('Select enclosed gap')
  await wait(`document.body.innerText.includes('Gap is not enclosed')`)
  assert.equal(await evaluate(`document.body.innerText.includes('Fill preview')`), false)
  assert.equal(await evaluate(`${button('Apply region')}.disabled`), true)
  await click('Pause exploration')
  await wait(`window.requests.some(r=>r.body?.action==='pause')`)
  await click('Start / resume')
  await wait(`window.requests.some(r=>r.body?.action==='start')`)
  await click('Remove applied bounds')
  await wait(`window.appliedRegion===null && document.body.innerText.includes('Region removed.')`)
  assert.equal(await evaluate(`${button('Start / resume')}.disabled`), true)
  await click('Pathfinding Mode')
  await wait(`!document.querySelector('[aria-label="Exploration region"]') && !${button('Face Select')} && !${button('Add cube')}`)
  await click('Object Mode')
  await wait(`document.querySelector('[aria-label="Exploration region"]') && document.querySelector('[aria-label="lower X"]')`)
  await command('Emulation.setDeviceMetricsOverride', { width: 660, height: 620, deviceScaleFactor: 1, mobile: false })
  await wait(`${panel}.getBoundingClientRect().left >= document.querySelector('canvas').getBoundingClientRect().right`)
  for (const label of ['Cube Select', 'Face Select']) {
    assert.equal(await evaluate(`(() => {
      const b = ${button(label)}, r = b.getBoundingClientRect();
      return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })()`), true, `${label} is reachable in the narrow viewport`)
  }
  assert.deepEqual(errors, [])
  console.log('Exploration browser fixture passed: viewport tools, cube/face picking, Scale and Loop Cut, Ctrl+Tab seam, chunk and Fill tools, program controls, and draft restoration.')
} finally {
  socket?.close()
  browser?.kill('SIGTERM')
  await server.close()
  await new Promise((resolve) => http.close(resolve))
}
