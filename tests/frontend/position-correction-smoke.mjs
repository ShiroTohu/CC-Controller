import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(new URL('../../frontend/package.json',import.meta.url)),{WebSocket}=require('ws')
const web=process.env.SMOKE_WEB||'http://127.0.0.1:15173',debug=process.env.SMOKE_DEBUGGER||'http://127.0.0.1:19222'
const tab=await(await fetch(`${debug}/json/new?about:blank`,{method:'PUT'})).json(),socket=new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve=>socket.on('open',resolve))
let id=0;const pending=new Map(),errors=[]
socket.on('message',raw=>{const event=JSON.parse(raw);if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.text);const item=pending.get(event.id);if(!item)return;pending.delete(event.id);clearTimeout(item.timer);event.error?item.reject(new Error(JSON.stringify(event.error))):item.resolve(event.result)})
function command(method,params={}){return new Promise((resolve,reject)=>{const current=++id,timer=setTimeout(()=>reject(new Error(method+' timed out')),20000);pending.set(current,{resolve,reject,timer});socket.send(JSON.stringify({id:current,method,params}))})}
async function evaluate(expression){const result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));return result.result.value}
const frame=()=>evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const end=performance.now()+15000;function check(){if(${condition})return resolve(true);if(performance.now()>end)return reject(new Error(${JSON.stringify(condition)}+' : '+document.body.innerText));requestAnimationFrame(check)}check()})`)
const coordinate = (axis) => `document.querySelector('[aria-label="${axis} coordinate"]')`
const lock = `document.querySelector('.position-lock')`
const direction = `document.querySelector('.position-direction select')`
const teleport = `document.querySelector('.turtle-teleport-command input')`
async function fill(axis, value) {
  await evaluate(`(() => {
    const input = ${coordinate(axis)};
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  await frame()
}
try{
 await command('Runtime.enable');await command('Page.bringToFront')
 await command('Emulation.setDeviceMetricsOverride',{width:1200,height:900,deviceScaleFactor:1,mobile:false})
 await command('Page.navigate',{url:`${web}/tests/devices.html`});await wait(`document.querySelector('[data-device-id="2"]') && window.deviceFixture`)
 await evaluate(`deviceFixture.setComputers(deviceFixture.initial.map(row=>row.id===2?{...row,manual_control:true,program_control:true,program_status:'idle',exploration_status:'paused',exploration_reason:'Server planning time budget reached; increase EXPLORATION_SEARCH_SECONDS and press R to retry'}:row));document.querySelector('[data-device-id="2"]').click()`)
  await wait(`document.querySelector('.exploration-notice')`)
  await evaluate(`(async()=>{for(let i=0;i<12;i++){const rows=deviceFixture.initial.filter(r=>r.type==='turtle');const row=rows[i%rows.length];document.querySelector('[data-device-id="'+row.id+'"]').click();await new Promise(r=>requestAnimationFrame(r));if(document.querySelectorAll('.turtle-position-editor').length!==1)throw new Error('Duplicate position editor after selecting #'+row.id)}document.querySelector('[data-device-id="2"]').click()})()`)
  await frame()
  assert.equal(await evaluate(`document.querySelectorAll('.turtle-position-editor').length`),1,'Exactly one position editor remains after repeated turtle switches')
  await evaluate(`(async()=>{for(let i=0;i<12;i++){deviceFixture.setComputers(rows=>rows.map(r=>r.id===2?{...r,x:r.x+1}:r));await new Promise(r=>requestAnimationFrame(r))}})()`)
  assert.equal(await evaluate(`document.querySelectorAll('.turtle-position-editor').length`),1,'Live position changes never duplicate the editor')
 assert.ok(await evaluate(`(()=>{const probe=document.createElement('span');probe.style.color='var(--warning)';document.body.append(probe);const color=getComputedStyle(probe).color;probe.remove();return getComputedStyle(document.querySelector('.exploration-notice')).color===color})()`),'Planning limit messages use the warning colour')
  await evaluate(`void (window.positionX = ${coordinate('X')})`)
  const initialCommand = await evaluate(`${teleport}.value`)
  assert.ok(await evaluate(`positionX.readOnly && ${direction}.disabled`), 'XYZ and direction are locked by default')
  assert.doesNotMatch(await evaluate(`document.querySelector('.turtle-position-editor').innerText`), /Facing/)
  await evaluate(`${lock}.click()`); await frame()
  assert.ok(await evaluate(`${coordinate('X')} === positionX && !positionX.readOnly && !${direction}.disabled`),
    'Unlocking makes the same fields editable')
  await fill('X', '100')
  assert.equal(await evaluate(`${teleport}.value`), initialCommand, 'Draft coordinates never change the copy field')
  await evaluate(`positionX.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`)
  await wait(`positionX.readOnly && document.activeElement === ${lock}`)
  assert.equal(await evaluate('positionX.value'), initialCommand.split(' ')[2])
  assert.deepEqual(await evaluate('positionRequests'), [], 'Escape cancels without contacting the turtle')

  await evaluate(`${lock}.click()`); await frame()
  await fill('X','-25');await fill('Y','70');await fill('Z','44')
  await evaluate(`(() => {
    const select = ${direction};
    select.value = 'east';
    select.dispatchEvent(new Event('change', {bubbles: true}));
  })()`)
  await frame()
  await evaluate(`${lock}.click(); ${lock}.click()`)
 await wait(`positionReplies.length===1`)
 assert.deepEqual(await evaluate(`positionRequests.map(request=>request.action)`),['begin','calibrate'],'Correction acquires an idle lease and suppresses duplicates')
 assert.deepEqual(await evaluate(`positionRequests[1].position`),{x:-25,y:70,z:44,direction:'east'})
  assert.ok(await evaluate(`${lock}.disabled && positionX.readOnly`))
  assert.equal(await evaluate(`${teleport}.value`), initialCommand)
  await evaluate(`positionReplies.shift()()`);await wait(`positionRequests.at(-1).action==='end' && document.querySelector('.turtle-position-editor').textContent.includes('acknowledged')`)
  await wait(`${lock}.getAttribute('aria-label') === 'Unlock position' && positionX.readOnly`)
  assert.equal(await evaluate(`${teleport}.value`), '/tp @s -25 70 44')
  assert.equal(await evaluate(`${direction}.value`), 'east')
  await evaluate(`deviceFixture.setComputers(rows => rows.map(row => row.id === 2 ? {...row, x: -24, y: 70, z: 44, direction: 'east'} : row))`)
  await wait(`${teleport}.value === '/tp @s -24 70 44'`)
  assert.ok(await evaluate(`positionRequests.every(request=>!['forward','back','up','down','turnLeft','turnRight'].includes(request.action))`),'Editing coordinates never sends a physical movement')
  await evaluate(`deviceFixture.setStatus('reconnecting')`);await frame()
  assert.ok(await evaluate(`${lock}.disabled && positionX.readOnly`),'Offline corrections are unavailable')
  await evaluate(`deviceFixture.setStatus('live');deviceFixture.setComputers(deviceFixture.initial.map(row=>row.id===2?{...row,manual_control:true,program_status:'exploring'}:row))`);await frame()
  assert.ok(await evaluate(`${lock}.disabled && positionX.readOnly`),'Running programs must be paused first')
 await command('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:false});await frame()
 assert.ok(await evaluate(`document.documentElement.scrollWidth<=390`),'Position editor fits mobile')
 assert.deepEqual(errors,[])
  console.log('Position correction passed: inline lock, Escape, confirmed teleport command, idle lease, no movement, offline/running guards and mobile layout')
}finally{socket.close();await fetch(`${debug}/json/close/${tab.id}`)}
