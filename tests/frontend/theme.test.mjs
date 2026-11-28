import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {DEFAULT_THEME, THEMES, THEME_STORAGE_KEY, validTheme, initializeTheme, getTheme, setTheme, subscribeTheme} from '../../frontend/src/renderer/src/lib/theme.ts'

test('Dragon is the default; only supported theme identifiers are accepted',()=>{
  assert.equal(DEFAULT_THEME,'kanagawa-dragon')
  for (const {id} of THEMES) assert.equal(validTheme(id),id)
  for (const value of [null,undefined,'','dark','kanagawa','__proto__',123]) assert.equal(validTheme(value),DEFAULT_THEME)
})

test('theme persistence, blocked storage, and cross-tab changes remain safe',()=>{
  const originals=Object.fromEntries(['window','document','localStorage'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]))
  const stored=new Map(), handlers=new Map(),root={dataset:{}}
  const storage={getItem:key=>stored.get(key)??null,setItem:(key,value)=>stored.set(key,value)}
  Object.defineProperty(globalThis,'document',{configurable:true,value:{documentElement:root}})
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage})
  Object.defineProperty(globalThis,'window',{configurable:true,value:{addEventListener:(key,value)=>handlers.set(key,value),removeEventListener:key=>handlers.delete(key)}})
  let unsubscribe=()=>{}
  try {
    initializeTheme()
    assert.equal(root.dataset.theme,DEFAULT_THEME)
    let updates=0
    unsubscribe=subscribeTheme(()=>updates++)
    setTheme('kanagawa-lotus')
    assert.equal(getTheme(),'kanagawa-lotus')
    assert.equal(stored.get(THEME_STORAGE_KEY),'kanagawa-lotus')
    initializeTheme()
    assert.equal(root.dataset.theme,'kanagawa-lotus')
    handlers.get('storage')({key:THEME_STORAGE_KEY,newValue:'kanagawa-wave',storageArea:storage})
    assert.equal(getTheme(),'kanagawa-wave')
    handlers.get('storage')({key:'unrelated',newValue:'kanagawa-lotus',storageArea:storage})
    assert.equal(getTheme(),'kanagawa-wave')
    handlers.get('storage')({key:THEME_STORAGE_KEY,newValue:'invalid',storageArea:storage})
    assert.equal(getTheme(),DEFAULT_THEME)
    handlers.get('storage')({key:null,newValue:null,storageArea:storage})
    assert.equal(getTheme(),DEFAULT_THEME)
    Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw new Error('Blocked')}})
    initializeTheme()
    setTheme('kanagawa-wave')
    assert.equal(root.dataset.theme,'kanagawa-wave')
    assert.ok(updates>=5)
    unsubscribe()
    assert.equal(handlers.size,0)
  } finally {
    unsubscribe()
    for (const [key,descriptor] of Object.entries(originals)) {
      if(descriptor) Object.defineProperty(globalThis,key,descriptor)
      else delete globalThis[key]
    }
  }
})

test('theme text and secondary text retain readable contrast on UI surfaces',()=>{
  const css=readFileSync(new URL('../../frontend/src/renderer/src/assets/themes.css',import.meta.url),'utf8')
  const luminance=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4).reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0)
  for(const {id} of THEMES) {
    const block=css.match(new RegExp(`:root\\[data-theme='${id}'\\]\\s*\\{([^}]+)\\}`))[1]
    const colors=Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[\da-f]{6})/g)].map(match=>[match[1],match[2]]))
    for(const text of ['fg','muted'])for(const surface of ['app-bg','panel-bg','surface-bg','input-bg','button-bg','hover-bg','row-bg','row-alt','selection']) {
      const a=luminance(colors[text]),b=luminance(colors[surface]),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05)
      assert.ok(ratio>=4.5,`${id} ${text}/${surface}: ${ratio}`)
    }
  }
})
