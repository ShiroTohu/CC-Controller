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
const wait=condition=>evaluate(`new Promise((resolve,reject)=>{const end=performance.now()+15000;function check(){if(${condition})return resolve(true);if(performance.now()>end)return reject(new Error(${JSON.stringify(condition)}));requestAnimationFrame(check)}check()})`)
try{
 await command('Runtime.enable');await command('Page.bringToFront')
 await command('Emulation.setDeviceMetricsOverride',{width:1000,height:800,deviceScaleFactor:1,mobile:false})
 await command('Page.navigate',{url:`${web}/tests/turtle-motion.html`})
 await wait(`window.motionRig?.().controls && window.motionFixture`)
 await evaluate(`window.turtleBody=()=>{let body;motionRig().scene.traverse(node=>{if(node.userData.viewportKind==='turtle')body=node});return body}`)
 await wait(`turtleBody()?.children[0]`);await frame()
 await evaluate(`motionFixture.setComputer({...motionFixture.initial,z:-1,direction:'east'})`)
 const samples=await evaluate(`new Promise(resolve=>{const result=[],start=performance.now();function sample(){const body=turtleBody();result.push({z:body.position.z,yaw:body.children[0].rotation.y});if(performance.now()-start>500)return resolve(result);requestAnimationFrame(sample)}requestAnimationFrame(sample)})`)
 assert.ok(samples.some(sample=>sample.z<-.01&&sample.z>-.99),'Normal movement renders intermediate positions instead of teleporting')
 assert.ok(samples.some(sample=>sample.yaw<-.01&&sample.yaw>-Math.PI/2+.01),'Turns are smoothly interpolated too')
 assert.ok(samples.every(sample=>sample.z>=-1&&sample.z<=0),'Movement does not overshoot')
 await wait(`Math.abs(turtleBody().position.z+1)<.001`)
 await evaluate(`motionFixture.setManual(true)`);await frame()
 await evaluate(`motionFixture.setComputer({...motionFixture.initial,z:-2})`)
 const follow=await evaluate(`new Promise(resolve=>{const result=[],start=performance.now();function sample(){const body=turtleBody(),rig=motionRig();result.push({z:body.position.z,error:rig.controls.target.distanceTo(body.position)});if(performance.now()-start>400)return resolve(result);requestAnimationFrame(sample)}requestAnimationFrame(sample)})`)
 assert.ok(follow.some(sample=>sample.z<-1.01&&sample.z>-1.99),'Manual movement interpolates')
 assert.ok(follow.every(sample=>sample.error<.00001),'Manual camera follows the identical rendered position without a second chase animation')
 await evaluate(`motionFixture.setLive(false);motionFixture.setComputer({...motionFixture.initial,x:100})`);await frame()
 assert.equal(await evaluate(`turtleBody().position.x`),100,'Offline/large corrections snap to authoritative position instead of replaying old movement')
 assert.deepEqual(errors,[])
 console.log('Turtle motion passed: smooth translation and turns, bounded interpolation, manual camera synchronization and correction snapping')
}finally{socket.close();await fetch(`${debug}/json/close/${tab.id}`)}
