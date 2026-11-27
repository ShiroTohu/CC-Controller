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
let onLoad
socket.on('message',raw => {
  const event=JSON.parse(raw)
  if(event.method==='Page.loadEventFired' && onLoad) {onLoad();onLoad=undefined}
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
const split = () => evaluate(`(() => {const body=document.querySelector('.device-panel-body').getBoundingClientRect(),pane=document.querySelector('.device-explorer-pane').getBoundingClientRect();return {height:pane.height,available:body.height-6,ratio:pane.height/(body.height-6)}})()`)
async function waitFor(condition) {
  await evaluate(`new Promise((resolve,reject) => {
    const deadline=performance.now()+10000;
    function check() {if(${condition})return resolve(true);if(performance.now()>deadline)return reject(new Error('Expected UI state did not settle'));requestAnimationFrame(check)}check();
  })`)
}
const pauseForPreview = () => evaluate(`new Promise(resolve => setTimeout(resolve,1100))`)
async function key(key) {
  const native = key==='Enter' ? {windowsVirtualKeyCode:13,code:'Enter'} : key===' ' ? {windowsVirtualKeyCode:32,code:'Space'} : {}
  await command('Input.dispatchKeyEvent',{type:'keyDown',key,...native})
  await command('Input.dispatchKeyEvent',{type:'keyUp',key,...native})
  await act('true')
}
try {
  await command('Runtime.enable')
  await command('Page.enable')
  await command('Page.bringToFront')
  await command('Emulation.setDeviceMetricsOverride',{width:1200,height:800,deviceScaleFactor:1,mobile:false})
  await command('Page.navigate',{url:`${web}/tests/devices.html`})
  await evaluate(`new Promise((resolve,reject) => {
    const deadline=performance.now()+10000;
    function check() {if(document.querySelectorAll('[data-device-id]').length===3) return resolve(true);
      if(performance.now()>deadline)return reject(new Error('Device tree did not mount'));requestAnimationFrame(check)}check();
  })`)
  await act(`document.querySelector('.device-details-resizer').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))`)
  const initialSplit=await split()
  assert.ok(Math.abs(initialSplit.ratio-.25)<.002)
  const handle=await evaluate(`(() => {const r=document.querySelector('.device-details-resizer').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',...handle})
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...handle,button:'left',clickCount:1})
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:handle.x,y:handle.y+80,button:'left',buttons:1})
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:handle.x,y:handle.y+80,button:'left',clickCount:1})
  await act('true')
  assert.ok(Math.abs((await split()).height-initialSplit.height-80)<1)
  await key('ArrowUp')
  assert.ok(Math.abs((await split()).height-initialSplit.height-70)<1)
  const preferred=await evaluate(`JSON.parse(localStorage.getItem('cc-device-explorer-split-v1'))`)
  const reloaded=new Promise(resolve => {onLoad=resolve})
  await command('Page.reload')
  await reloaded
  await evaluate(`new Promise((resolve,reject) => {
    const deadline=performance.now()+10000;
    function check() {if(document.querySelectorAll('[data-device-id]').length===3) return resolve(true);
      if(performance.now()>deadline)return reject(new Error('Device tree did not reload'));requestAnimationFrame(check)}check();
  })`)
  await act('true')
  assert.ok(Math.abs((await split()).ratio-preferred)<.002)
  await act(`document.querySelector('.device-details-resizer').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`)
  assert.ok(Math.abs((await split()).ratio-.25)<.002)
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-device-id]')].map(el => el.dataset.deviceId)`),['2','7','11'])
  assert.match(await details(),/Select a device/)
  assert.equal(await evaluate(`document.querySelector('[data-device-id="11"]').title`),'Turtle #11 — Double-click to focus')
  assert.match(await evaluate(`document.querySelector('[data-device-id="11"]').innerText`),/Offline/)
  await act(`document.querySelector('[data-device-id="7"]').click()`)
  assert.match(await details(),/Base terminal/)
  assert.match(await details(),/Computer/)
  assert.equal(await evaluate(`!!document.querySelector('.selected-device-diagnostics button[aria-label^="Focus"]')`),false)
  assert.equal(await evaluate(`!!document.querySelector('.turtle-preview')`),false)
  assert.doesNotMatch(await details(),/Time left/)
  await act(`document.querySelector('[data-device-id="7"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`)
  assert.equal(await evaluate('window.focusedDevice || null'),null)
  assert.match(await evaluate(`document.querySelector('.turtle-log-panel').innerText`),/Computer log/)
  assert.doesNotMatch(await evaluate(`document.querySelector('.turtle-log-panel').innerText`),/Scout log/)
  await act(`[...document.querySelectorAll('.turtle-log-panel button')].find(button => button.textContent==='All devices').click()`)
  assert.equal(await selected(),null)
  assert.match(await details(),/Select a device/)
  assert.match(await evaluate(`document.querySelector('.turtle-log-panel').innerText`),/Scout log/)
  assert.match(await evaluate(`document.querySelector('.turtle-log-panel').innerText`),/Computer log/)
  await act(`document.querySelector('[data-device-root]').focus()`)
  await key('ArrowDown'); assert.equal(await selected(),'2')
  assert.match(await details(),/Fuel\s+Unknown/)
  await act(`window.deviceFixture.setComputers(window.deviceFixture.initial.map(c => c.id===2 ? {...c,fuel:1200,last_online:new Date().toISOString()} : c))`)
  assert.match(await details(),/Fuel\s+1[,.]?200/)
  assert.match(await details(),/Estimating/)
  assert.equal(await evaluate(`!!document.querySelector('.turtle-preview canvas')`),true)
  await waitFor(`document.querySelector('.turtle-preview')?.dataset.spinning==='true'`)
  await pauseForPreview()
  const clip=await evaluate(`(() => {const r=document.querySelector('.turtle-preview').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()`)
  assert.ok(clip.width>=56 && clip.width<=96)
  assert.ok(await evaluate(`(() => {const info=document.querySelector('.device-details').getBoundingClientRect(),preview=document.querySelector('.turtle-preview').getBoundingClientRect();return preview.left>=info.right && preview.top<info.bottom})()`),'Preview should sit beside the information')
  const firstPreview=await command('Page.captureScreenshot',{format:'png',clip})
  await pauseForPreview()
  const rotatedPreview=await command('Page.captureScreenshot',{format:'png',clip})
  assert.notEqual(firstPreview.data,rotatedPreview.data,'The 3D model must actually rotate')
  await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  await waitFor(`document.querySelector('.turtle-preview')?.dataset.spinning==='false'`)
  await act('true')
  const staticPreview=await command('Page.captureScreenshot',{format:'png',clip})
  await pauseForPreview()
  assert.equal((await command('Page.captureScreenshot',{format:'png',clip})).data,staticPreview.data,'Reduced motion must leave a still model')
  await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]})
  await waitFor(`document.querySelector('.turtle-preview')?.dataset.spinning==='true'`)
  await act(`document.querySelector('.turtle-preview').style.transform='translateY(2000px)'`)
  await waitFor(`document.querySelector('.turtle-preview')?.dataset.spinning==='false'`)
  await act(`document.querySelector('.turtle-preview').style.transform=''`)
  await waitFor(`document.querySelector('.turtle-preview')?.dataset.spinning==='true'`)
  const sidebarWidth=await evaluate(`document.querySelector('.world-layout').style.getPropertyValue('--diagnostics-size')`)
  await act(`document.querySelector('.world-layout').style.setProperty('--diagnostics-size','200px')`)
  assert.ok(await evaluate(`(() => {const p=document.querySelector('.turtle-preview').getBoundingClientRect(),info=document.querySelector('.device-details').getBoundingClientRect();return p.width>=56 && p.width<=96 && p.left>=info.right})()`),'Narrow sidebar should keep a compact preview beside the details')
  await act(`document.querySelector('.world-layout').style.setProperty('--diagnostics-size',${JSON.stringify(sidebarWidth)})`)
  await waitFor(`document.querySelector('.turtle-preview').getBoundingClientRect().left>=document.querySelector('.device-details').getBoundingClientRect().right`)
  assert.match(await details(),/Planner: running/)
  const beforeFocus=await evaluate('window.deviceCamera.position.toArray()')
  await act(`document.querySelector('[data-device-id="2"]').click()`)
  assert.deepEqual(await evaluate('window.deviceCamera.position.toArray()'),beforeFocus,'Single-click must only select')
  await act(`document.querySelector('[data-device-id="2"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`)
  const distanceExpression=`Math.hypot(window.deviceCamera.position.x-window.deviceFocusPoint.x,window.deviceCamera.position.y-window.deviceFocusPoint.y,window.deviceCamera.position.z-window.deviceFocusPoint.z)`
  const earlyDistance=await evaluate(distanceExpression)
  assert.ok(earlyDistance>30,'Double-click must animate rather than jump instantly')
  await evaluate('new Promise(resolve => setTimeout(resolve,200))')
  const midwayDistance=await evaluate(distanceExpression)
  assert.ok(midwayDistance>8.01 && midwayDistance<earlyDistance,'Camera should visibly move through intermediate zoom distances')
  await waitFor(`Math.abs(${distanceExpression}-8)<.01`)
  await act(`document.querySelector('.selected-device-diagnostics button[aria-label^="Focus"]').click()`)
  assert.equal(await evaluate('window.focusedDevice'),2)
  await act(`document.querySelector('[data-device-id="2"]').focus()`)
  await key('ArrowDown'); assert.equal(await selected(),'7')
  assert.equal(await evaluate(`!!document.querySelector('.turtle-preview')`),false)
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
  await act(`document.querySelector('[data-device-id="2"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`)
  await evaluate('new Promise(resolve => setTimeout(resolve,150))')
  const viewportPoint=await evaluate(`(() => {const r=document.querySelector('.world-viewport').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await command('Input.dispatchMouseEvent',{type:'mouseWheel',...viewportPoint,deltaY:-100,deltaX:0})
  await act('true')
  const interrupted=await evaluate('window.deviceCamera.position.toArray()')
  await evaluate('new Promise(resolve => setTimeout(resolve,1000))')
  const stopped=await evaluate('window.deviceCamera.position.toArray()')
  assert.ok(stopped.every((value,i) => Math.abs(value-interrupted[i])<1e-6),'Manual map zoom must cancel camera focus')
  await act(`window.deviceFixture.setStatus('reconnecting')`)
  assert.ok((await evaluate(`[...document.querySelectorAll('.device-connection')].map(el => el.textContent)`)).every(status => status==='Unknown'))
  assert.match(await details(),/Unknown/)
  await act(`window.deviceFixture.setStatus('live'); document.querySelector('[data-device-id="7"]').click()`)
  await act(`document.querySelector('#select-on-map').click()`)
  assert.equal(await selected(),'2')
  const layout=await evaluate(`(() => {const tree=document.querySelector('.device-tree').getBoundingClientRect(), details=document.querySelector('.selected-device-diagnostics').getBoundingClientRect();return {below:details.top>=tree.bottom,overflow:getComputedStyle(document.querySelector('.device-tree')).overflowY}})()`)
  assert.equal(layout.below,true);assert.equal(layout.overflow,'auto')
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:700,deviceScaleFactor:1,mobile:false})
  await evaluate(`new Promise((resolve,reject) => {
    const deadline=performance.now()+3000;
    function check() {const body=document.querySelector('.device-panel-body').getBoundingClientRect(),pane=document.querySelector('.device-explorer-pane').getBoundingClientRect();
      if(Math.abs(pane.height/(body.height-6)-.25)<.002)return resolve(true);
      if(performance.now()>deadline)return reject(new Error('Sidebar split did not settle after mobile resize'));requestAnimationFrame(check)}check();
  })`)
  const mobileSplit = await split()
  assert.ok(Math.abs(mobileSplit.ratio-.25)<.002, JSON.stringify(mobileSplit))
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
  await act(`window.deviceFixture.setComputers(window.deviceFixture.initial);window.deviceFixture.onSelect(2)`)
  await act(`window.realFuelClock=Date.now;window.fuelClock=Date.now();Date.now=()=>window.fuelClock`)
  for(let step=0;step<=12;step++) {
    await act(`window.fuelClock+=1000;window.deviceFixture.setComputers(window.deviceFixture.initial.map(c=>c.id===2?{...c,fuel:${1200-step*10},last_online:new Date(window.fuelClock).toISOString()}:c))`)
  }
  await waitFor(`document.querySelector('.device-details').innerText.includes('~2 min')`)
  await act(`window.fuelClock+=1000;window.deviceFixture.setComputers(window.deviceFixture.initial.map(c=>c.id===2?{...c,fuel:2000}:c))`)
  await waitFor(`document.querySelector('.device-details').innerText.includes('Estimating')`)
  await act(`window.deviceFixture.setComputers(window.deviceFixture.initial.map(c=>c.id===2?{...c,fuel:'unlimited'}:c))`)
  assert.match(await details(),/Fuel\s+Unlimited\s+Time left\s+Unlimited/)
  await act(`window.deviceFixture.setStatus('reconnecting')`)
  assert.match(await details(),/Unavailable while offline/)
  await act(`window.deviceFixture.setStatus('live');window.deviceFixture.setComputers(window.deviceFixture.initial.map(c=>c.id===2?{...c,fuel:0}:c))`)
  await act(`window.fuelClock+=1000`)
  await waitFor(`document.querySelector('.device-details').innerText.includes('Out of fuel')`)
  await act(`window.deviceFixture.setComputers(window.deviceFixture.initial.map(c=>c.id===2?{...c,fuel:10,online:false}:c));Date.now=window.realFuelClock`)
  assert.match(await details(),/Unavailable while offline/)
  assert.deepEqual(errors,[])
  console.log('Device explorer browser check passed: saved split, device tree, smooth double-click focus/interruption, 3D preview, keyboard, logs and mobile layout')
} finally {socket.close();await fetch(`${debug}/json/close/${tab.id}`)}
