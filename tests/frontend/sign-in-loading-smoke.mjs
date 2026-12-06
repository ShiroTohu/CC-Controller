// Real App with delayed terrain, an early device snapshot, and a cached skin fixture.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { WebSocket } = require('ws')
const web = process.env.SMOKE_WEB || 'http://127.0.0.1:15173'
const debug = process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:19222'
const tab = await (await fetch(`${debug}/json/new?about:blank`, { method: 'PUT' })).json()
const socket = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve => socket.on('open', resolve))
const pending = new Map(), errors = []
const skin = readFileSync(new URL('../../frontend/src/renderer/tests/skin-fixture.png', import.meta.url)).toString('base64')
let id = 0
socket.on('message', raw => {
  const event = JSON.parse(raw)
  if (event.method === 'Runtime.exceptionThrown') errors.push(event.params.exceptionDetails.text)
  if (event.method === 'Fetch.requestPaused') void command('Fetch.fulfillRequest', {
    requestId: event.params.requestId, responseCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: 'image/png' }], body: skin
  })
  const entry = pending.get(event.id)
  if (!entry) return
  pending.delete(event.id)
  clearTimeout(entry.timer)
  event.error ? entry.reject(new Error(JSON.stringify(event.error))) : entry.resolve(event.result)
})
function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const current = ++id, timer = setTimeout(() => reject(new Error(`Timeout: ${method}`)), 15000)
    pending.set(current, { resolve, reject, timer })
    socket.send(JSON.stringify({ id: current, method, params }))
  })
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
  return result.result.value
}
const wait = condition => evaluate(`new Promise((resolve,reject)=>{const deadline=performance.now()+10000;function check(){if(${condition})return resolve(true);if(performance.now()>deadline)return reject(new Error('Loading order did not settle: '+document.body.innerText));requestAnimationFrame(check)}check()})`)
try {
  await command('Runtime.enable')
  await command('Fetch.enable', { patterns: [{ urlPattern: '*/api/v1/auth/minecraft-profile/skin*' }] })
  await command('Page.bringToFront')
  await command('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false })
  await command('Page.navigate', { url: `${web}/tests/account.html` })
  await wait(`document.querySelector('#login-controls form')`)
  await evaluate(`(() => {
    window.accountFixture.holdSnapshots=true;
    window.accountFixture.earlyComputers=[{id:501,label:'Early Scout',type:'turtle',x:5,y:63,z:0,direction:'north',online:true,owner_id:1,last_online:new Date().toISOString()}];
    // WorldCamera starts 50 blocks up and out from the first turtle.
    window.accountFixture.mapBlocks=[
      {x:0,y:63,z:0,name:'minecraft:stone'},
      {x:55,y:113,z:50,name:'minecraft:water'},
      {x:51,y:109,z:46,name:'minecraft:oak_slab',state:{type:'bottom',waterlogged:false}},
      {x:51,y:109,z:44,name:'minecraft:torch'},
    ];
    localStorage.removeItem('cc-controller.viewport-appearance.v1:' + location.origin + ':1:1');
    window.accountFixture.profile={uuid:'0123456789abcdef0123456789abcdef',username:'EarlySkin',has_skin:true,show_hat:true,skin_version:'loading-order',updated_at:null};
    const form=document.querySelector('#login-controls form');form.elements.namedItem('username').value='tester';form.elements.namedItem('password').value='fixture-password';form.requestSubmit();
  })()`)
  await wait(`document.querySelector('[data-device-id="501"]')?.textContent.includes('Early Scout')`)
  await wait(`(()=>{const image=document.querySelector('[data-minecraft-profile-trigger] img');return image?.src.includes('/auth/minecraft-profile/skin') && image.complete && image.naturalWidth===64})()`)
  assert.equal(await evaluate(`window.accountFixture.pendingSnapshots.length`), 1)
  assert.ok(await evaluate(`!!document.querySelector('.viewport-loading[data-state="open"]')`), 'Map loading stays visible while devices and the real skin are ready')
  assert.ok(await evaluate(`document.querySelector('.world-footer').textContent.includes('Blocks: 0')`))
  const fly = `document.querySelector('[aria-label="Fly camera"]')`
  await wait(`${fly}?.disabled === false`)
  await evaluate(`${fly}.click()`)
  await wait(`${fly}.getAttribute('aria-pressed') === 'true'`)
  await evaluate(`${fly}.click()`)
  await wait(`${fly}.getAttribute('aria-pressed') === 'false'`)
  const tintedViewport = `document.querySelector('.viewport-scene[data-underwater]')`
  assert.equal(await evaluate(`!!${tintedViewport}`), false, 'No tint until water is mapped')
  await evaluate(`document.querySelector('[data-device-id="501"]').click()`)
  await wait(`document.querySelector('.selected-device-diagnostics').textContent.includes('Early Scout')`)
  await wait(`document.querySelector('.turtle-label')?.disabled===false`)
  await evaluate(`window.accountFixture.holdSnapshots=false;window.accountFixture.pendingSnapshots.splice(0).forEach(snapshot=>snapshot())`)
  await wait(`!document.querySelector('.viewport-loading[data-state="open"]')`)
  assert.equal(await evaluate(`document.querySelector('[data-device-id="501"]').getAttribute('aria-selected')`), 'true', 'Terrain completion preserves early device selection')
  assert.ok(await evaluate(`document.querySelector('[data-minecraft-profile-trigger] img').src.includes('loading-order')`))
  await wait(tintedViewport)
  assert.deepEqual(await evaluate(`(() => {
    const tint = getComputedStyle(${tintedViewport}, '::after');
    return [tint.backgroundColor, tint.pointerEvents];
  })()`), ['rgba(10, 88, 184, 0.46)', 'none'])

  const zoom = async (dy) => {
    const {x, y} = await evaluate(`(() => {
      const r = document.querySelector('.viewport-scene canvas').getBoundingClientRect();
      return {x: r.left + r.width / 2, y: r.top + r.height / 2};
    })()`)
    await command('Input.dispatchMouseEvent', {type:'mousePressed', x, y, button:'middle', buttons:4, clickCount:1, modifiers:2})
    await command('Input.dispatchMouseEvent', {type:'mouseMoved', x, y:y+dy, button:'middle', buttons:4, modifiers:2})
    await command('Input.dispatchMouseEvent', {type:'mouseReleased', x, y:y+dy, button:'middle', clickCount:1, modifiers:2})
  }
  await zoom(70)
  await wait(`!${tintedViewport}`)
  await zoom(-70)
  await wait(tintedViewport)

  await evaluate(`document.querySelector('button[aria-label="World settings"]').click()`)
  const underwaterToggle = `[...document.querySelectorAll('.world-lighting-checkbox')].find(label =>
    label.textContent.trim() === 'Underwater tint')?.querySelector('input')`
  await wait(`${underwaterToggle}?.checked`)
  await evaluate(`${underwaterToggle}.click()`)
  await wait(`!${tintedViewport}`)
  const savedTint = `JSON.parse(localStorage.getItem('cc-controller.viewport-appearance.v1:' + location.origin + ':1:1')).underwaterTint`
  assert.equal(await evaluate(savedTint), false, 'World settings remember the disabled tint')
  await evaluate(`${underwaterToggle}.click()`)
  await wait(tintedViewport)

  const blockLightToggle = `[...document.querySelectorAll('.world-lighting-checkbox')].find(label =>
    label.textContent.trim() === 'Block light')?.querySelector('input')`
  await wait(`${blockLightToggle}?.checked`)
  await evaluate(`${blockLightToggle}.click()`)
  const savedBlockLight = `JSON.parse(localStorage.getItem('cc-controller.viewport-appearance.v1:' + location.origin + ':1:1')).lightingEffects.blockLight`
  assert.equal(await evaluate(savedBlockLight), false, 'World settings remember disabled block light')
  await evaluate(`${blockLightToggle}.click()`)
  assert.equal(await evaluate(savedBlockLight), true, 'Block light can be re-enabled')
  const wind = `[...document.querySelectorAll('.world-settings label')].find(label =>
    label.textContent.trim() === 'Animate leaves in the wind')?.querySelector('input')`
  await wait(`${wind}?.checked === false`)
  await evaluate(`${wind}.click()`)
  await wait(`JSON.parse(localStorage.getItem('cc-controller.viewport-appearance.v1:' + location.origin + ':1:1')).animateLeaves === true`)

  await evaluate(`document.querySelector('button[aria-label="World settings"]').click()`)
  const center = await evaluate(`(() => {
    const r = document.querySelector('.viewport-scene canvas').getBoundingClientRect();
    return {x: r.left + r.width / 2, y: r.top + r.height / 2};
  })()`)
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...center })
  const label = `document.querySelector('.block-tooltip:not([hidden])')`
  await wait(`${label}?.textContent.includes('type=bottom')`)
  await evaluate(`window.accountFixture.latestSocket.onmessage({ data: JSON.stringify({
    message: 'block', data: {x:51,y:109,z:46,name:'minecraft:oak_slab',direction:null,state:{type:'top',waterlogged:false}}
  }) })`)
  await wait(`${label}?.textContent.includes('type=top')`)

  await evaluate(`${fly}.click()`)
  await wait(`${fly}.getAttribute('aria-pressed') === 'true'`)
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'w', code: 'KeyW' })
  await wait(`!${tintedViewport}`)
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'w', code: 'KeyW' })
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' })
  await wait(`${fly}.getAttribute('aria-pressed') === 'false'`)

  await evaluate(`document.querySelector('[data-minecraft-profile-trigger]').click()`)
  await wait(`document.querySelector('.minecraft-profile-account-actions button')`)
  await evaluate(`document.querySelector('.minecraft-profile-account-actions button').click()`)
  await wait(`document.querySelector('.signed-out-workspace')`)
  assert.equal(await evaluate(`!!document.querySelector('[data-device-id="501"]') || !!document.querySelector('[data-minecraft-profile-trigger]')`), false, 'Logout clears early device/profile state')
  assert.deepEqual(errors, [])
  console.log('Sign-in loading, underwater tint, block-light toggle and inspected block state passed')
} finally {
  socket.close()
  await fetch(`${debug}/json/close/${tab.id}`)
}
