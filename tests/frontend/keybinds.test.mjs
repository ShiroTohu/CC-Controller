import assert from 'node:assert/strict'
import {test} from 'node:test'
import {bindingFromEvent,bindingError,bindingLabel,parseKeybinds,sameBinding,keybindActions,getBinding,setKeybind,resetKeybinds,subscribeKeybinds} from '../../frontend/src/renderer/src/lib/keybinds.ts'
const bind=(code,extra={})=>({code,ctrl:false,alt:false,shift:false,meta:false,...extra})
test('keybinding capture preserves exact modifiers and normalizes either Shift key',()=>{
 assert.deepEqual(bindingFromEvent({code:'KeyJ',ctrlKey:true,altKey:false,shiftKey:true,metaKey:false}),bind('KeyJ',{ctrl:true,shift:true}))
 assert.deepEqual(bindingFromEvent({code:'ShiftRight',ctrlKey:false,altKey:false,shiftKey:true,metaKey:false}),bind('Shift'))
 assert.equal(bindingLabel(bind('KeyJ',{ctrl:true})),'Ctrl + J')
 assert.ok(!sameBinding(bind('KeyJ'),bind('KeyJ',{shift:true})))
})
test('conflicts are rejected in shared contexts but independent manual keys can overlap viewport keys',()=>{
  assert.match(bindingError('tool.cursor',bind('Home'),{}),/Frame the world/)
 assert.match(bindingError('workspace.next',bind('KeyW'),{}),/Move forward/)
 assert.equal(bindingError('manual.forward',bind('KeyB'),{}),null)
 for(const code of ['Escape','Tab','Enter','ArrowUp','F5','F11','F12'])assert.ok(bindingError('tool.cursor',bind(code),{}))
 assert.ok(bindingError('tool.cursor',bind('KeyR',{ctrl:true}),{}))
})
test('saved bindings reject malformed data and restore swaps without conflicting fallback defaults',()=>{
 assert.deepEqual(parseKeybinds('{broken'),{})
  assert.deepEqual(parseKeybinds(JSON.stringify({'tool.cursor':bind('Home')})),{})
  const swapped={'tool.cursor':bind('Home'),'camera.frameAll':bind('KeyB')}
  assert.deepEqual(parseKeybinds(JSON.stringify(swapped)),swapped)
  assert.deepEqual(
    parseKeybinds(JSON.stringify({'tool.cursor':bind('KeyC'),'tool.chunks':bind('KeyB')})),
    {'tool.cursor':bind('KeyC')}
  )
 assert.deepEqual(parseKeybinds(JSON.stringify({'tool.cursor':{code:'KeyJ'}})),{})
 assert.deepEqual(parseKeybinds(JSON.stringify({'tool.cursor':bind('Escape'),'unknown':bind('KeyJ')})),{})
 for(const action of keybindActions)assert.equal(bindingError(action.id,action.default,{}),null,action.name)
})
test('storage failures do not alter the active binding, and successful changes notify subscribers',()=>{
 const previous=globalThis.window,store=new Map();let blocked=false,notifications=0
 globalThis.window={localStorage:{getItem:key=>store.get(key)??null,setItem(key,value){if(blocked)throw new Error('blocked');store.set(key,value)},removeItem(key){if(blocked)throw new Error('blocked');store.delete(key)}}}
 const unsubscribe=subscribeKeybinds(()=>notifications++)
 try{
   assert.equal(getBinding('tool.cursor').code,'KeyB')
   blocked=true;assert.throws(()=>setKeybind('tool.cursor',bind('KeyJ')))
   assert.equal(getBinding('tool.cursor').code,'KeyB');assert.equal(notifications,0)
   blocked=false;setKeybind('tool.cursor',bind('KeyJ'));assert.equal(getBinding('tool.cursor').code,'KeyJ');assert.equal(notifications,1)
   resetKeybinds();assert.equal(getBinding('tool.cursor').code,'KeyB');assert.equal(notifications,2)
 }finally{unsubscribe();globalThis.window=previous}
})
