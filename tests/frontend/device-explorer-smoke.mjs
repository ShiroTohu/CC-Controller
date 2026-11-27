// Frontend-only fixture: Vite on 15173, Chromium debugging on 19222. No API required.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { WebSocket } = require('ws')
const web = process.env.SMOKE_WEB || 'http://127.0.0.1:15173'
const debug = process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:19222'
const tab = await (await fetch(`${debug}/json/new?about:blank`,{method:'PUT'})).json()
const socket = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve => socket.on('open',resolve))
const pending = new Map(), errors = []
let id=0
socket.on('message',raw => {
  const event=JSON.parse(raw)
  if(event.method==='Runtime.exceptionThrown') errors.push(event.params.exceptionDetails.text)
  const entry=pending.get(event.id)
  if(!entry)return
  pending.delete(event.id);clearTimeout(entry.timer)
  event.error ? entry.reject(new Error(JSON.stringify(event.error))) : entry.resolve(event.result)
})
function command(method,params={}) {
  return new Promise((resolve,reject) => {
    const current=++id,timer=setTimeout(() => reject(new Error(`Timeout ${method}`)),15000)
    pending.set(current,{resolve,reject,timer});socket.send(JSON.stringify({id:current,method,params}))
  })
}
async function evaluate(expression) {
  const result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
  assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails))
  return result.result.value
}
async function act(expression) {
  await evaluate(`${expression}; new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`)
}
const details = () => evaluate(`document.querySelector('.selected-device-diagnostics').innerText`)
const selected = () => evaluate(`document.querySelector('[data-device-id][aria-selected="true"]')?.dataset.deviceId || null`)
async function key(key) {
  const native = key==='Enter' ? {windowsVirtualKeyCode:13,code:'Enter'} : key===' ' ? {windowsVirtualKeyCode:32,code:'Space'} : {}
  await command('Input.dispatchKeyEvent',{type:'keyDown',key,...native})
  await command('Input.dispatchKeyEvent',{type:'keyUp',key,...native})
  await act('true')
}
try {
  await command('Runtime.enable')
  await command('Emulation.setDeviceMetricsOverride',{width:1200,height:800,deviceScaleFactor:1,mobile:false})
  await command('Page.navigate',{url:`${web}/tests/devices.html`})
  await evaluate(`new Promise((resolve,reject) => {
    const deadline=performance.now()+10000;
    function check() {if(document.querySelectorAll('[data-device-id]').length===3) return resolve(true);
      if(performance.now()>deadline)return reject(new Error('Device tree did not mount'));requestAnimationFrame(check)}check();
  })`)
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-device-id]')].map(el => el.dataset.deviceId)`),['2','7','11'])
  assert.match(await details(),/Select a device/)
  assert.equal(await evaluate(`document.querySelector('[data-device-id="11"]').title`),'Turtle #11')
  assert.match(await evaluate(`document.querySelector('[data-device-id="11"]').innerText`),/Offline/)
  await act(`document.querySelector('[data-device-id="7"]').click()`)
  assert.match(await details(),/Base terminal/)
  assert.match(await details(),/Computer/)
  assert.equal(await evaluate(`!!document.querySelector('.selected-device-diagnostics button[aria-label^="Focus"]')`),false)
  assert.match(await evaluate(`document.querySelector('.turtle-log-panel').innerText`),/Computer log/)
  assert.doesNotMatch(await evaluate(`document.querySelector('.turtle-log-panel').innerText`),/Scout log/)
  await act(`[...document.querySelectorAll('.turtle-log-panel button')].find(button => button.textContent==='All devices').click()`)
  assert.equal(await selected(),null)
  assert.match(await details(),/Select a device/)
  assert.match(await evaluate(`document.querySelector('.turtle-log-panel').innerText`),/Scout log/)
  assert.match(await evaluate(`document.querySelector('.turtle-log-panel').innerText`),/Computer log/)
  await act(`document.querySelector('[data-device-root]').focus()`)
  await key('ArrowDown'); assert.equal(await selected(),'2')
  assert.match(await details(),/Planner: running/)
  await act(`document.querySelector('.selected-device-diagnostics button[aria-label^="Focus"]').click()`)
  assert.equal(await evaluate('window.focusedDevice'),2)
  await act(`document.querySelector('[data-device-id="2"]').focus()`)
  await key('ArrowDown'); assert.equal(await selected(),'7')
  await act(`document.querySelector('[data-device-id="11"]').focus()`)
  await key('Enter'); assert.equal(await selected(),'11')
  await act(`document.querySelector('[data-device-id="7"]').focus()`)
  await key(' '); assert.equal(await selected(),'7')
  assert.equal(await evaluate(`document.querySelectorAll('[role="tree"] [tabindex="0"]').length`),1)
  await key('End'); assert.equal(await selected(),'11')
  await key('Home'); await key('ArrowLeft')
  assert.equal(await evaluate(`document.querySelector('[data-device-root]').getAttribute('aria-expanded')`),'false')
  assert.equal(await evaluate(`document.querySelectorAll('[data-device-id]').length`),0)
  await key('ArrowRight'); await key('ArrowRight'); assert.equal(await selected(),'2')
  await act(`window.deviceFixture.setComputers(window.deviceFixture.initial.map(c => c.id===2 ? {...c,x:20,direction:'west'} : c))`)
  assert.match(await details(),/20, 63, 2/)
  assert.match(await details(),/west/)
  await act(`window.deviceFixture.setStatus('reconnecting')`)
  assert.ok((await evaluate(`[...document.querySelectorAll('.device-connection')].map(el => el.textContent)`)).every(status => status==='Unknown'))
  assert.match(await details(),/Unknown/)
  await act(`window.deviceFixture.setStatus('live'); document.querySelector('[data-device-id="7"]').click()`)
  await act(`document.querySelector('#select-on-map').click()`)
  assert.equal(await selected(),'2')
  const layout=await evaluate(`(() => {const tree=document.querySelector('.device-tree').getBoundingClientRect(), details=document.querySelector('.selected-device-diagnostics').getBoundingClientRect();return {below:details.top>=tree.bottom,overflow:getComputedStyle(document.querySelector('.device-tree')).overflowY}})()`)
  assert.equal(layout.below,true);assert.equal(layout.overflow,'auto')
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:700,deviceScaleFactor:1,mobile:false})
  await act('true')
  assert.ok(await evaluate(`document.documentElement.scrollWidth<=390`))
  await act(`window.deviceFixture.setComputers(window.deviceFixture.initial.filter(c => c.id!==2))`)
  assert.match(await details(),/no longer available/)
  assert.doesNotMatch(await details(),/20, 63, 2/)
  await act(`window.deviceFixture.setComputers([]);window.deviceFixture.onSelect(null)`)
  assert.match(await evaluate(`document.querySelector('.device-tree').innerText`),/No devices registered/)
  await act(`document.querySelector('[data-device-root]').focus()`)
  await key('End');await key('ArrowDown')
  assert.equal(await selected(),null)
  await command('Emulation.setDeviceMetricsOverride',{width:1200,height:800,deviceScaleFactor:1,mobile:false})
  await act(`window.deviceFixture.setComputers(Array.from({length:100},(_,i) => ({...window.deviceFixture.initial[0],id:100+i,label:'Computer '+i})))`)
  await act(`document.querySelector('[data-device-root]').focus()`)
  await key('End')
  assert.equal(await selected(),'199')
  assert.match(await details(),/Computer 99/)
  assert.ok(await evaluate(`(() => {const tree=document.querySelector('.device-tree');return tree.scrollHeight>tree.clientHeight && tree.scrollTop>0})()`))
  assert.deepEqual(errors,[])
  console.log('Device explorer browser check passed: turtles/computers, selection, diagnostics, focus, logs, keyboard tree, live updates, offline/empty states and mobile layout')
} finally {socket.close();await fetch(`${debug}/json/close/${tab.id}`)}
