import test from 'node:test'
import assert from 'node:assert/strict'
import {gpsHostPoint} from '../../frontend/src/renderer/src/lib/gpsLayout.ts'
import {gpsPreviewLinks} from '../../frontend/src/renderer/src/lib/gpsPreview.ts'
import {gpsSetupCommand} from '../../frontend/src/renderer/src/lib/installerCommand.ts'
test('one center determines all four roles and setup commands',()=>{
 const center={x:100,y:70,z:100}
 assert.deepEqual(gpsHostPoint(center,'center'),center)
 assert.deepEqual(gpsHostPoint(center,'east'),{x:108,y:70,z:100})
 assert.deepEqual(gpsHostPoint(center,'south'),{x:100,y:70,z:108})
 assert.deepEqual(gpsHostPoint(center,'above'),{x:100,y:78,z:100})
 assert.equal(gpsSetupCommand('http://fixture:8000',center,'east'),'wget run http://fixture:8000/gps-setup.lua http://fixture:8000 100 70 100 east guided')
 assert.throws(()=>gpsHostPoint({...center,x:1.5},'center'))
 assert.throws(()=>gpsHostPoint({...center,x:30000000},'east'))
})
test('GPS preview links group only matching owners and constellation centers',()=>{
 const center={x:100,y:70,z:100}
 const hosts=['center','east','south','above'].map((role,id)=>({id,owner_id:1,type:'gps',gps_center:center,gps_role:role,...gpsHostPoint(center,role)}))
 assert.equal(gpsPreviewLinks(hosts).length,3)
 assert.ok(gpsPreviewLinks(hosts).every(([center,host])=>center.gps_role==='center'&&host.gps_role!=='center'))
 assert.equal(gpsPreviewLinks(hosts.filter(host=>host.gps_role!=='center')).length,0)
 const other=hosts.map(row=>({...row,id:row.id+10,owner_id:2}))
 assert.equal(gpsPreviewLinks([...hosts,...other]).length,6)
 assert.equal(gpsPreviewLinks([...hosts,{...hosts[0],id:99,gps_center:{x:0,y:0,z:0}}]).length,3)
 assert.equal(gpsPreviewLinks([{...hosts[0],gps_center:undefined}]).length,0)
})
