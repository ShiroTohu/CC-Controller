// Frontend-only file picker/restore confirmation fixture. No real map is modified.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {writeFileSync} from 'node:fs'
const require=createRequire(new URL('../../frontend/package.json',import.meta.url))
const {WebSocket}=require('ws')
const web=process.env.SMOKE_WEB || 'http://127.0.0.1:15173'
const debug=process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:19222'
const tab=await(await fetch(`${debug}/json/new?about:blank`,{method:'PUT'})).json()
const socket=new WebSocket(tab.webSocketDebuggerUrl)
await new Promise(resolve=>socket.on('open',resolve))
let id=0,onLoad,nextFile
const pending=new Map(),errors=[]
socket.on('message',raw=>{
  const event=JSON.parse(raw)
  if(event.method==='Page.loadEventFired' && onLoad){onLoad();onLoad=undefined}
  if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.text)
  if(event.method==='Page.fileChooserOpened')void command('DOM.setFileInputFiles',{backendNodeId:event.params.backendNodeId,files:nextFile?[nextFile]:[]})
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
  const result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true})
  assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));return result.result.value
}
const act=expression=>evaluate(`${expression};new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`)
const waitFor=condition=>evaluate(`new Promise((resolve,reject)=>{const deadline=performance.now()+10000;function check(){if(${condition})return resolve(true);if(performance.now()>deadline)return reject(new Error('Viewport menu state did not settle: '+document.body.innerText));requestAnimationFrame(check)}check()})`)
async function key(key,code=key,windowsVirtualKeyCode=key==='Enter'?13:key==='Escape'?27:key==='Tab'?9:39){
  await command('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode,...(key==='Enter'?{text:'\r'}:{})})
  await command('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode});await act('true')
}
const menuSelector={File:'[data-viewport-file-menu]',Edit:'[data-viewport-edit-menu]',View:'[data-viewport-view-menu]'}
async function openMenu(name){
  await act(`document.querySelector(${JSON.stringify(menuSelector[name])}).focus()`)
  await key('Enter')
  await waitFor(`document.querySelector('[role="menu"]')`)
}
async function item(name){await act(`[...document.querySelectorAll('[role^="menuitem"]')].find(item=>item.textContent===${JSON.stringify(name)}).click()`)}
const imports=()=>evaluate(`window.backupRequests.filter(request=>request.url.endsWith('/import'))`)
async function importFile(path){nextFile=path;await openMenu('File');await item('Import…');await waitFor(`document.querySelector('[role="alertdialog"]')`)}
const backup={format:'cc-controller-world-backup',scope:'account-world-dimension',version:1,exported_at:'2026-11-28T00:00:00Z',world:{id:9,name:'Backup world'},dimension:'minecraft:overworld',blocks:[{x:1,y:64,z:2,name:'minecraft:stone',direction:null}],folders:[{name:'Mining'}]}
const freshFile='/tmp/opencode/backup-menu-new.json',collisionFile='/tmp/opencode/backup-menu-collision.json',badFile='/tmp/opencode/backup-menu-invalid.json'
writeFileSync(freshFile,JSON.stringify(backup));writeFileSync(collisionFile,JSON.stringify({...backup,world:{id:1,name:'Backup world'}}));writeFileSync(badFile,'not JSON')
try {
  await command('Runtime.enable');await command('Page.enable');await command('Page.bringToFront')
  await command('Page.setInterceptFileChooserDialog',{enabled:true})
  await command('Emulation.setDeviceMetricsOverride',{width:900,height:700,deviceScaleFactor:1,mobile:false})
  const loaded=new Promise(resolve=>{onLoad=resolve})
  await command('Page.navigate',{url:`${web}/tests/viewport-menus.html`});await loaded
  await waitFor(`document.querySelector('[data-viewport-file-menu]')`)
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('.viewport-menus button')].map(button=>button.textContent)`),['File','Edit','View'])
  assert.ok(await evaluate(`(()=>{const menus=document.querySelector('.viewport-menus'),divider=document.querySelector('.viewport-toolbar-divider'),group=divider.nextElementSibling;return divider.getBoundingClientRect().left>=menus.getBoundingClientRect().right && divider.getAttribute('role')==='separator' && divider.getAttribute('aria-orientation')==='vertical' && group.classList.contains('viewport-workspace-switch') && [...group.querySelectorAll('button')].map(button=>button.textContent).join('|')==='Viewport|Code editor'})()`),'A divider and workspace selection group follow File/Edit/View')
  assert.equal(await evaluate(`document.querySelector('.viewport-workspace-switch [aria-checked="true"]').textContent`),'Viewport')
  await act(`document.querySelector('[data-workspace-view="code-editor"]').click()`)
  assert.equal(await evaluate(`document.querySelector('.viewport-workspace-switch [aria-checked="true"]').textContent`),'Code editor')
  await act(`document.querySelector('[data-workspace-view="code-editor"]').click()`)
  assert.equal(await evaluate(`document.querySelectorAll('.viewport-workspace-switch [aria-checked="true"]').length`),1,'The workspace group always keeps one selection')
  await act(`document.querySelector('[data-workspace-view="viewport"]').focus()`)
  await key('Enter')
  assert.equal(await evaluate(`document.querySelector('.viewport-workspace-switch [aria-checked="true"]').textContent`),'Viewport')
  assert.ok(await evaluate(`(()=>{const file=document.querySelector('[data-viewport-file-menu]').getBoundingClientRect(),edit=document.querySelector('[data-viewport-edit-menu]').getBoundingClientRect(),view=document.querySelector('[data-viewport-view-menu]').getBoundingClientRect(),bar=document.querySelector('.viewport-toolbar').getBoundingClientRect(),face=document.querySelector('[data-minecraft-profile-trigger]').getBoundingClientRect();return file.left>=bar.left+9 && file.right<=edit.left && edit.right<=view.left && view.right<face.left && bar.right-face.right<=11})()`),'File/Edit/View belong on the left; profile remains on the right')
  for (const name of ['File','Edit','View']) {
    await openMenu(name)
    await waitFor(`document.querySelector('.dropdown-menu-arrow') && getComputedStyle(document.querySelector('.dropdown-menu-arrow')).visibility==='visible'`)
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.dropdown-menu-arrow').parentElement).visibility`),'visible',`${name}'s pointer must not be hidden by Radix collision handling`)
    await key('Escape')
    await waitFor(`!document.querySelector('[role="menu"]')`)
    assert.ok(await evaluate(`document.activeElement===document.querySelector(${JSON.stringify(menuSelector[name])}) && document.activeElement.matches(':focus-visible')`),`${name} restores visible keyboard focus after Escape`)
    await openMenu(name)
    await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:800,y:500})
    await command('Input.dispatchMouseEvent',{type:'mousePressed',x:800,y:500,button:'left',clickCount:1})
    await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:800,y:500,button:'left',clickCount:1})
    await waitFor(`!document.querySelector('[role="menu"]')`)
    assert.ok(await evaluate(`!document.querySelector(${JSON.stringify(menuSelector[name])}).matches(':focus-visible')`),`${name} must not show a restored focus ring after an outside mouse click`)
  }
  await act(`window.showSaveFilePicker=async options=>{window.savePickerOptions=options;return {createWritable:async()=>({write:async blob=>{window.savedBackup=JSON.parse(await blob.text())},close:async()=>{window.backupClosed=true},abort:async()=>{window.backupAborted=true}})}}`)
  await openMenu('File')
  assert.ok(await evaluate(`(()=>{const menu=document.querySelector('[role="menu"]'),item=menu.querySelector('[role="menuitem"]'),panel=getComputedStyle(menu),row=getComputedStyle(item),arrow=menu.querySelector('.dropdown-menu-arrow');return panel.backgroundColor==='rgb(29, 28, 25)' && getComputedStyle(menu.querySelector('.dropdown-menu-items')).paddingTop==='5px' && panel.borderRadius==='6px' && row.height==='26px' && row.display==='grid' && row.outlineStyle==='none' && row.boxShadow==='none' && row.fontSize==='13px' && panel.overflow==='visible' && getComputedStyle(arrow).overflow==='visible' && getComputedStyle(arrow).fill===panel.backgroundColor && getComputedStyle(arrow.querySelector('path:last-child')).stroke===panel.borderTopColor})()`),'Dropdowns have clean grid rows, no double focus outline, and a matching bordered pointer arrow')
  assert.ok(await evaluate(`(()=>{const menu=document.querySelector('[role="menu"]').getBoundingClientRect(),arrow=document.querySelector('.dropdown-menu-arrow').getBoundingClientRect(),trigger=document.querySelector('[data-viewport-file-menu]').getBoundingClientRect(),toolbar=document.querySelector('.viewport-toolbar').getBoundingClientRect();return arrow.width>=18 && arrow.height>=9 && arrow.top>=toolbar.bottom+2 && arrow.top<menu.top && arrow.left+arrow.width/2>=trigger.left && arrow.left+arrow.width/2<=trigger.right})()`),'The visible dropdown arrow clears the toolbar and points back at its trigger')
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map(item=>item.textContent)`),['Save As…','Import…','Settings…'])
  assert.ok(await evaluate(`document.querySelector('[role="menuitem"]:last-child').previousElementSibling.getAttribute('role')==='separator'`),'Settings has its own separated File section')
  await item('Save As…')
  await waitFor(`window.backupClosed`)
  assert.equal(await evaluate('window.savedBackup.format'),'cc-controller-world-backup')
  assert.equal(await evaluate('window.savePickerOptions.suggestedName'),'cc-world-1-minecraft-overworld.json')
  await openMenu('Edit')
  assert.ok(await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].filter(item=>['Undo','Redo'].includes(item.textContent)).every(item=>item.getAttribute('aria-disabled')==='true')`))
  assert.equal(await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].some(item=>item.textContent.includes('settings'))`),false)
  await key('Escape')
  await openMenu('File')
  await item('Settings…')
  assert.equal(await evaluate('window.menuSettings'),true)
  await openMenu('View');await item('XYZ gizmo labels')
  assert.equal(await evaluate('window.menuXYZ'),false)
  await openMenu('View');await item('Focus explorer')
  await waitFor(`document.activeElement.id==='device-explorer'`)
  assert.equal(await evaluate(`document.activeElement.id`),'device-explorer')
  await openMenu('View');await item('Theme')
  await key('ArrowRight','ArrowRight',39)
  await waitFor(`document.querySelectorAll('[role="menuitemradio"]').length===3`)
  await item('Kanagawa Lotus')
  assert.equal(await evaluate(`document.documentElement.dataset.theme`),'kanagawa-lotus')
  await openMenu('View');await item('Theme');await key('ArrowRight','ArrowRight',39)
  assert.ok(await evaluate(`[...document.querySelectorAll('[role="menu"]')].every(menu=>getComputedStyle(menu).backgroundColor==='rgb(229, 221, 176)' && getComputedStyle(menu.querySelector('.dropdown-menu-arrow')).fill==='rgb(229, 221, 176)')`),'Lotus recolors menus and pointer arrows together')
  await waitFor(`document.querySelectorAll('[role="menuitemradio"]').length===3`)
  await item('Kanagawa Dragon')
  await importFile(freshFile)
  assert.match(await evaluate(`document.querySelector('[role="alertdialog"]').textContent`),/separate world/)
  assert.equal((await imports()).length,0,'Choosing a file and previewing it must never import automatically')
  assert.equal(await evaluate(`document.activeElement.textContent`),'Cancel','Confirmation must initially focus the safe action')
  await act(`[...document.querySelectorAll('.backup-dialog button')].find(button=>button.textContent==='Import world').click()`)
  await waitFor(`window.restoredBackup?.id===20`)
  assert.equal((await imports()).at(-1).body.overwrite,false)
  assert.equal(await evaluate('window.folderRefreshes'),1)
  await importFile(collisionFile)
  assert.match(await evaluate(`document.querySelector('[role="alertdialog"]').textContent`),/World #1 already exists\. Overwrite\?/)
  assert.match(await evaluate(`document.querySelector('[role="alertdialog"]').textContent`),/Other users, devices, credentials, and exploration jobs are not replaced/)
  await key('Escape')
  assert.equal((await imports()).length,1,'Cancel must leave all data untouched')
  assert.equal(await evaluate(`document.activeElement.hasAttribute('data-viewport-file-menu')`),true)
  await importFile(collisionFile)
  await act(`[...document.querySelectorAll('.backup-dialog button')].find(button=>button.textContent==='Create separate copy').click()`)
  await waitFor(`!document.querySelector('[role="alertdialog"]')`)
  assert.equal((await imports()).at(-1).body.as_new,true)
  assert.equal((await imports()).at(-1).body.overwrite,false)
  await importFile(collisionFile)
  await act(`[...document.querySelectorAll('.backup-dialog button')].find(button=>button.textContent==='Overwrite my data').click()`)
  await waitFor(`window.restoredBackup?.id===1`)
  const overwritten=(await imports()).at(-1)
  assert.equal(overwritten.body.overwrite,true)
  assert.equal(overwritten.body.expected_revision,'a'.repeat(64))
  await act(`window.failBackupImport=true`)
  await importFile(collisionFile)
  await act(`[...document.querySelectorAll('.backup-dialog button')].find(button=>button.textContent==='Overwrite my data').click()`)
  await waitFor(`document.querySelector('.backup-dialog [role="alert"]')`)
  assert.match(await evaluate(`document.querySelector('.backup-dialog [role="alert"]').textContent`),/changed since the preview/)
  await act(`[...document.querySelectorAll('.backup-dialog button')].find(button=>button.textContent==='Cancel').click();window.failBackupImport=false`)
  const previous=(await imports()).length
  await importFile(badFile)
  assert.match(await evaluate(`document.querySelector('[role="alertdialog"]').textContent`),/valid JSON/)
  assert.equal((await imports()).length,previous)
  await act(`[...document.querySelectorAll('.backup-dialog button')].find(button=>button.textContent==='Close').click()`)
  await act(`window.showSaveFilePicker=async()=>{throw new DOMException('Cancelled','AbortError')}`)
  const exportsBefore=await evaluate(`window.backupRequests.filter(request=>request.url.includes('/export?')).length`)
  await openMenu('File');await item('Save As…')
  assert.equal(await evaluate(`window.backupRequests.filter(request=>request.url.includes('/export?')).length`),exportsBefore,'Cancelled native save must not fetch a backup')
  assert.equal(await evaluate(`!!document.querySelector('[role="alertdialog"]')`),false)
  await act(`window.showSaveFilePicker=undefined;HTMLAnchorElement.prototype.click=function(){window.downloadName=this.download;void fetch(this.href).then(response=>response.json()).then(data=>window.downloadBackup=data)}`)
  await openMenu('File');await item('Save As…')
  await waitFor(`window.downloadBackup`)
  assert.match(await evaluate('window.downloadName'),/\.json$/)
  assert.equal(await evaluate('window.downloadBackup.scope'),'account-world-dimension')
  assert.equal(await evaluate('window.mapPointerDown || false'),false)
  assert.deepEqual(errors,[])
  console.log('Viewport menu browser check passed: File/Edit/View, Save As, import preview, ID collision warning, cancel/copy/overwrite, stale preview and download fallback')
} finally {socket.close();await fetch(`${debug}/json/close/${tab.id}`)}
