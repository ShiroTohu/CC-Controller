import test from 'node:test'
import assert from 'node:assert/strict'
import {deviceMatchesSearch} from '../../frontend/src/renderer/src/lib/devicePresentation.ts'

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
