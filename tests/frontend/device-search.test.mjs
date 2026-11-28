import test from 'node:test'
import assert from 'node:assert/strict'
import {deviceMatchesSearch, connectionDescription} from '../../frontend/src/renderer/src/lib/devicePresentation.ts'

const scout={id:2,label:'Forest Scout',type:'turtle'}
const terminal={id:7,label:'Base Terminal',type:'computer'}

test('device search matches names, IDs, and types, ignoring case and extra whitespace',()=>{
  for(const query of ['forest',' SCOUT ','#2','2','turtle','forest   #2 TURTLE',''])assert.equal(deviceMatchesSearch(scout,query),true,query)
  assert.equal(deviceMatchesSearch(terminal,'terminal computer #7'),true)
  assert.equal(deviceMatchesSearch(scout,'terminal'),false)
  assert.equal(deviceMatchesSearch(scout,'scout computer'),false)
})
test('unlabelled devices are searchable by their displayed fallback names',()=>{
  assert.equal(deviceMatchesSearch({...scout,label:''},'Turtle #2'),true)
  assert.equal(deviceMatchesSearch({...terminal,label:''},'Computer #7'),true)
  assert.equal(deviceMatchesSearch({...scout,label:''},'Forest'),false)
})

test('connection tooltips distinguish presence from stream outages without inventing reasons',()=>{
  assert.equal(connectionDescription({...scout,online:true},'live'),'Online')
  assert.match(connectionDescription({...scout,online:false},'live'),/^Offline.*No disconnect reason was reported/)
  for (const online of [true,false]) {
    assert.match(connectionDescription({...scout,online},'connecting'),/^Unknown.*Connecting/)
    assert.match(connectionDescription({...scout,online},'syncing'),/^Unknown.*Synchronizing/)
    assert.match(connectionDescription({...scout,online},'reconnecting'),/^Unknown.*reconnecting.*cannot be confirmed/)
  }
})
