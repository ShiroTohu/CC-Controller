import test from 'node:test'
import assert from 'node:assert/strict'
import {chooseBackupFile,exportWorldBackup,saveWorldBackup,MAX_BACKUP_BYTES} from '../../frontend/src/renderer/src/lib/worldBackup.ts'

test('native Save As picks a JSON file and only commits a complete write',async()=>{
  const previous=globalThis.window,calls=[]
  const writer={write:async blob=>calls.push(await blob.text()),close:async()=>calls.push('close'),abort:async()=>calls.push('abort')}
  globalThis.window={showSaveFilePicker:async options=>{calls.push(options);return {createWritable:async()=>writer}}}
  try {
    const handle=await chooseBackupFile('world.json')
    await saveWorldBackup(new Blob(['backup']),'world.json',handle)
    assert.equal(calls[0].suggestedName,'world.json')
    assert.deepEqual(calls[0].types[0].accept,{'application/json':['.json']})
    assert.deepEqual(calls.slice(1),['backup','close'])
    writer.write=async()=>{throw new Error('Disk full')}
    await assert.rejects(saveWorldBackup(new Blob(['backup']),'world.json',handle),/Disk full/)
    assert.equal(calls.at(-1),'abort','A failed write must abort rather than truncate an existing backup')
  } finally {globalThis.window=previous}
})

test('download fallback cleans up its temporary link and blob URL',async()=>{
  const originalWindow=globalThis.window,originalDocument=globalThis.document
  const create=URL.createObjectURL,revoke=URL.revokeObjectURL,calls=[]
  const link={click(){calls.push(['click',this.href,this.download])},remove(){calls.push(['remove'])}}
  URL.createObjectURL=()=> 'blob:test-backup'
  URL.revokeObjectURL=url=>calls.push(['revoke',url])
  globalThis.document={createElement:()=>link,body:{append:()=>calls.push(['append'])}}
  globalThis.window={setTimeout:callback=>{callback();return 1}}
  try {
    assert.equal(await chooseBackupFile('world.json'),null)
    await saveWorldBackup(new Blob(['{}']),'world.json',null)
    assert.deepEqual(calls,[['append'],['click','blob:test-backup','world.json'],['remove'],['revoke','blob:test-backup']])
  } finally {globalThis.window=originalWindow;globalThis.document=originalDocument;URL.createObjectURL=create;URL.revokeObjectURL=revoke}
})

test('export uses authenticated scope and reports errors without creating a file',async()=>{
  const originalFetch=globalThis.fetch,originalWindow=globalThis.window,calls=[]
  globalThis.window={dispatchEvent:event=>calls.push(event.type)}
  try {
    globalThis.fetch=async(url,options)=>{calls.push([url,options]);return new Response('{"format":"test"}',{headers:{'Content-Type':'application/json'}})}
    assert.equal(await(await exportWorldBackup(7,'minecraft:the_nether')).text(),'{"format":"test"}')
    const request=new URL(calls[0][0],'http://localhost')
    assert.equal(request.searchParams.get('world_id'),'7')
    assert.equal(request.searchParams.get('dimension'),'minecraft:the_nether')
    assert.equal(calls[0][1].credentials,'same-origin')
    globalThis.fetch=async()=>new Response(JSON.stringify({error:{message:'Sign in again'}}),{status:401})
    await assert.rejects(exportWorldBackup(7,'minecraft:overworld'),/Sign in again/)
    assert.equal(calls.at(-1),'cc-auth-expired')
    globalThis.fetch=async()=>({ok:true,blob:async()=>({size:MAX_BACKUP_BYTES+1})})
    await assert.rejects(exportWorldBackup(7,'minecraft:overworld'),/64 MiB/)
  } finally {globalThis.fetch=originalFetch;globalThis.window=originalWindow}
})
