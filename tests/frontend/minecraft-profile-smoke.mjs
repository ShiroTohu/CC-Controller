// Frontend-only fixture. No Mojang traffic or real credentials.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const require=createRequire(new URL('../../frontend/package.json',import.meta.url))
const {WebSocket}=require('ws')
const web=process.env.SMOKE_WEB || 'http://127.0.0.1:15173'
const debug=process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:19222'
const tab=await(await fetch(`${debug}/json/new?about:blank`,{method:'PUT'})).json()
const socket=new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve=>socket.on('open',resolve))
const pending=new Map(),errors=[],urls=[]
const skin=readFileSync(new URL('../../frontend/src/renderer/tests/skin-fixture.png',import.meta.url)).toString('base64')
let id=0,onLoad
socket.on('message',raw=>{
  const event=JSON.parse(raw)
  if(event.method==='Page.loadEventFired' && onLoad){onLoad();onLoad=undefined}
  if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.text)
  if(event.method==='Network.requestWillBeSent')urls.push(event.params.request.url)
  if(event.method==='Fetch.requestPaused')void command('Fetch.fulfillRequest',{
    requestId:event.params.requestId,responseCode:200,
    responseHeaders:[{name:'Content-Type',value:'image/png'}],body:skin
  })
  const entry=pending.get(event.id)
  if(!entry)return
  pending.delete(event.id);clearTimeout(entry.timer)
  event.error?entry.reject(new Error(JSON.stringify(event.error))):entry.resolve(event.result)
})
function command(method,params={}){
  return new Promise((resolve,reject)=>{
    const current=++id,timer=setTimeout(()=>reject(new Error(`Timeout ${method}`)),15000)
    pending.set(current,{resolve,reject,timer});socket.send(JSON.stringify({id:current,method,params}))
  })
}
async function evaluate(expression){
  const result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})
  assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails))
  return result.result.value
}
const act=expression=>evaluate(`${expression};new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
const waitFor=condition=>evaluate(`new Promise((resolve,reject)=>{const deadline=performance.now()+10000;function check(){if(${condition})return resolve(true);if(performance.now()>deadline)return reject(new Error('Minecraft profile did not settle: '+document.body.innerText+' requests='+JSON.stringify(window.profileRequests)));requestAnimationFrame(check)}check()})`)
async function key(key,code=key,windowsVirtualKeyCode=key==='Enter'?13:27){
  await command('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode,...(key==='Enter'?{text:'\r'}:{})})
  await command('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode})
  await act('true')
}
const imageReady=()=>waitFor(`document.querySelector('[data-minecraft-profile-trigger] .minecraft-face-base') && [...document.querySelectorAll('[data-minecraft-profile-trigger] .minecraft-face img')].every(image=>image.complete && image.naturalWidth===64)`)
const screenshot=async()=>{
  const clip=await evaluate(`(()=>{const r=document.querySelector('[data-minecraft-profile-trigger] .minecraft-face').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()`)
  return (await command('Page.captureScreenshot',{format:'png',clip})).data
}
const profile={uuid:'0123456789abcdef0123456789abcdef',username:'MinecraftName',show_hat:true,has_skin:true,skin_version:'cached-1',updated_at:123}
const updateButton=`[...document.querySelectorAll('.minecraft-appearance button')].find(button=>button.textContent==='Update skin')`
async function openProfile(){
  await act(`document.querySelector('[data-minecraft-profile-trigger]').focus()`)
  await key('Enter')
  await waitFor(`document.querySelector('.minecraft-profile-panel')`)
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.minecraft-profile-panel button')].map(button=>button.textContent)`),['Account settings','Log out'],'Profile menu contains only account settings and logout')
  await act(`[...document.querySelectorAll('.minecraft-profile-panel button')].find(button=>button.textContent==='Account settings').click()`)
  await waitFor(`document.querySelector('#access-settings')`)
  assert.equal(await evaluate(`document.querySelector('.settings-navigation [aria-checked="true"]').textContent`),'Account','Profile menu opens the dedicated Account view')
  assert.ok(await evaluate(`(()=>{const headings=[...document.querySelectorAll('.settings-section h3 button')].map(button=>button.textContent);return headings.indexOf('Minecraft appearance')===headings.indexOf('Account')+1})()`),'Minecraft appearance is directly below Account in Settings')
  await act(`[...document.querySelectorAll('.settings-section h3 button')].find(button=>button.textContent==='Minecraft appearance').click()`)
  await waitFor(`document.querySelector('.minecraft-appearance input[aria-label="Minecraft username or UUID"]') && !document.querySelector('.minecraft-appearance input[aria-label="Minecraft username or UUID"]').disabled`)
}
try {
  await command('Runtime.enable');await command('Page.enable');await command('Network.enable')
  await command('Fetch.enable',{patterns:[{urlPattern:'*/api/v1/auth/minecraft-profile/skin*'}]})
  await command('Page.bringToFront')
  await command('Emulation.setDeviceMetricsOverride',{width:800,height:600,deviceScaleFactor:1,mobile:false})
  const loaded=new Promise(resolve=>{onLoad=resolve})
  await command('Page.navigate',{url:`${web}/tests/minecraft-profile.html`})
  await loaded
  await imageReady()
  assert.equal(await evaluate(`document.querySelector('.viewport-account-username').textContent`),'SignInName')
  assert.ok(await evaluate(`(()=>{const button=document.querySelector('[data-minecraft-profile-trigger]'),face=button.querySelector('.minecraft-face'),bar=document.querySelector('.viewport-toolbar').getBoundingClientRect(),name=button.querySelector('.viewport-account-username').getBoundingClientRect(),r=button.getBoundingClientRect(),avatar=face.getBoundingClientRect();return bar.right-r.right<=11 && name.left>=r.left && name.right<avatar.left && avatar.right<=r.right && getComputedStyle(face).borderRadius==='0px' && getComputedStyle(face).imageRendering==='pixelated'})()`),'Name and square avatar share one continuous button at the far right')
  const steve=await screenshot()
  assert.equal(await evaluate(`window.profileRequests.filter(request=>request.method==='PUT').length`),0)
  await openProfile()
  assert.ok(await evaluate(`!document.querySelector('.minecraft-appearance').textContent.includes('Java Edition appearance only') && !document.querySelector('.minecraft-profile-note')`),'Appearance omits the removed explanatory note')
  await act(`(()=>{const input=document.querySelector('[aria-label="Minecraft username or UUID"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'MinecraftName');input.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  await act(`${updateButton}.click();${updateButton}?.click()`)
  assert.equal(await evaluate(`window.profileRequests.filter(request=>request.method==='PUT').length`),1,'Duplicate clicks must not issue multiple skin updates')
  assert.equal(await evaluate(`document.querySelector('.minecraft-appearance button[type="submit"]').disabled`),true)
  await act(`window.replyProfileUpdate(${JSON.stringify(profile)})`)
  await waitFor(`document.querySelector('[data-minecraft-profile-trigger] img').getAttribute('src').includes('/api/v1/auth/minecraft-profile/skin')`)
  await imageReady()
  assert.equal(await evaluate(`document.querySelector('.viewport-account-username').textContent`),'SignInName','Minecraft identity must not replace the website username')
  assert.ok(await evaluate(`(()=>{const face=document.querySelector('[data-minecraft-profile-trigger] .minecraft-face'),base=face.querySelector('.minecraft-face-base').getBoundingClientRect(),hat=face.querySelector('.minecraft-face-hat').getBoundingClientRect(),r=face.getBoundingClientRect();return r.width===20 && base.width===160 && base.left===r.left-20 && base.top===r.top-20 && hat.left===r.left-100 && hat.top===r.top-20})()`),'The texture atlas must be cropped to the 8x8 face and correct hat region')
  const withHat=await screenshot()
  assert.notEqual(withHat,steve,'Cached skin must replace the Steve face')
  await act(`document.querySelector('.minecraft-hat-option input').click()`)
  await waitFor(`!document.querySelector('.minecraft-appearance input[type="checkbox"]').disabled && !document.querySelector('[data-minecraft-profile-trigger] .minecraft-face-hat')`)
  const withoutHat=await screenshot()
  assert.notEqual(withoutHat,withHat,'Hat toggle must change the rendered pixels')
  await act(`${updateButton}.click()`)
  await act(`window.replyProfileUpdate({detail:'Mojang unavailable'},503)`)
  await waitFor(`document.querySelector('.minecraft-appearance [role="alert"]')`)
  assert.equal(await screenshot(),withoutHat,'Failed updates must preserve the cached face')
  await key('Escape')
  const reloaded=new Promise(resolve=>{onLoad=resolve})
  await command('Page.reload');await reloaded
  await imageReady()
  assert.equal(await evaluate(`document.querySelectorAll('[data-minecraft-profile-trigger] .minecraft-face-hat').length`),0,'Hat choice must survive reload')
  assert.equal(await evaluate(`window.profileRequests.filter(request=>request.method==='PUT').length`),0,'Reload must read the database cache, not update the skin')
  await openProfile()
  await act(`[...document.querySelectorAll('.minecraft-appearance button')].find(button=>button.textContent==='Use Steve').click()`)
  await waitFor(`document.querySelector('[data-minecraft-profile-trigger] img').getAttribute('src').includes('steve_texture')`)
  await imageReady()
  await act(`document.querySelector('.minecraft-hat-option input').click()`)
  await waitFor(`document.querySelector('[data-minecraft-profile-trigger] .minecraft-face-hat')`)
  await imageReady()
  await key('Escape')
  await act(`document.activeElement?.blur()`)
  assert.equal(await screenshot(),steve)
  await openProfile()
  await act(`(()=>{const input=document.querySelector('[aria-label="Minecraft username or UUID"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'MinecraftName');input.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  await act(`${updateButton}.click();window.switchProfileAccount(2)`)
  await waitFor(`document.querySelector('.viewport-account-username').textContent==='SecondAccount'`)
  await act(`window.replyProfileUpdate(${JSON.stringify(profile)})`)
  assert.ok(await evaluate(`document.querySelector('[data-minecraft-profile-trigger] img').getAttribute('src').includes('steve_texture')`),'An old account response must not leak into a new account')
  assert.equal(await evaluate('window.mapPointerDown || false'),false)
  assert.ok(!urls.some(url=>/mojang\.com|minecraftservices\.com|textures\.minecraft\.net/.test(url)),'Browser must never contact Mojang or texture hosts directly')
  assert.deepEqual(errors,[])
  console.log('Minecraft profile browser check passed: square face crop, sign-in name, manual update, cache, hat, failure preservation and account isolation')
} finally {socket.close();await fetch(`${debug}/json/close/${tab.id}`)}
