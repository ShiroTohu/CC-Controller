import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(new URL('../../frontend/package.json',import.meta.url)),{WebSocket}=require('ws')
const web=process.env.SMOKE_WEB||'http://127.0.0.1:15173',debug=process.env.SMOKE_DEBUGGER||'http://127.0.0.1:19222'
const tab=await(await fetch(`${debug}/json/new?about:blank`,{method:'PUT'})).json(),socket=new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve=>socket.on('open',resolve))
const pending=new Map(),errors=[];let id=0
socket.on('message',raw=>{const event=JSON.parse(raw);if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.text);const p=pending.get(event.id);if(!p)return;pending.delete(event.id);clearTimeout(p.timer);event.error?p.reject(new Error(JSON.stringify(event.error))):p.resolve(event.result)})
function command(method,params={}){return new Promise((resolve,reject)=>{const current=++id,timer=setTimeout(()=>reject(new Error(method+' timed out')),15000);pending.set(current,{resolve,reject,timer});socket.send(JSON.stringify({id:current,method,params}))})}
async function evaluate(expression){const result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));return result.result.value}
const frame=()=>evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
const settle=()=>evaluate(`new Promise(resolve=>setTimeout(resolve,300))`)
const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const end=performance.now()+10000;function check(){if(${condition})return resolve(true);if(performance.now()>end)return reject(new Error('Manual state did not settle: '+${JSON.stringify(condition)}+' '+document.body.innerText));requestAnimationFrame(check)}check()})`)
async function key(code,down=true,repeat=false){const keys={KeyW:'w',KeyA:'a',KeyS:'s',KeyD:'d',KeyI:'i',KeyO:'o',Space:' ',ShiftLeft:'Shift',Escape:'Escape'};await command('Input.dispatchKeyEvent',{type:down?'keyDown':'keyUp',key:keys[code],code,autoRepeat:repeat,windowsVirtualKeyCode:{KeyW:87,KeyA:65,KeyS:83,KeyD:68,KeyI:73,KeyO:79,Space:32,ShiftLeft:16,Escape:27}[code],modifiers:code==='ShiftLeft'&&down?8:0})}
const pose=()=>evaluate(`(()=>{const {camera,controls}=manualRig();return{position:camera.position.toArray(),target:controls.target.toArray(),zoom:camera.zoom,ortho:!!camera.isOrthographicCamera,correct:controls.object===camera}})()`)
const moveCount=()=>evaluate(`manualFixture.moves.length`)
const nearArray=(a,b)=>a.forEach((value,index)=>assert.ok(Math.abs(value-b[index])<.001,`${a} != ${b}`))
async function enter(status='idle'){
 await evaluate(`manualFixture.replyPause=undefined;document.querySelector('[aria-label="Manual control"]').click()`)
 await wait(`typeof manualFixture.replyPause==='function'`)
 await evaluate(`manualFixture.replyPause(${JSON.stringify(status)})`)
 if(status==='idle')await wait(`manualFixture.phase==='active'`)
}
try{
 await command('Runtime.enable');await command('Page.bringToFront')
 await command('Emulation.setDeviceMetricsOverride',{width:1100,height:800,deviceScaleFactor:1,mobile:false})
 await command('Page.navigate',{url:`${web}/tests/manual-control.html`})
 await wait(`window.manualRig?.().controls && manualFixture.setSelected`);await frame()
 assert.equal(await evaluate(`!!document.querySelector('[aria-label="Manual control"]')`),false,'Manual button only appears for a selected turtle')
 const original=await pose()
 await evaluate(`manualFixture.setSelected(true)`);await frame()
 await enter('pausing')
 await key('KeyW');await settle()
 assert.equal(await moveCount(),0,'Movement stays disabled while the explorer finishes')
 assert.equal(await evaluate(`manualFixture.requests.filter(r=>r.body.action==='begin').length`),0,'No lease is requested before idle telemetry')
 await key('KeyW',false)
 await evaluate(`manualFixture.setComputer({...manualFixture.initial,program_status:'idle'})`)
 await wait(`manualFixture.phase==='active'`);await frame()
 const iso=await pose()
 assert.ok(iso.ortho&&iso.correct)
 assert.ok(iso.position[1]>iso.target[1]&&iso.position[0]>iso.target[0]&&iso.position[2]>iso.target[2],'Manual view is angled down from above, not a flat top view')
   await wait(`(() => {
     const meshes = [];
     manualRig().scene.traverse(mesh => { if (mesh.userData.terrainChunk) meshes.push(mesh) });
     const hasCell = (x, opacity) => meshes.some(mesh =>
       [mesh.material].flat().every(material => material.opacity === opacity) &&
       mesh.userData.blocks.some(block => block.x === x));
     return hasCell(6, 0.1) && hasCell(30, 1);
   })()`)
  await command('Input.dispatchMouseEvent',{type:'mousePressed',x:300,y:300,button:'middle',buttons:4,clickCount:1})
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:365,y:320,button:'middle',buttons:4})
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:365,y:320,button:'middle',buttons:0,clickCount:1})
  await frame()
  assert.notDeepEqual((await pose()).position,iso.position,'Manual camera can orbit instead of snapping to a fixed angle')
  const beforeZoom=await pose()
  await command('Input.dispatchMouseEvent',{type:'mouseWheel',x:300,y:300,deltaX:0,deltaY:-120})
  await frame()
  assert.ok((await pose()).zoom>beforeZoom.zoom,'Scroll zoom remains enabled during turtle control')
  await command('Input.dispatchMouseEvent',{type:'mousePressed',x:300,y:300,button:'middle',buttons:4,clickCount:1,modifiers:8})
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:330,y:310,button:'middle',buttons:4,modifiers:8})
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:330,y:310,button:'middle',buttons:0,clickCount:1,modifiers:8})
  await frame()
  const adjusted=await pose()
  assert.notDeepEqual(adjusted.target,iso.target,'Shift-middle drag pans the manual view')
 await key('KeyW');await wait(`manualFixture.moves.length===1`)
 assert.equal(await evaluate(`manualFixture.moves[0].action`),'forward')
 assert.ok(await evaluate(`manualFixture.moves[0].at-manualFixture.keydownAt.KeyW<30`),'First action is sent during keydown without waiting for a polling tick')
 await settle();assert.equal(await moveCount(),1,'Held input never queues while a movement is unacknowledged')
 await key('KeyW',false);await evaluate(`manualFixture.moves[0].reply()`);await settle()
 assert.equal(await moveCount(),1,'Key release stops repeats after the current action')
 await key('KeyA');await wait(`manualFixture.moves.length===2`)
 assert.equal(await evaluate(`manualFixture.moves[1].action`),'turnLeft')
 await evaluate(`manualFixture.moves[1].reply()`);await wait(`manualFixture.moves.length===3`)
 assert.equal(await evaluate(`manualFixture.moves[2].action`),'turnLeft','Holding repeats after acknowledgement')
 assert.ok(await evaluate(`manualFixture.moves[2].at-manualFixture.moves[1].at>=95`),'Fast acknowledgements still respect the 10 actions/second safety cap')
 await settle()
 await evaluate(`manualFixture.moves[2].reply()`);await wait(`manualFixture.moves.length===4`)
 assert.ok(await evaluate(`manualFixture.moves[3].at-manualFixture.moves[2].ackAt<50`),'Normal-duration held actions continue immediately after acknowledgement')
  await key('KeyA',false);await evaluate(`manualFixture.moves[3].reply()`);await settle()
  let count=await moveCount()
  await key('KeyW');await wait(`manualFixture.moves.length===${count+1}`);await key('KeyW',false)
  await key('KeyD');await key('KeyD',false)
  assert.equal(await moveCount(),count+1,'A tap during a pending movement does not send a second request')
  await evaluate(`manualFixture.moves[${count}].reply()`)
  await wait(`manualFixture.moves.length===${count+2}`)
  assert.equal(await evaluate(`manualFixture.moves[${count+1}].action`),'turnRight','A tap released before acknowledgement still moves once')
  await evaluate(`manualFixture.moves[${count+1}].reply()`);await settle()
  assert.equal(await moveCount(),count+2,'A released tap never repeats')
  count=await moveCount()
  // Run both key events in one browser task so the second tap is inside the rate cap.
  await evaluate(`(async () => {
    const tap = (code, key) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code, key, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code, key, cancelable: true }));
    };
    tap('KeyW', 'w');
    manualFixture.moves[${count}].reply();
    await new Promise(resolve => setTimeout(resolve, 0));
    tap('KeyA', 'a');
  })()`)
  await wait(`manualFixture.moves.length===${count+2}`)
  assert.equal(await evaluate(`manualFixture.moves[${count+1}].action`),'turnLeft','A tap inside the rate cap is retained')
  assert.ok(await evaluate(`manualFixture.moves[${count+1}].at-manualFixture.moves[${count}].at>=95`))
  await evaluate(`manualFixture.moves[${count+1}].reply()`);await settle()
 for(const [code,action]of[['KeyS','back'],['KeyD','turnRight'],['Space','up'],['ShiftLeft','down']]){
  const count=await moveCount();await key(code);await wait(`manualFixture.moves.length===${count+1}`)
  assert.equal(await evaluate(`manualFixture.moves[${count}].action`),action)
  await key(code,false);await evaluate(`manualFixture.moves[${count}].reply()`);await settle()
 }
  count=await moveCount();await key('KeyW');await wait(`manualFixture.moves.length===${count+1}`)
 await evaluate(`manualFixture.moves[${count}].reply('blocked')`);await wait(`document.body.textContent.includes('Movement obstructed')`)
 await key('KeyW',true,true);await settle()
 assert.equal(await moveCount(),count+1,'Blocked movement is not endlessly retried by OS key-repeat')
 await key('KeyW',false)
 await evaluate(`manualFixture.setComputer({...manualFixture.initial,program_status:'manual',x:1,z:-1})`)
  await wait(`manualRig().controls.target.distanceTo(manualRig().controls.target.clone().fromArray(${JSON.stringify(adjusted.target.map((v,i)=>v+[1,0,-1][i]))}))<.01`)
  const followed=await pose()
  nearArray(followed.position.map((v,i)=>v-followed.target[i]),adjusted.position.map((v,i)=>v-adjusted.target[i]))
  assert.equal(followed.zoom,adjusted.zoom,'Following preserves the user’s zoom')
 await evaluate(`const input=document.createElement('input');input.id='typing';document.body.append(input);input.focus()`)
 count=await moveCount();await key('KeyW');await settle();await key('KeyW',false)
 assert.equal(await moveCount(),count,'Typing in a field never moves the turtle')
  await evaluate(`document.getElementById('typing').remove();document.querySelector('canvas').focus()`)
  count=await moveCount();await key('KeyW');await wait(`manualFixture.moves.length===${count+1}`)
  await key('KeyA');await key('KeyA',false)
  await evaluate(`window.dispatchEvent(new Event('blur'));manualFixture.moves[${count}].reply()`);await key('KeyW',false);await settle()
  assert.equal(await moveCount(),count+1,'Blur clears held movement and pending taps')
 await evaluate(`manualFixture.setLive(false)`);await wait(`manualFixture.phase==='off'`);await frame()
 nearArray((await pose()).position,original.position);nearArray((await pose()).target,original.target)
 assert.equal((await pose()).ortho,original.ortho,'Exit restores the previous projection')
  await wait(`(() => {
    const meshes = [];
    manualRig().scene.traverse(mesh => { if (mesh.userData.terrainChunk) meshes.push(mesh) });
    return meshes.some(mesh => mesh.userData.blocks.some(block => block.x === 6)) &&
      meshes.every(mesh => [mesh.material].flat().every(material => material.opacity === 1));
  })()`)
 await evaluate(`manualFixture.setLive(true)`);await frame();await enter()
 count=await moveCount();await key('KeyW');await wait(`manualFixture.moves.length===${count+1}`);await key('KeyW',false)
 const ends=await evaluate(`manualFixture.requests.filter(r=>r.body.action==='end').length`)
 await evaluate(`document.querySelector('.manual-control-status button').click()`);await frame()
 assert.equal(await evaluate(`manualFixture.phase`),'off')
 assert.equal(await evaluate(`manualFixture.requests.filter(r=>r.body.action==='end').length`),ends,'Exit waits for an in-flight movement before releasing')
 await evaluate(`manualFixture.moves[${count}].reply()`)
 await wait(`manualFixture.requests.filter(r=>r.body.action==='end').length===${ends+1}`)
 await frame();await enter()
 count=await moveCount()
 await evaluate(`manualFixture.setEnabled(false)`);await wait(`manualFixture.phase==='off'`)
 await key('KeyW');await settle();await key('KeyW',false)
 assert.equal(await moveCount(),count,'Leaving the viewport disables manual input')
 await evaluate(`manualFixture.setEnabled(true)`);await frame();await enter()
 await evaluate(`manualFixture.setAllowed(false)`);await wait(`manualFixture.phase==='off'`)
 assert.ok(await evaluate(`document.querySelector('[aria-label="Manual control"]').disabled`),'Control permission loss disables entry')
 await evaluate(`manualFixture.setAllowed(true);manualFixture.setComputer({...manualFixture.initial,program_status:'exploring'})`);await frame()
 const begun=await evaluate(`manualFixture.requests.filter(r=>r.body.action==='begin').length`)
 await enter('pausing')
 await evaluate(`document.querySelector('.manual-control-status button').click();manualFixture.setComputer({...manualFixture.initial,program_status:'idle'})`)
 await settle()
 assert.equal(await evaluate(`manualFixture.requests.filter(r=>r.body.action==='begin').length`),begun,'Cancelling the idle handoff must not acquire control later')
 assert.ok(await evaluate(`manualFixture.requests.filter(r=>r.url.includes('/program?')).every(r=>r.body.action==='pause')`),'Leaving manual mode never resumes the explorer')
 await evaluate(`import('/src/lib/keybinds.ts').then(module=>{window.keybindModule=module;module.setKeybind('manual.forward',{code:'KeyI',ctrl:false,alt:false,shift:false,meta:false})})`)
 await frame();await enter()
 count=await moveCount();await key('KeyW');await settle();await key('KeyW',false)
 assert.equal(await moveCount(),count,'The old movement key stops working after rebinding')
 await key('KeyI');await wait(`manualFixture.moves.length===${count+1}`)
 await evaluate(`keybindModule.setKeybind('manual.forward',{code:'KeyO',ctrl:false,alt:false,shift:false,meta:false})`);await frame()
 await evaluate(`manualFixture.moves[${count}].reply()`);await settle();await key('KeyI',false)
 assert.equal(await moveCount(),count+1,'Changing a binding clears held movement without queueing a repeat')
 await key('KeyO');await wait(`manualFixture.moves.length===${count+2}`);await key('KeyO',false)
 await evaluate(`manualFixture.moves[${count+1}].reply();keybindModule.resetKeybinds()`);await frame()
 await evaluate(`document.querySelector('.manual-control-status button').click()`);await frame()
 assert.deepEqual(errors,[])
 console.log('Manual control passed: safe idle handoff, serialized held keys, stop-on-release/blur, blocked movement, isometric follow, obstruction fading and camera restoration')
}finally{socket.close();await fetch(`${debug}/json/close/${tab.id}`)}
