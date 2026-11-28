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
  assert.equal(await evaluate(`document.querySelector('.viewport-clock-label').textContent`),'In-game time')
  assert.equal(await evaluate(`document.querySelector('.viewport-clock time').textContent`),'12:00 pm')
  assert.ok(await evaluate(`(() => {const clock=document.querySelector('.viewport-clock').getBoundingClientRect(),gizmo=document.querySelector('.viewport-compass').getBoundingClientRect();return Math.abs(clock.top-gizmo.top)<1 && clock.right<=gizmo.left-9 && clock.left>=0})()`),'Clock must sit to the left of the gizmo aligned with its top')
  assert.ok(await evaluate(`(() => {const menu=document.querySelector('.viewport-icon-menu'),style=getComputedStyle(menu),clock=getComputedStyle(document.querySelector('.viewport-clock')),button=menu.querySelector('button').getBoundingClientRect(),icon=menu.querySelector('svg').getBoundingClientRect();return style.backgroundColor===clock.backgroundColor && style.borderTopColor===clock.borderTopColor && style.borderRadius===clock.borderRadius && button.width===32 && button.height===32 && icon.width===20 && icon.height===20})()`),'Cube tools retain their original size and shared background')
  assert.ok(await evaluate(`(() => {const clock=document.querySelector('.viewport-clock'),r=clock.getBoundingClientRect(),time=clock.querySelector('time'),caption=clock.querySelector('.viewport-clock-label'),text=time.getBoundingClientRect(),label=caption.getBoundingClientRect(),style=getComputedStyle(clock),defaultFont=getComputedStyle(document.body).fontFamily;return r.height===24 && label.left>=r.left && label.right<text.left && text.right<=r.right && Math.abs((text.top+text.bottom-label.top-label.bottom)/2)<.5 && getComputedStyle(caption).fontSize===getComputedStyle(time).fontSize && style.fontFamily===defaultFont && getComputedStyle(document.querySelector('.compass-labels text')).fontFamily===defaultFont})()`),'Clock label and time use equal sizing and alignment; clock and gyroscope use the default UI font')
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
  assert.equal(await evaluate(`document.querySelector('.viewport-clock time').textContent`),'12:00 pm','A newer report must not replace the selected turtle')
  await evaluate(`window.setClockFixture([{id:1,label:'Time Scout',type:'turtle',online:false,game_time:12,game_time_observed_at:Date.now()},{id:2,label:'Backup Scout',type:'turtle',online:true,game_time:18,game_time_observed_at:Date.now()},{id:3,label:'Terminal',type:'computer',online:true,game_time:6,game_time_observed_at:Date.now()}]);new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
  assert.equal(await evaluate(`document.querySelector('.viewport-clock time').textContent`),'6:00 pm','Unavailable source must be replaced by another turtle, never a terminal')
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
  assert.equal(await evaluate(`document.querySelector('.viewport-clock time').textContent`),'--:--')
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
  assert.deepEqual(style.colors,Object.fromEntries(['N','E','S','W','Up','Down'].map(direction=>[direction,'var(--surface-bg)'])))
  for (const theme of ['kanagawa-dragon','kanagawa-wave','kanagawa-lotus']) {
    await evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`)
    assert.ok(await evaluate(`(() => {const probe=document.createElement('span');document.body.append(probe);const matches=[['E','--error'],['Up','--success'],['S','--accent']].every(([direction,token])=>{probe.style.color='var('+token+')';return getComputedStyle(document.querySelector('[data-direction="'+direction+'"] circle')).stroke===getComputedStyle(probe).color});probe.remove();return matches})()`),`${theme} uses red X, green Y and blue Z`)
  }
  await evaluate(`document.documentElement.dataset.theme='kanagawa-dragon'`)
  const orb=await evaluate(`(() => {const r=document.querySelector('[data-direction="E"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',...orb})
   assert.ok(await evaluate(`(() => {const probe=document.createElement('span');probe.style.color='var(--hover-bg)';document.body.append(probe);const expected=getComputedStyle(probe).color;probe.remove();return getComputedStyle(document.querySelector('[data-direction="E"] circle')).fill===expected})()`),'Hovered gizmo uses the theme hover surface')
  await evaluate(`document.querySelector('[data-direction="E"]').dispatchEvent(new MouseEvent('click',{bubbles:true})); true`)
  assert.equal(await evaluate('window.gizmoSelection'),'E')
  await evaluate(`document.querySelector('[data-direction="Up"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));true`)
  assert.equal(await evaluate('window.gizmoSelection'),'Up')
  await evaluate(`document.querySelector('[data-direction="W"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));true`)
  assert.equal(await evaluate('window.gizmoSelection'),'W','Unlabelled negative-axis orbs must remain usable')
  const menu=await evaluate(`(() => {const menu=document.querySelector('.viewport-icon-menu'),r=menu.getBoundingClientRect(),g=document.querySelector('.viewport-compass').getBoundingClientRect(),buttons=[...menu.querySelectorAll('button')];return {vertical:menu.getAttribute('aria-orientation'),count:buttons.length,below:r.top>=g.bottom+7,rightAligned:Math.abs(r.right-g.right)<1,icons:buttons.every(b=>!!b.querySelector('svg path')),placeholders:buttons.every(b=>b.getAttribute('aria-disabled')==='true'),stacked:buttons.every((b,i)=>!i||b.getBoundingClientRect().top>=buttons[i-1].getBoundingClientRect().bottom+3)}})()`)
  assert.deepEqual(menu,{vertical:'vertical',count:3,below:true,rightAligned:true,icons:true,placeholders:true,stacked:true})
  assert.ok(await evaluate(`(()=>{const button=document.querySelector('.viewport-icon-menu:not(.viewport-icon-menu-left) button');return button.getAttribute('aria-label')==='Zoom' && !!button.querySelector('.tabler-icon-zoom-in')})()`),'First right-toolbar button uses the Zoom icon and label')
  assert.ok(await evaluate(`(()=>{const original=document.querySelector('.viewport-icon-menu:not(.viewport-icon-menu-left)'),copy=document.querySelector('.viewport-icon-menu-left'),r=copy.getBoundingClientRect(),view=document.querySelector('.viewport-toolbar').parentElement.getBoundingClientRect(),toolbar=document.querySelector('.viewport-toolbar').getBoundingClientRect(),button=copy.querySelector('button').getBoundingClientRect(),icon=copy.querySelector('svg').getBoundingClientRect(),style=getComputedStyle(copy);return document.querySelectorAll('.viewport-icon-menu').length===2 && original.querySelectorAll('button').length===3 && copy.querySelectorAll('button').length===5 && Math.abs(r.left-view.left-10)<1 && Math.abs(r.top-toolbar.bottom-10)<1 && Math.abs(button.width-44.8)<.1 && Math.abs(button.height-44.8)<.1 && icon.width===28 && icon.height===28 && style.backgroundColor==='rgba(0, 0, 0, 0)' && style.borderTopWidth==='0px'})()`),'The right group stays intact beside five larger unboxed tools on the left')
  const cube=await evaluate(`(() => {const r=document.querySelector('.viewport-icon-menu button').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`)
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...cube,button:'left',clickCount:1})
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',...cube,button:'left',clickCount:1})
  assert.equal(await evaluate('window.gizmoSelection'),'W','Placeholder buttons must not change the camera')
  assert.equal(await evaluate('window.mapPointerDown || false'),false,'Placeholder buttons must not start a map drag')
  await command('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40})
  await command('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40})
  assert.equal(await evaluate(`document.activeElement.getAttribute('aria-label')`),'Pan')
  assert.equal(await evaluate(`document.querySelector('.viewport-icon-menu:not(.viewport-icon-menu-left)').querySelectorAll('[tabindex="0"]').length`),1)
  await evaluate(`document.querySelector('.viewport-icon-menu-left button').focus()`)
  await command('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40})
  await command('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40})
   assert.ok(await evaluate(`document.querySelector('.viewport-icon-menu-left').contains(document.activeElement) && document.activeElement.getAttribute('aria-label')==='Chunk select'`))
   assert.deepEqual(await evaluate(`[...document.querySelectorAll('.viewport-icon-menu-left button')].map(button=>({label:button.getAttribute('aria-label'),selected:button.getAttribute('aria-pressed'),icon:button.querySelector('svg').classList.contains('tabler-icon-pointer-2')?'cursor':button.querySelector('svg').classList.contains('tabler-icon-grid-3x3')?'chunk':button.querySelector('svg').classList.contains('tabler-icon-box-off')?'mine':button.querySelector('svg').classList.contains('tabler-icon-dimensions')?'scale':button.querySelector('svg').classList.contains('tabler-icon-cube-plus')?'add':null}))`),[{label:'Cursor',selected:'true',icon:'cursor'},{label:'Chunk select',selected:'false',icon:'chunk'},{label:'Mine',selected:'false',icon:'mine'},{label:'Scale',selected:'false',icon:'scale'},{label:'Add cube',selected:'false',icon:'add'}])
  assert.equal(await evaluate(`document.querySelector('.viewport-icon-menu-left').querySelectorAll('[tabindex="0"]').length`),1)
  await evaluate(`document.querySelector('#switch-labels').click(); new Promise(resolve => requestAnimationFrame(resolve))`)
  assert.equal(await evaluate(`document.querySelector('[data-direction="E"] text').textContent`),'E')
   assert.equal(await evaluate(`document.querySelector('[data-direction="E"] circle').getAttribute('fill')`),'var(--surface-bg)')
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.compass-labels text')].map(el=>el.textContent).sort()`),['Down','E','N','S','Up','W'])
   await evaluate(`document.activeElement?.blur()`)
   for (const [number,normal,opposite] of [[1,'S','N'],[3,'E','W'],[7,'Up','Down']]) {
     for (const [modifiers,expected] of [[0,normal],[2,opposite]]) {
       await command('Input.dispatchKeyEvent',{type:'keyDown',key:String(number),code:'Numpad'+number,windowsVirtualKeyCode:96+number,modifiers})
       await command('Input.dispatchKeyEvent',{type:'keyUp',key:String(number),code:'Numpad'+number,windowsVirtualKeyCode:96+number,modifiers})
       assert.equal(await evaluate('window.gizmoSelection'),expected)
       assert.equal(await evaluate('window.gizmoToggleOpposite'),false,'Explicit keyboard views do not flip on repeat')
     }
   }
   assert.ok(await evaluate(`(() => {for (const tag of ['input','textarea','select','div']) {const element=document.createElement(tag);if(tag==='div')element.contentEditable='true';document.body.append(element);element.focus();window.gizmoSelection='untouched';element.dispatchEvent(new KeyboardEvent('keydown',{code:'Numpad1',bubbles:true,cancelable:true}));element.remove();if(window.gizmoSelection!=='untouched')return false}return true})()`),'Numpad shortcuts leave editable controls alone')
   assert.ok(await evaluate(`(() => {window.gizmoSelection='untouched';const event=new KeyboardEvent('keydown',{code:'Numpad1',key:'End',cancelable:true});window.dispatchEvent(event);return window.gizmoSelection==='S' && event.defaultPrevented})()`),'Num Lock off still uses the physical numpad key')
   assert.ok(await evaluate(`(() => {for (const role of ['dialog','alertdialog','menu']) {const element=document.createElement('div');element.setAttribute('role',role);document.body.append(element);window.gizmoSelection='untouched';window.dispatchEvent(new KeyboardEvent('keydown',{code:'Numpad3',cancelable:true}));element.remove();if(window.gizmoSelection!=='untouched')return false}for (const options of [{code:'Digit1'},{code:'Numpad1',repeat:true},{code:'Numpad1',isComposing:true},{code:'Numpad1',altKey:true},{code:'Numpad1',shiftKey:true},{code:'Numpad1',metaKey:true}]) {window.gizmoSelection='untouched';window.dispatchEvent(new KeyboardEvent('keydown',{...options,cancelable:true}));if(window.gizmoSelection!=='untouched')return false}return true})()`),'Dialogs, menus, regular numbers and unrelated shortcuts are untouched')
   await evaluate(`window.setViewportActive(false);new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
   assert.ok(await evaluate(`(() => {window.gizmoSelection='untouched';const event=new KeyboardEvent('keydown',{code:'Numpad7',cancelable:true});window.dispatchEvent(event);return window.gizmoSelection==='untouched' && !event.defaultPrevented})()`),'Hidden viewport cannot consume numpad shortcuts')
   console.log('Viewport toolbar, tools and gizmo passed: layout, keyboard, Blender numpad views and shortcut isolation')
} finally {socket.close();await fetch(`${debug}/json/close/${tab.id}`)}
