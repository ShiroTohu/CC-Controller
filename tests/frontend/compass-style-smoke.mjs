// Frontend-only check: Vite on 15173, Chromium remote debugging on 19222.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { WebSocket } = require('ws')
const web = process.env.SMOKE_WEB || 'http://127.0.0.1:15173'
const debug = process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:19222'
const tab = await (await fetch(`${debug}/json/new?about:blank`, {method:'PUT'})).json()
const socket = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve => socket.on('open',resolve))
let id=0
const pending = new Map()
socket.on('message',raw => {
  const message=JSON.parse(raw), entry=pending.get(message.id)
  if(!entry)return
  pending.delete(message.id);clearTimeout(entry.timer)
  message.error ? entry.reject(new Error(JSON.stringify(message.error))) : entry.resolve(message.result)
})
function command(method,params={}) {
  return new Promise((resolve,reject) => {
    const current=++id, timer=setTimeout(() => reject(new Error(`Timeout: ${method}`)),15000)
    pending.set(current,{resolve,reject,timer});socket.send(JSON.stringify({id:current,method,params}))
  })
}
async function evaluate(expression) {
  const result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
  assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails))
  return result.result.value
}
try {
  await command('Page.navigate',{url:`${web}/tests/compass.html`})
  await evaluate(`new Promise((resolve,reject) => {
    const deadline=performance.now()+10000;
    function check() { if(document.querySelector('[data-direction="E"]')?.hasAttribute('transform')) return resolve(true);
      if(performance.now()>deadline) return reject(new Error('Gizmo not mounted'));requestAnimationFrame(check); } check();
  })`)
  const style=await evaluate(`(() => {
    const gizmo=document.querySelector('.viewport-compass'), svg=gizmo.querySelector('svg');
    return {width:gizmo.getBoundingClientRect().width,height:svg.getBoundingClientRect().height,
      circles:svg.querySelectorAll('circle').length,rootCircles:svg.querySelectorAll(':scope > circle').length,
      ellipses:svg.querySelectorAll('ellipse').length,legend:gizmo.querySelector('span')?.textContent || null,
      colors:Object.fromEntries([...svg.querySelectorAll('[data-direction]')].map(el => [el.dataset.direction,el.querySelector('circle').getAttribute('fill')]))};
  })()`)
  assert.equal(style.width,86);assert.equal(style.height,86)
  assert.equal(await evaluate(`document.querySelector('.viewport-clock').textContent`),'12:00 pm')
  assert.ok(await evaluate(`(() => {const clock=document.querySelector('.viewport-clock').getBoundingClientRect(),gizmo=document.querySelector('.viewport-compass').getBoundingClientRect();return Math.abs(clock.top-gizmo.top)<1 && clock.right<=gizmo.left-9 && clock.left>=0})()`),'Clock must sit to the left of the gizmo aligned with its top')
  assert.ok(await evaluate(`(() => {const clock=getComputedStyle(document.querySelector('.viewport-clock')),menu=getComputedStyle(document.querySelector('.viewport-icon-menu'));return clock.backgroundColor===menu.backgroundColor && clock.borderTopColor===menu.borderTopColor && clock.borderRadius===menu.borderRadius})()`),'Clock background and border must match the cube menu')
  assert.ok(await evaluate(`(() => {const clock=document.querySelector('.viewport-clock'),r=clock.getBoundingClientRect(),text=clock.querySelector('time').getBoundingClientRect(),style=getComputedStyle(clock),offset=(text.top+text.bottom-r.top-r.bottom)/2;return r.width===84 && r.height===24 && parseFloat(style.paddingTop)===3 && style.lineHeight==='13px' && Math.abs((text.left+text.right-r.left-r.right)/2)<1 && offset>=.5 && offset<=1.5})()`),'Clock must stay compact and horizontally centered, with a 1px optical correction for the digits')
  const clockPoint=await evaluate(`(() => {const r=document.querySelector('.viewport-clock').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',...clockPoint})
  await evaluate(`new Promise((resolve,reject)=>{const deadline=performance.now()+10000;function check(){if(document.querySelector('.clock-source-tooltip a'))return resolve(true);if(performance.now()>deadline)return reject(new Error('Clock source tooltip missing'));requestAnimationFrame(check)}check()})`)
  assert.match(await evaluate(`document.querySelector('.clock-source-tooltip').textContent`),/Time Scout \(#1\)/)
  const clockLink=await evaluate(`(() => {const r=document.querySelector('.clock-source-tooltip a').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',...clockLink})
  await evaluate(`new Promise(resolve=>setTimeout(resolve,300))`)
  assert.equal(await evaluate(`!!document.querySelector('.clock-source-tooltip a')`),true,'Source tooltip must remain open while hovered')
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...clockLink,button:'left',clickCount:1})
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',...clockLink,button:'left',clickCount:1})
  assert.equal(await evaluate('window.clockSelectedTurtle'),1)
  assert.equal(await evaluate('window.mapPointerDown || false'),false,'Clock/source link must not begin a map drag')
  await evaluate(`document.querySelector('.viewport-clock').focus();new Promise(resolve=>requestAnimationFrame(resolve))`)
  assert.equal(await evaluate(`!!document.querySelector('.clock-source-tooltip a')`),true,'Keyboard focus must expose the source link')
  await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  assert.equal(await evaluate(`!!document.querySelector('.clock-source-tooltip')`),false)
  await evaluate(`window.setClockFixture([{id:1,label:'Time Scout',type:'turtle',online:true,game_time:12,game_time_observed_at:Date.now()},{id:2,label:'Backup Scout',type:'turtle',online:true,game_time:18,game_time_observed_at:Date.now()+1},{id:3,label:'Terminal',type:'computer',online:true,game_time:6,game_time_observed_at:Date.now()+2}]);new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
  assert.equal(await evaluate(`document.querySelector('.viewport-clock').textContent`),'12:00 pm','A newer report must not replace the selected turtle')
  await evaluate(`window.setClockFixture([{id:1,label:'Time Scout',type:'turtle',online:false,game_time:12,game_time_observed_at:Date.now()},{id:2,label:'Backup Scout',type:'turtle',online:true,game_time:18,game_time_observed_at:Date.now()},{id:3,label:'Terminal',type:'computer',online:true,game_time:6,game_time_observed_at:Date.now()}]);new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
  assert.equal(await evaluate(`document.querySelector('.viewport-clock').textContent`),'6:00 pm','Unavailable source must be replaced by another turtle, never a terminal')
  await evaluate(`document.querySelector('.viewport-clock').blur();document.querySelector('.viewport-clock').focus();new Promise(resolve=>requestAnimationFrame(resolve))`)
  await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
  await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
  assert.equal(await evaluate(`document.activeElement.textContent`),'Backup Scout (#2)','Keyboard navigation must reach the source link')
  await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  assert.equal(await evaluate('window.clockSelectedTurtle'),2)
  await evaluate(`document.querySelector('.viewport-clock').focus();new Promise(resolve=>requestAnimationFrame(resolve))`)
  assert.equal(await evaluate(`!!document.querySelector('.clock-source-tooltip a')`),true)
  await evaluate(`window.setClockFixture([]);new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
  assert.equal(await evaluate(`document.querySelector('.viewport-clock').textContent`),'--:--')
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',...clockPoint})
  await evaluate(`document.querySelector('.viewport-clock').focus();new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
  assert.equal(await evaluate(`!!document.querySelector('.clock-source-tooltip')`),false,'Clock without a turtle link must not show an empty tooltip')
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.compass-labels text')].map(el=>el.textContent).sort()`),['X','Y','Z'])
  assert.ok(await evaluate(`['N','W','Down'].every(direction=>!document.querySelector('[data-direction="'+direction+'"] text'))`),'Negative-axis orbs should have no visible labels')
  assert.equal(await evaluate(`document.querySelector('[data-direction="W"]').getAttribute('aria-label')`),'View from negative X')
  const banner=await evaluate(`(() => {const element=document.querySelector('.viewport-toolbar'),r=element.getBoundingClientRect(),gizmo=document.querySelector('.viewport-compass').getBoundingClientRect(),style=getComputedStyle(element);return {width:r.width,height:r.height,below:gizmo.top>=r.bottom+9,background:style.backgroundColor}})()`)
  assert.equal(banner.width,400);assert.equal(banner.height,26);assert.equal(banner.below,true)
  assert.equal(banner.background,await evaluate(`getComputedStyle(document.querySelector('.viewport-clock')).backgroundColor`))
  const tool=await evaluate(`(() => {const r=document.querySelector('#toolbar-test-action').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...tool,button:'left',clickCount:1})
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',...tool,button:'left',clickCount:1})
  assert.equal(await evaluate('window.toolbarAction'),true)
  assert.equal(await evaluate('window.mapPointerDown || false'),false,'Toolbar actions must not begin a map drag')
  assert.equal(style.circles,6);assert.equal(style.rootCircles,0);assert.equal(style.ellipses,0);assert.equal(style.legend,null)
  assert.deepEqual(style.colors,{N:'#00ff00',E:'#ff0000',S:'#00ff00',W:'#ff0000',Up:'#0000ff',Down:'#0000ff'})
  const orb=await evaluate(`(() => {const r=document.querySelector('[data-direction="E"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',...orb})
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-direction="E"] circle')).fill`),'rgb(255, 0, 0)')
  await evaluate(`document.querySelector('[data-direction="E"]').dispatchEvent(new MouseEvent('click',{bubbles:true})); true`)
  assert.equal(await evaluate('window.gizmoSelection'),'E')
  await evaluate(`document.querySelector('[data-direction="Up"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));true`)
  assert.equal(await evaluate('window.gizmoSelection'),'Up')
  await evaluate(`document.querySelector('[data-direction="W"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));true`)
  assert.equal(await evaluate('window.gizmoSelection'),'W','Unlabelled negative-axis orbs must remain usable')
  const menu=await evaluate(`(() => {const menu=document.querySelector('.viewport-icon-menu'),r=menu.getBoundingClientRect(),g=document.querySelector('.viewport-compass').getBoundingClientRect(),buttons=[...menu.querySelectorAll('button')];return {vertical:menu.getAttribute('aria-orientation'),count:buttons.length,below:r.top>=g.bottom+7,rightAligned:Math.abs(r.right-g.right)<1,icons:buttons.every(b=>!!b.querySelector('svg path')),placeholders:buttons.every(b=>b.getAttribute('aria-disabled')==='true'),stacked:buttons.every((b,i)=>!i||b.getBoundingClientRect().top>=buttons[i-1].getBoundingClientRect().bottom+3)}})()`)
  assert.deepEqual(menu,{vertical:'vertical',count:3,below:true,rightAligned:true,icons:true,placeholders:true,stacked:true})
  const cube=await evaluate(`(() => {const r=document.querySelector('.viewport-icon-menu button').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...cube,button:'left',clickCount:1})
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',...cube,button:'left',clickCount:1})
  assert.equal(await evaluate('window.gizmoSelection'),'W','Placeholder buttons must not change the camera')
  assert.equal(await evaluate('window.mapPointerDown || false'),false,'Placeholder buttons must not start a map drag')
  await command('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40})
  await command('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40})
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`),'Cube tool 2 (placeholder)')
  assert.equal(await evaluate(`document.querySelectorAll('.viewport-icon-menu [tabindex="0"]').length`),1)
  await evaluate(`document.querySelector('#switch-labels').click(); new Promise(resolve => requestAnimationFrame(resolve))`)
  assert.equal(await evaluate(`document.querySelector('[data-direction="E"] text').textContent`),'E')
  assert.equal(await evaluate(`document.querySelector('[data-direction="E"] circle').getAttribute('fill')`),'#ff0000')
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.compass-labels text')].map(el=>el.textContent).sort()`),['Down','E','N','S','Up','W'])
  console.log('Viewport toolbar, cube placeholder menu and gizmo browser check passed: layout, keyboard, no camera actions or map drag')
} finally {socket.close();await fetch(`${debug}/json/close/${tab.id}`)}
