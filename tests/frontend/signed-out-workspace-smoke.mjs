// Synthetic auth/world responses only; no real account or map is touched.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { WebSocket } = require('ws')
const web = process.env.SMOKE_WEB || 'http://127.0.0.1:15173'
const debug = process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:19222'
const tab = await (await fetch(`${debug}/json/new?about:blank`, {method:'PUT'})).json()
const socket = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve => socket.on('open', resolve))
let id = 0
const pending = new Map()
socket.on('message', raw => {
  const event = JSON.parse(raw), entry = pending.get(event.id)
  if (!entry) return
  pending.delete(event.id); clearTimeout(entry.timer)
  event.error ? entry.reject(new Error(JSON.stringify(event.error))) : entry.resolve(event.result)
})
function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const current = ++id, timer = setTimeout(() => reject(new Error(`Timeout ${method}`)), 15000)
    pending.set(current, {resolve,reject,timer}); socket.send(JSON.stringify({id:current,method,params}))
  })
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', {expression,awaitPromise:true,returnByValue:true})
  assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
  return result.result.value
}
const wait = condition => evaluate(`new Promise((resolve,reject)=>{const deadline=performance.now()+10000;function check(){if(${condition})return resolve(true);if(performance.now()>deadline)return reject(new Error(${JSON.stringify(condition)}+' : '+document.body.innerText));requestAnimationFrame(check)}check()})`)
async function checkShell() {
  assert.equal(await evaluate(`!!document.querySelector('#device-explorer') && !!document.querySelector('[aria-label="Device logs"]') && !!document.querySelector('.selected-device-diagnostics') && !!document.querySelector('.viewport-toolbar') && document.querySelectorAll('.world-layout > .panel-resizer').length===2`), true)
  assert.equal(await evaluate(`document.querySelectorAll('.world-viewport canvas').length`), 0)
  assert.equal(await evaluate(`document.querySelector('.world-footer').textContent`), 'Blocks: 0Turtles: 0Vertices: 0v1.0.0')
  assert.ok(await evaluate(`(()=>{const footer=document.querySelector('.world-footer').getBoundingClientRect(),info=document.querySelector('.world-footer-information').getBoundingClientRect(),divider=document.querySelector('.world-footer-divider'),rule=divider.getBoundingClientRect(),version=document.querySelector('.app-version').getBoundingClientRect();return Math.abs(footer.right-version.right-12)<2 && info.right<rule.left && rule.right<version.left && Math.abs(rule.width-1)<.1 && rule.height>8 && divider.getAttribute('aria-orientation')==='vertical' && rule.left-info.right<=13 && version.left-rule.right<=13})()`),'Footer information is grouped on the right, separated from the far-right version by a vertical rule')
  assert.equal(await evaluate(`document.querySelector('.viewport-account-action').textContent`), 'Login')
  assert.equal(await evaluate(`document.querySelector('.viewport-account-controls').parentElement.className`), 'viewport-toolbar')
  assert.equal(await evaluate(`!!document.querySelector('.viewport-avatar') || !!document.querySelector('.viewport-toolbar [data-world-selector]') || !!document.querySelector('#device-explorer [aria-label="Account"]') || !!document.querySelector('[data-theme-selector]')`), false, 'Logged-out account controls contain only Login in the toolbar')
  assert.equal(await evaluate(`document.querySelector('#device-explorer [data-world-panel-trigger]').disabled`), true, 'The signed-out world strip never opens private world selection')
  assert.equal(await evaluate(`document.body.innerText.includes('Private folder') || document.body.innerText.includes('Private world')`), false)
}
try {
  await command('Page.bringToFront')
  await command('Emulation.setDeviceMetricsOverride', {width:1200,height:800,deviceScaleFactor:1,mobile:false})
  await command('Page.navigate', {url:`${web}/tests/signed-out-workspace.html`})
  await wait(`document.querySelector('.signed-out-workspace')`)
  await wait(`document.querySelector('[role="dialog"] input[name="username"]')`)
  await wait(`document.querySelector('.login-hero img')?.complete && document.querySelector('.login-hero img').naturalWidth>0`)
  assert.equal(await evaluate(`document.querySelectorAll('#login-controls .lil-gui').length`), 0, 'Login uses Radix forms, not lil-gui')
  assert.equal(await evaluate(`document.querySelector('.login-hero-version').textContent`), 'v1.0.0')
  assert.ok(await evaluate(`(()=>{const hero=document.querySelector('.login-hero').getBoundingClientRect(),form=document.querySelector('.login-modal-form').getBoundingClientRect(),version=document.querySelector('.login-hero-version').getBoundingClientRect();return hero.bottom<=form.top+1 && version.top>=hero.top && version.right<=hero.right && version.right>hero.right-24})()`), 'Hero is above the form with version at top right')
  assert.ok(await evaluate(`(()=>{const footer=document.querySelector('.world-footer').getBoundingClientRect(),version=document.querySelector('.app-version').getBoundingClientRect();return Math.abs(footer.right-version.right-12)<2})()`), 'Footer version is right aligned')
  assert.equal(await evaluate(`document.querySelector('[role="dialog"]').contains(document.activeElement)`), true, 'Modal receives focus')
  for (let i=0;i<10;i++) {
    await command('Input.dispatchKeyEvent', {type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
    await command('Input.dispatchKeyEvent', {type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
    assert.equal(await evaluate(`document.querySelector('[role="dialog"]').contains(document.activeElement)`), true, 'Keyboard focus stays inside the modal')
  }
  await command('Input.dispatchKeyEvent', {type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  await command('Input.dispatchKeyEvent', {type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  await wait(`!document.querySelector('[role="dialog"]')`)
  await checkShell()
  assert.deepEqual(await evaluate(`window.requests.filter(r=>!['/api/v1/auth/options','/api/v1/auth/me'].includes(r.url))`), [])
  assert.equal(await evaluate('window.sockets.length'), 0)
  const width = await evaluate(`document.querySelector('#device-explorer').getBoundingClientRect().width`)
  await evaluate(`document.querySelector('.diagnostics-resizer').focus()`)
  await command('Input.dispatchKeyEvent', {type:'keyDown',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37})
  await command('Input.dispatchKeyEvent', {type:'keyUp',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37})
  await wait(`document.querySelector('#device-explorer').getBoundingClientRect().width > ${width}`)
  await evaluate(`document.querySelector('.viewport-account-action').click()`)
  await wait(`document.querySelector('#login-controls input[name="username"]')`)
  assert.equal(await evaluate(`!!document.querySelector('[role="dialog"] #login-controls')`), true)
  await evaluate(`(()=>{window.rejectLogin=true;const form=document.querySelector('#login-controls form');form.elements.namedItem('username').value='tester';form.elements.namedItem('password').value='wrong-password';form.requestSubmit()})()`)
  await wait(`document.querySelector('#login-controls [role="alert"]')?.textContent.includes('Invalid username or password')`)
  assert.equal(await evaluate(`document.querySelector('#login-controls input[name="password"]').value`), '')
  await evaluate(`window.rejectLogin=false`)
  await evaluate(`(()=>{for(const [name,value] of [['username','tester'],['password','test-password']]){const input=document.querySelector('#login-controls input[name="'+name+'"]');input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))}document.querySelector('#login-controls form').requestSubmit()})()`)
  await wait(`document.querySelector('.world-viewport canvas') && document.body.innerText.includes('Private folder')`)
  assert.equal(await evaluate(`!!document.querySelector('[role="dialog"]')`), false)
  assert.equal(await evaluate('window.sockets.length'), 1)
  assert.equal(await evaluate(`!!document.querySelector('.viewport-toolbar .viewport-avatar') && !!document.querySelector('#device-explorer [data-world-selector]') && !document.querySelector('.viewport-toolbar [data-world-selector]')`), true)
  await evaluate(`window.signedIn=false;window.dispatchEvent(new Event('cc-auth-expired'))`)
  await wait(`document.querySelector('.signed-out-workspace')`)
  await wait(`document.querySelector('[role="dialog"]')`)
  await checkShell()
  assert.equal(await evaluate('window.sockets.every(socket=>socket.closed)'), true)
  assert.ok(await evaluate(`document.querySelector('#device-explorer').getBoundingClientRect().width > ${width}`), 'Panel sizing survives sign-in/session expiry')
  for (const width of [390,1200]) {
    await command('Emulation.setDeviceMetricsOverride', {width,height:800,deviceScaleFactor:1,mobile:width<500})
    await wait(`document.querySelector('.world-layout').clientWidth===${width}`)
    await checkShell()
    assert.ok(await evaluate(`(()=>{const r=document.querySelector('[role="dialog"]').getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight})()`), 'Login modal fits desktop and mobile')
    assert.ok(await evaluate(`(()=>{const row=document.querySelector('.login-tools-row'),buttons=row.querySelectorAll('.auth-tools-toggle'),left=buttons[0].getBoundingClientRect(),right=buttons[1].getBoundingClientRect();return Math.abs(left.top-right.top)<1 && right.left>=left.right && right.right<=row.getBoundingClientRect().right+1})()`),'Server connection sits to the right of Account tools on desktop and mobile')
  }
  for (const mode of ['both','oidc']) {
    await command('Page.navigate', {url:`${web}/tests/signed-out-workspace.html?mode=${mode}`})
    await wait(`document.querySelector('[role="dialog"]') && [...document.querySelectorAll('#login-controls button')].some(b=>b.textContent==='Continue with SSO')`)
    assert.equal(await evaluate(`!!document.querySelector('#login-controls input[name="password"]')`), mode==='both')
    await evaluate(`[...document.querySelectorAll('#login-controls button')].find(b=>b.textContent==='Continue with SSO').click()`)
    await wait(`window.requests.some(r=>r.url==='/api/v1/auth/oidc/start' && r.method==='POST')`)
  }
  await command('Page.navigate', {url:`${web}/tests/signed-out-workspace.html?registration=invite&mode=both`})
  await wait(`document.querySelector('#login-controls .auth-tools-toggle')`)
  await evaluate(`document.querySelector('.auth-tools-toggle').click()`)
  await wait(`document.querySelectorAll('.account-tools form').length===3`)
  assert.equal(await evaluate(`document.querySelectorAll('#login-controls .lil-gui').length`), 0)
  await evaluate(`(()=>{const form=document.querySelector('.account-tools form');for(const [name,value] of Object.entries({username:'new-user',password:'long-test-password',invitation:'synthetic-invite'}))form.elements.namedItem(name).value=value;form.requestSubmit()})()`)
  await wait(`document.querySelector('.account-tools [role="status"]')?.textContent.includes('Account created')`)
  assert.equal(await evaluate(`window.requests.find(r=>r.url==='/api/v1/auth/register').body.invitation`), 'synthetic-invite')
  assert.ok(await evaluate(`[...document.querySelectorAll('.account-tools input[type="password"]')].every(input=>input.value==='')`))
  await evaluate(`(()=>{const form=[...document.querySelectorAll('.account-tools form')].find(f=>f.querySelector('h3').textContent==='Reset password');form.elements.namedItem('key').value='synthetic-reset';form.elements.namedItem('password').value='long-test-password';form.requestSubmit()})()`)
  await wait(`document.querySelector('.account-tools [role="status"]')?.textContent.includes('Password reset')`)
  assert.deepEqual(await evaluate(`window.requests.find(r=>r.url==='/api/v1/auth/password/reset').body`), {key:'synthetic-reset',password:'long-test-password'})
  await evaluate(`(()=>{const input=document.querySelector('.account-tools input[name="key"]');input.value='unsent-secret';document.querySelector('.auth-tools-toggle').click()})()`)
  await wait(`!document.querySelector('.account-tools')`)
  await evaluate(`document.querySelector('.auth-tools-toggle').click()`)
  await wait(`document.querySelector('.account-tools input[name="key"]')`)
  assert.equal(await evaluate(`document.querySelector('.account-tools input[name="key"]').value`), '')
  await command('Page.navigate', {url:`${web}/tests/signed-out-workspace.html?setup`})
  await wait(`document.querySelector('.auth-notice')`)
  assert.equal(await evaluate(`document.querySelector('#login-controls button[type="submit"]').disabled`), true)
  console.log('Signed-out workspace passed: Radix login, hero image, shared version badges, password/SSO, focus trap, panels, resize, expiry and mobile layout')
} finally {
  socket.close()
  await fetch(`${debug}/json/close/${tab.id}`)
}
