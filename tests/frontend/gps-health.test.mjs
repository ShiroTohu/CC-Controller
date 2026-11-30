import test from 'node:test'
import assert from 'node:assert/strict'
import { gpsExplorerReady } from '../../frontend/src/renderer/src/lib/gpsHealth.ts'

const hosts = ['center','east','south','above'].map((role,id) => ({id,type:'gps',owner_id:1,online:true,gps_role:role,gps_setup_id:'setup',gps_revision:1,gps_applied_revision:1,gps_pending:false}))
test('GPS becomes neutral only with live, complete, configured hosts', () => {
  assert.equal(gpsExplorerReady(hosts,true),true)
  assert.equal(gpsExplorerReady(hosts,false),false)
  assert.equal(gpsExplorerReady(hosts.slice(1),true),false)
  for (const change of [{online:false},{gps_pending:true},{gps_revision:0},{gps_role:'center'}]) {
    assert.equal(gpsExplorerReady(hosts.map((host,i) => i===3 ? {...host,...change} : host),true),false)
  }
})
test('one healthy constellation cannot mask another incomplete setup', () => {
  assert.equal(gpsExplorerReady([...hosts,{...hosts[0],id:99,gps_setup_id:'other'}],true),false)
  assert.equal(gpsExplorerReady(hosts.map(host => ({...host,gps_setup_id:undefined,gps_revision:undefined})),true),true)
})
