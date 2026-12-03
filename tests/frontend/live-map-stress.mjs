// Frontend-only test. Start Vite on 15173 and Chromium debugging on 19222.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { WebSocket } = require('ws')
const web = process.env.SMOKE_WEB || 'http://127.0.0.1:15173'
const debug = process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:19222'
const tab = await (await fetch(`${debug}/json/new?about:blank`, {method:'PUT'})).json()
const socket = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve => socket.on('open', resolve))
const pending = new Map()
const errors = []
let id = 0
socket.on('message', raw => {
  const event = JSON.parse(raw)
  if (event.method === 'Runtime.exceptionThrown') errors.push(event.params.exceptionDetails.text)
  const request = pending.get(event.id)
  if (!request) return
  pending.delete(event.id)
  clearTimeout(request.timer)
  event.error ? request.reject(new Error(JSON.stringify(event.error))) : request.resolve(event.result)
})
function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const current = ++id
    const timer = setTimeout(() => reject(new Error(`Timeout ${method}`)), 30000)
    pending.set(current, {resolve, reject, timer})
    socket.send(JSON.stringify({id:current, method, params}))
  })
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true})
  assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
  return result.result.value
}
try {
  await command('Runtime.enable')
  await command('Emulation.setDeviceMetricsOverride', {width:640,height:480,deviceScaleFactor:1,mobile:false})
  await command('Page.navigate', {url:`${web}/tests/live-map.html`})
  await evaluate(`new Promise((resolve,reject) => {
    const deadline=performance.now()+20000;
    function check() { if(document.querySelector('#test-status')?.dataset.blocks==='50000' && window.testScene?.children.length) return resolve(true);
      if(performance.now()>deadline) return reject(new Error('Fixture not ready')); requestAnimationFrame(check); } check();
  })`)
  const result = await evaluate(`new Promise(resolve => {
    const meshes = new Map(); window.testScene.traverse(o => {if(o.userData.terrainChunk) meshes.set(o.uuid, o.geometry)});
    const vertices=[...meshes.values()].reduce((sum,g) => sum+g.getAttribute('position').count,0);
    let batches=0, frames=0, maxFrameGap=0, previous=performance.now();
    let active=true;
    function frame(now) {if(!active)return;frames++;maxFrameGap=Math.max(maxFrameGap, now-previous);previous=now;requestAnimationFrame(frame)}
    requestAnimationFrame(frame);
    const timer=setInterval(() => {
      batches++;
      for(let i=0;i<250;i++) window.testSocket.sendEvent({message:'block',data:{x:i%16,y:62,z:0,name:batches%2?'dirt':'stone',direction:null}});
    },100);
    setTimeout(() => { clearInterval(timer); active=false;
      let retained=0; window.testScene.traverse(o => {if(o.userData.terrainChunk && meshes.get(o.uuid)===o.geometry) retained++});
      resolve({batches,frames,maxFrameGap,retained,vertices,initialMeshes:meshes.size,blocks:document.querySelector('#test-status').dataset.blocks});
    },4000);
  })`)
  // Headless software WebGL is slow; assert progress, not a hardware-specific FPS.
  assert.ok(result.batches >= 5, JSON.stringify(result))
  assert.ok(result.frames >= 10, JSON.stringify(result))
  assert.ok(result.maxFrameGap < 2000, JSON.stringify(result))
  assert.ok(result.retained >= result.initialMeshes - 7, JSON.stringify(result))
  assert.equal(result.blocks, '50000')
  assert.ok(result.vertices < 50000 * 24 / 10, JSON.stringify(result))
  // Overflow must reconnect for a snapshot rather than accumulating a stale queue.
  await evaluate(`window.testOverloadedSocket=window.testSocket; for(let i=0;i<5000;i++) window.testSocket.sendEvent({message:'block',data:{x:0,y:62,z:0,name:'stone'}}); true`)
  assert.ok((await evaluate('window.testCloses')).includes(4000))
  await evaluate(`new Promise((resolve,reject) => {
    const deadline=performance.now()+10000;
    function check() { if(window.testSocket!==window.testOverloadedSocket && document.querySelector('#test-status')?.dataset.status==='live') return resolve(true);
      if(performance.now()>deadline) return reject(new Error('Backlog did not resync')); requestAnimationFrame(check); } check();
  })`)
  const privacy = await evaluate(`new Promise(resolve => {
    window.testSocket.sendEvent({message:'block',data:{x:999999,y:62,z:0,name:'stone'}});
    window.testSocket.close(4401);
    // A message queued by the old connection must not restore data after auth reset.
    window.testSocket.sendEvent({message:'block',data:{x:999999,y:62,z:0,name:'stone'}});
    setTimeout(() => resolve(document.querySelector('#test-status').dataset.blocks),250);
  })`)
  assert.equal(privacy, '0')
  const loaded = new Promise((resolve) => {
    function onMessage(raw) {
      if (JSON.parse(raw).method !== 'Page.loadEventFired') return
      socket.off('message', onMessage)
      resolve()
    }
    socket.on('message', onMessage)
  })
  await command('Page.enable')
  await command('Page.navigate', { url: `${web}/tests/live-map.html?versioned` })
  await loaded
  const versioned = await evaluate(`new Promise((resolve, reject) => {
    const deadline = performance.now() + 10000
    let nearby
    let nearbyCells
    function check() {
      const meshes = window.testScene?.children.filter(object => object.userData.terrainChunk) ?? []
      const near = meshes.find(object => object.userData.blocks[0].x < 16)
      const far = meshes.find(object => object.userData.blocks[0].x >= 320)
      if (!nearby && near && window.releaseDistantChunk) {
        nearby = near.geometry
        nearbyCells = window.testBlockIndex.chunks.get('0,3,0')
        window.releaseDistantChunk()
      }
      if (nearby && far) return resolve({
        retained: near?.geometry === nearby,
        indexed: window.testBlockIndex.chunks.get('0,3,0') === nearbyCells
      })
      if (performance.now() > deadline) return reject(new Error('Versioned terrain did not load'))
      requestAnimationFrame(check)
    }
    check()
  })`)
  assert.deepEqual(versioned, { retained: true, indexed: true }, 'Distant terrain must reuse nearby chunk data and geometry')
  assert.deepEqual(errors, [])
  console.log('Live map browser stress passed:', JSON.stringify(result))
} finally {
  socket.close()
  await fetch(`${debug}/json/close/${tab.id}`)
}
