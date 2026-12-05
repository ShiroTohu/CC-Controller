// Requires isolated remote-api-server.py on 18080, Vite 15173 and CDP 19222.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(new URL('../../frontend/package.json',import.meta.url)),{WebSocket}=require('ws')
const web=process.env.SMOKE_WEB||'http://127.0.0.1:15173',debug=process.env.SMOKE_DEBUGGER||'http://127.0.0.1:19222',remote='http://127.0.0.1:18080'
const tab=await(await fetch(`${debug}/json/new?about:blank`,{method:'PUT'})).json(),socket=new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve=>socket.on('open',resolve))
let id=0;const pending=new Map(),errors=[],requests=[],responses=[],sockets=[]
socket.on('message',raw=>{const event=JSON.parse(raw);if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.text);if(event.method==='Network.requestWillBeSent')requests.push(event.params.request);if(event.method==='Network.responseReceived')responses.push(event.params.response);if(event.method==='Network.webSocketCreated')sockets.push(event.params.url);const item=pending.get(event.id);if(!item)return;pending.delete(event.id);clearTimeout(item.timer);event.error?item.reject(new Error(JSON.stringify(event.error))):item.resolve(event.result)})
function command(method,params={}){return new Promise((resolve,reject)=>{const current=++id,timer=setTimeout(()=>reject(new Error(method+' timed out')),20000);pending.set(current,{resolve,reject,timer});socket.send(JSON.stringify({id:current,method,params}))})}
async function evaluate(expression){const result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));return result.result.value}
const frame=()=>evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
async function wait(condition){const end=Date.now()+20000;while(Date.now()<end){try{if(await evaluate(`Boolean(${condition})`))return}catch(error){if(!/navigated|context|Cannot find|closed/i.test(error.message))throw error}await new Promise(resolve=>setTimeout(resolve,50))}throw new Error(condition+' : '+await evaluate('document.body.innerText'))}
async function fill(selector,value){await evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await frame()}
try{
 await command('Runtime.enable');await command('Network.enable');await command('Page.bringToFront')
 await command('Emulation.setDeviceMetricsOverride',{width:1200,height:800,deviceScaleFactor:1,mobile:false})
 await command('Storage.clearDataForOrigin',{origin:web,storageTypes:'local_storage,cookies'})
 await command('Page.navigate',{url:`${web}/tests/remote-api.html`})
 await wait(`document.querySelector('.server-connection button')`)
 await evaluate(`localStorage.removeItem('cc-controller.api-server')`)
 // This fixture has no local API: connection controls must work even during failure.
 await evaluate(`document.querySelector('.server-connection > button').click()`);await frame()
 await fill('input[name="api_server"]','ftp://invalid.example')
 await evaluate(`document.querySelector('form[aria-label="Server connection"]').requestSubmit()`)
 await wait(`document.querySelector('.server-connection [role="alert"]')`)
 assert.equal(await evaluate(`localStorage.getItem('cc-controller.api-server')`),null,'Invalid input is not saved')
 await fill('input[name="api_server"]',`${remote}/api/v1`)
 await evaluate(`document.querySelector('form[aria-label="Server connection"]').requestSubmit()`)
 await wait(`document.querySelector('#login-controls input[name="username"]')`)
 assert.equal(await evaluate(`location.origin`),web,'Connecting never navigates away from the frontend')
 assert.equal(await evaluate(`localStorage.getItem('cc-controller.api-server')`),remote)
 await fill('input[name="username"]','remote-admin');await fill('input[name="password"]','synthetic-remote-password')
 await evaluate(`document.querySelector('#login-controls form').requestSubmit()`)
 await wait(`document.querySelector('[data-world-panel-trigger]:not(:disabled)')?.textContent.includes('Remote world')`)
 assert.ok(sockets.some(url=>url.startsWith(remote.replace('http:','ws:')+'/client/ws?')),'Live WebSocket uses the selected API')
 // A mutating request proves CSRF works without reading the other origin's cookies.
 await evaluate(`document.querySelector('[data-world-panel-trigger]').click()`)
 await wait(`document.querySelector('[data-create-world-trigger]')`)
 await evaluate(`document.querySelector('[data-create-world-trigger]').click()`)
 await fill('[aria-label="World name"]','Created remotely')
 await evaluate(`document.querySelector('.world-pullup-create').requestSubmit()`)
 await wait(`document.querySelector('[data-world-panel-trigger]')?.textContent.includes('Created remotely')`)
 const post=requests.find(row=>row.url===remote+'/api/v1/auth/worlds'&&row.method==='POST')
 assert.ok(Object.keys(post.headers).some(key=>key.toLowerCase()==='x-csrf-token'),'Remote writes carry the API session CSRF token')
 assert.ok(responses.some(row=>row.url===remote+'/api/v1/auth/login'&&row.status===200))
 assert.ok(!requests.some(row=>row.url.startsWith(web+'/api/')&&row.method==='POST'),'No credentials or writes are sent to the frontend host')
 await command('Page.reload');await wait(`document.querySelector('[data-world-panel-trigger]:not(:disabled)')`)
 assert.equal(await evaluate(`localStorage.getItem('cc-controller.api-server')`),remote,'Server preference survives reload')
 // Expire just the UI to expose the connection section; restoring the default clears state.
 await evaluate(`window.dispatchEvent(new Event('cc-auth-expired'))`)
 await wait(`document.querySelector('#login-controls .server-connection > button')`)
 await evaluate(`document.querySelector('#login-controls .server-connection > button').click()`);await frame()
 await command('Emulation.setDeviceMetricsOverride',{width:390,height:800,deviceScaleFactor:1,mobile:false});await frame()
 assert.ok(await evaluate(`document.documentElement.scrollWidth<=390`),'Connection settings fit mobile')
 await evaluate(`[...document.querySelectorAll('.server-connection button')].find(button=>button.textContent==='Use this website’s API').click()`)
 await wait(`document.querySelector('.login-page .server-connection')`)
 assert.equal(await evaluate(`localStorage.getItem('cc-controller.api-server')`),null)
 assert.ok(await evaluate(`!document.querySelector('.authenticated-map')`),'Switching clears the previous private workspace')
 assert.deepEqual(errors,[])
 console.log('Remote API passed: offline recovery, validation, retained frontend origin, real CORS login/CSRF/write/WebSocket, reload persistence, mobile and default reset')
}finally{socket.close();await fetch(`${debug}/json/close/${tab.id}`)}
