// Frontend-only real App fixture; never sends commands to real devices.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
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
async function openSettings(){
  await wait(`!document.querySelector('.settings-modal') && document.querySelector('[data-viewport-file-menu]')`)
  await evaluate(`document.querySelector('[data-viewport-file-menu]').focus()`)
 await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
 await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
 await wait(`document.querySelector('[role="menu"]')`)
 await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent==='Settings…').click()`)
 await wait(`document.querySelector('#access-settings') && !document.querySelector('#access-settings').textContent.includes('Loading settings…')`)
}
async function section(title){await evaluate(`(()=>{const button=[...document.querySelectorAll('.settings-section h3 button')].find(button=>button.textContent===${JSON.stringify(title)});if(button.dataset.state!=='open')button.click()})()`);await frame()}
async function submit(label,fields={}){
 await evaluate(`(()=>{const form=[...document.querySelectorAll('#access-settings form')].find(form=>form.getAttribute('aria-label')===${JSON.stringify(label)});for(const [name,value] of Object.entries(${JSON.stringify(fields)})){const input=form.elements.namedItem(name);if(input.type==='checkbox')input.checked=value;else input.value=value}form.requestSubmit()})()`)
 await wait(`document.querySelector('.settings-feedback')?.textContent==='Saved.' || document.querySelector('.settings-feedback')?.getAttribute('role')==='alert'`)
}
const requests=()=>evaluate(`accountFixture.requests`)
try{
 await command('Runtime.enable');await command('Page.bringToFront')
 await command('Emulation.setDeviceMetricsOverride',{width:1200,height:800,deviceScaleFactor:1,mobile:false})
 await command('Page.navigate',{url:`${web}/tests/account.html`})
 await wait(`document.querySelector('#login-controls input[name="password"]')`)
 await evaluate(`(()=>{const form=document.querySelector('#login-controls form');form.elements.namedItem('username').value='tester';form.elements.namedItem('password').value='fixture-password';form.requestSubmit()})()`)
 await wait(`document.querySelector('[data-world-panel-trigger]:not(:disabled)')`)
 await openSettings()
 assert.equal(await evaluate(`document.querySelector('.settings-navigation [aria-checked="true"]').textContent`),'Settings')
 await evaluate(`[...document.querySelectorAll('.settings-navigation button')].find(button=>button.textContent==='Account').click()`);await frame()
 assert.ok(await evaluate(`(()=>{const panels=[...document.querySelectorAll('.settings-view-sections')];return !panels[0].hidden && panels[1].hidden && panels[0].textContent.includes('Minecraft appearance')})()`),'Account details and appearance have their own navigation view')
 await evaluate(`[...document.querySelectorAll('.settings-navigation button')].find(button=>button.textContent==='Settings').click()`);await frame()
 assert.equal(await evaluate(`document.querySelectorAll('#access-settings .lil-gui').length`),0)
 assert.ok(await evaluate(`!!document.querySelector('#access-settings form') && !!document.querySelector('.settings-section h3 button[data-state]')`))
  assert.ok(await evaluate(`![...document.querySelectorAll('.settings-section h3 button')].some(button=>button.textContent==='Server policy' || button.textContent==='Organisation sharing')`),'Members do not see administration forms')
  const adminTab = `document.querySelector('.settings-navigation button[aria-controls="admin-main-view"]')`
  assert.equal(await evaluate(`!!${adminTab}`), false)
  await evaluate(`accountFixture.account.role='owner';accountFixture.account.is_server_admin=true;accountFixture.options.oidc_available=true;accountFixture.settingsDevices=[{id:77,label:'Test turtle'}];window.dispatchEvent(new Event('cc-auth-refresh'))`)
  await wait(`${adminTab} && !document.querySelector('#access-settings').textContent.includes('Loading settings…')`)
 await section('Organisation sharing')
 await submit('Save sharing settings',{share_map:true,share_turtles:true,share_control:false})
 assert.deepEqual(JSON.parse((await requests()).findLast(row=>row.url==='/api/v1/auth/organisation').body),{share_map:true,share_turtles:true,share_control:false})
 await section('Create invitation');await submit('Create invitation',{role:'admin'})
 await wait(`document.querySelector('[aria-label="Generated single-use key"]')?.value==='synthetic-admin-key'`)
 await evaluate(`[...document.querySelectorAll('#access-settings button')].find(button=>button.textContent==='Hide key').click()`)
 assert.ok(await evaluate(`!document.querySelector('[aria-label="Generated single-use key"]')`))
 await section('Issue password-reset key');await submit('Issue reset key',{user:'2'})
 assert.ok((await requests()).some(row=>row.url==='/api/v1/auth/password-reset/2'))
 await section('Manage member role/status');await submit('Save member',{role:'admin',enabled:false})
 assert.deepEqual(JSON.parse((await requests()).findLast(row=>row.url==='/api/v1/auth/members/2').body),{role:'admin',enabled:false})
 await section('Create world')
 await evaluate(`accountFixture.failSettingsPath='/api/v1/auth/worlds'`)
 await submit('Create world',{name:'Settings world',server_address:'play.example.com'})
 assert.ok(await evaluate(`document.querySelector('.settings-feedback[role="alert"]')?.textContent.includes('Synthetic settings failure')`))
 assert.equal(await evaluate(`document.querySelector('form[aria-label="Create world"] input[name="name"]').value`),'Settings world','Failed requests preserve drafts')
 await evaluate(`accountFixture.failSettingsPath=null`);await submit('Create world')
 assert.ok((await requests()).some(row=>row.url==='/api/v1/auth/worlds'&&JSON.parse(row.body).server_address==='play.example.com'))
 await section('Create user account');await submit('Create user',{username:'new-user',password:'synthetic-password-123',organisation:'0',role:'member'})
 assert.equal(JSON.parse((await requests()).findLast(row=>row.url==='/api/v1/auth/users').body).org_id,null)
 assert.equal(await evaluate(`document.querySelector('input[name="password"]').value`),'','Passwords are cleared after submission')
 await section('Bind an OIDC subject to user');await submit('Bind identity',{user:'2',subject:'synthetic-subject'})
 assert.equal(JSON.parse((await requests()).findLast(row=>row.url==='/api/v1/auth/oidc/users/2').body).subject,'synthetic-subject')
   await section('Server policy');await submit('Save server policy',{blocks_per_minute:'40000'})
   const policyRequest = (await requests()).findLast(
     row => row.url === '/api/v1/auth/server' && row.method === 'PUT'
   )
   const savedPolicy = JSON.parse(policyRequest.body)
   assert.equal(savedPolicy.blocks_per_minute, 40000)
   assert.equal(savedPolicy.blocks_per_user, 0)
   assert.equal(savedPolicy.blocks_per_org, 0)
  await evaluate(`accountFixture.legacyExplorationSettings=true;${adminTab}.click()`)
  const limitsError = `document.querySelector('#admin-main-view [role="alert"]')`
  await wait(`${limitsError}?.textContent.includes('backend doesn’t support exploration limits yet')`)
  await evaluate(`accountFixture.legacyExplorationSettings=false;${limitsError}.querySelector('button').click()`)
  const limitsForm = `document.querySelector('#admin-main-view form')`
  await wait(limitsForm)
  assert.deepEqual(await evaluate(`[...${limitsForm}.querySelectorAll('input')].map(input=>input.valueAsNumber)`),[0,0])
  await evaluate(`${limitsForm}.elements.exploration_run_minutes.value='20';
    ${limitsForm}.elements.exploration_cube_cells.value='200000';
    ${limitsForm}.requestSubmit()`)
  await wait(`document.querySelector('#admin-main-view [role="status"]')?.textContent==='Exploration limits saved.'`)
  assert.deepEqual(JSON.parse((await requests()).findLast(row=>
    row.url==='/api/v1/exploration/settings'&&row.method==='PUT').body),
    {exploration_run_minutes:20,exploration_cube_cells:200000})
  await evaluate(`[...document.querySelectorAll('.settings-navigation button')].find(button=>button.textContent==='Settings').click()`)
 await section('Turtle credentials')
 await evaluate(`[...document.querySelectorAll('#access-settings button')].find(button=>button.textContent==='Revoke credential').click()`)
 await wait(`document.querySelector('[role="alertdialog"]')`)
 assert.ok(!(await requests()).some(row=>row.url==='/api/v1/devices/77/revoke'),'Revocation requires confirmation')
 await evaluate(`[...document.querySelectorAll('[role="alertdialog"] button')].find(button=>button.textContent==='Cancel').click()`);await frame()
 await evaluate(`[...document.querySelectorAll('#access-settings button')].find(button=>button.textContent==='Revoke credential').click()`)
 await wait(`document.querySelector('[role="alertdialog"]')`)
 await evaluate(`[...document.querySelectorAll('[role="alertdialog"] button')].find(button=>button.textContent==='Confirm revocation').click()`)
 await wait(`accountFixture.requests.some(row=>row.url==='/api/v1/devices/77/revoke')`)
  const accountReads=async()=>(await requests()).filter(({url,method})=>
    method==='GET' && (url.startsWith('/api/v1/auth/') || url.startsWith('/api/v1/computers/?'))).length
  const beforeViews=await accountReads()
 await evaluate(`[...document.querySelectorAll('.settings-navigation button')].find(button=>button.textContent==='Keybinds').click()`);await frame()
 assert.ok(await evaluate(`document.querySelector('#settings-main-view').hidden && !document.querySelector('#keybinds-main-view').hidden && document.querySelector('.keybind-settings').textContent.includes('Regular cursor')`),'Navigation switches from settings to keybinds')
 assert.ok(await evaluate(`(()=>{const nav=document.querySelector('.settings-navigation').getBoundingClientRect(),main=document.querySelector('.settings-modal-body').getBoundingClientRect();return nav.right<=main.left && nav.top===main.top})()`),'Navigation is left of the main settings panel')
  assert.equal(await accountReads(),beforeViews,'Switching settings views does not reload account data')
 await command('Emulation.setDeviceMetricsOverride',{width:390,height:800,deviceScaleFactor:1,mobile:false});await frame()
 assert.ok(await evaluate(`document.querySelector('.settings-modal-body').scrollWidth<=document.querySelector('.settings-modal-body').clientWidth`),'Keybinds fit the mobile main panel')
 await evaluate(`[...document.querySelectorAll('.settings-navigation button')].find(button=>button.textContent==='Settings').click()`);await frame()
 assert.ok(await evaluate(`document.documentElement.scrollWidth<=390 && document.querySelector('.settings-modal').scrollWidth<=document.querySelector('.settings-modal').clientWidth`),'Expanded settings fit mobile without horizontal overflow')
 for(const width of [390,1200]){
  await command('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:false});await frame()
   for(const view of ['Settings','Account','Keybinds','Admin']){
    await evaluate(`[...document.querySelectorAll('.settings-navigation button')].find(button=>button.textContent===${JSON.stringify(view)}).click()`);await frame()
    if(view==='Admin'){
     await wait(limitsForm)
     assert.deepEqual(await evaluate(`[...${limitsForm}.querySelectorAll('input')].map(input=>input.valueAsNumber)`),[20,200000])
    }
   assert.ok(await evaluate(`(()=>{const body=document.querySelector('.settings-modal-body');return body.scrollWidth<=body.clientWidth && getComputedStyle(body).overflowX==='hidden' && getComputedStyle(body).overflowY==='auto'})()`),`${view} has no horizontal overflow at ${width}px`)
  }
 }
 await evaluate(`document.querySelector('[aria-label="Close settings"]').click()`);await frame()
 await evaluate(`accountFixture.failSettingsPath='/api/v1/computers/?world_id=1&dimension=minecraft%3Aoverworld'`)
 await openSettings()
 await wait(`document.querySelector('#access-settings [role="alert"]')?.textContent.includes('Synthetic settings failure')`)
 await evaluate(`accountFixture.failSettingsPath=null;[...document.querySelectorAll('#access-settings button')].find(button=>button.textContent==='Retry loading settings').click()`)
 await wait(`!document.querySelector('#access-settings [role="alert"]') && [...document.querySelectorAll('#access-settings option')].some(option=>option.textContent.includes('Test turtle'))`)
 const before=(await requests()).filter(row=>row.url==='/api/v1/enrollment-keys').length
 await evaluate(`accountFixture.holdSettingsPath='/api/v1/enrollment-keys';(()=>{const button=[...document.querySelectorAll('#access-settings button')].find(button=>button.textContent==='Generate turtle key (30 min)');button.click();button.click()})()`)
 await wait(`typeof accountFixture.replySettings==='function'`)
 assert.equal((await requests()).filter(row=>row.url==='/api/v1/enrollment-keys').length,before+1,'Pending actions suppress duplicate requests')
 await evaluate(`document.querySelector('[aria-label="Close settings"]').click();accountFixture.replySettings();accountFixture.holdSettingsPath=null`);await frame()
 await openSettings()
 assert.ok(await evaluate(`!document.querySelector('[aria-label="Generated single-use key"]')`),'Late key responses do not leak into a reopened settings dialog')
 await evaluate(`document.querySelector('[aria-label="Close settings"]').click()`)
 assert.deepEqual(errors,[])
  console.log('Radix settings passed: member/admin gating, exploration limits, account policy, revocation confirmation and mobile layout')
}finally{socket.close();await fetch(`${debug}/json/close/${tab.id}`)}
