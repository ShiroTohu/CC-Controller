import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'

const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { WebSocket } = require('ws')
const { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } = require('@zip.js/zip.js')
const web = process.env.SMOKE_WEB || 'http://127.0.0.1:15173'
const debug = process.env.SMOKE_DEBUGGER || 'http://127.0.0.1:19222'
const tab = await (await fetch(`${debug}/json/new?about:blank`, { method: 'PUT' })).json()
const socket = new WebSocket(tab.webSocketDebuggerUrl)
await new Promise((resolve) => socket.once('open', resolve))

let id = 0
const pending = new Map()
const errors = []
socket.on('message', (raw) => {
  const event = JSON.parse(raw)
  if (event.method === 'Runtime.exceptionThrown') errors.push(event.params.exceptionDetails.text)
  if (event.method === 'Runtime.consoleAPICalled' && event.params.type === 'error') {
    errors.push(...event.params.args.map((arg) => arg.value).filter((value) => /Shader Error/.test(value)))
  }
  const item = pending.get(event.id)
  if (!item) return
  pending.delete(event.id)
  event.error ? item.reject(new Error(event.error.message)) : item.resolve(event.result)
})
function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
  return result.result.value
}
function wait(condition) {
  return evaluate(`new Promise((resolve,reject)=>{
    const deadline=Date.now()+15000
    const check=()=>{
      if(${condition})return resolve()
      if(Date.now()>deadline)return reject(new Error(document.body.innerText))
      setTimeout(check,30)
    }
    check()
  })`)
}
async function navigate(path = '/tests/account.html') {
  const loaded = new Promise((resolve) => {
    function onEvent(raw) {
      if (JSON.parse(raw).method !== 'Page.loadEventFired') return
      socket.off('message', onEvent)
      resolve()
    }
    socket.on('message', onEvent)
  })
  await command('Page.navigate', { url: `${web}${path}` })
  await loaded
}
async function openSettings() {
  await wait(`document.querySelector('#login-controls form')`)
  await evaluate(`(()=>{
    accountFixture.mapBlocks=[
      {name:'minecraft:stone',x:0,y:63,z:0,direction:null},
      {name:'minecraft:stone',x:1,y:63,z:0,direction:null},
      {name:'minecraft:oak_log',x:0,y:64,z:0,direction:null}
    ]
    const form=document.querySelector('#login-controls form')
    form.elements.namedItem('username').value='tester'
    form.elements.namedItem('password').value='fixture-password'
    form.requestSubmit()
  })()`)
  await wait(`document.querySelector('[data-world-panel-trigger]:not(:disabled)')`)
  await evaluate(`document.querySelector('[data-viewport-file-menu]').focus()`)
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await wait(`document.querySelector('[role="menu"]')`)
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent==='Settings…').click()`)
  await wait(`document.querySelector('input[aria-label="Resource pack ZIP"]')`)
}

const section = `document.querySelector('[aria-labelledby="resource-packs-heading"]')`
const hasActivePack = `${section}.textContent.includes('· Active') && !${section}.querySelector('[role="status"]')`
const click = (label) =>
  evaluate(`[...${section}.querySelectorAll('button')].find(b=>
    b.getAttribute('aria-label')===${JSON.stringify(label)} ||
    b.textContent.trim()===${JSON.stringify(label)}
  ).click()`)
const upload = (name, data) =>
  evaluate(`(()=>{
    const files=new DataTransfer()
    files.items.add(new File([Uint8Array.from(atob(${JSON.stringify(data)}),c=>c.charCodeAt(0))],
      ${JSON.stringify(`${name}.zip`)}, {type:'application/zip'}))
    const input=document.querySelector('input[aria-label="Resource pack ZIP"]')
    input.files=files.files
    input.dispatchEvent(new Event('change',{bubbles:true}))
  })()`)

function assertPixel(actual, expected, description) {
  assert.ok(
    actual.every((channel, i) => Math.abs(channel - expected[i]) <= 5),
    `${description}: expected ${expected}, got ${actual}`
  )
}

try {
  await command('Runtime.enable')
  await command('Page.enable')
  await command('Page.bringToFront')
  await navigate()
  await openSettings()
  await wait(`!${section}.querySelector('[role="status"]')`)
  const source = process.env.SMOKE_PACK_ZIP
  const name = source ? basename(source).replace(/\.zip$/i, '') : `Resource pack smoke ${tab.id.slice(0, 8)}`
  if (source) {
    const { root } = await command('DOM.getDocument')
    const { nodeId } = await command('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: 'input[aria-label="Resource pack ZIP"]'
    })
    await command('DOM.setFileInputFiles', { nodeId, files: [resolve(source)] })
  } else {
    const pngs = await evaluate(`(()=>{
      const canvas=document.createElement('canvas')
      canvas.width=4
      const ctx=canvas.getContext('2d')
      const png=(columns,nextFrame)=>{
        canvas.height=nextFrame?8:4
        columns.forEach((color,x)=>{
          ctx.fillStyle=color
          ctx.fillRect(x,0,1,4)
        })
        if(nextFrame){
          ctx.fillStyle=nextFrame
          ctx.fillRect(0,4,4,4)
        }
        return canvas.toDataURL().split(',')[1]
      }
      return {
        stone:png(Array(4).fill('#ff0000')),
        glass:png(['transparent','#0000ff80','#0000ff','#0000ff']),
        oak_leaves:png(['transparent','transparent','#00ff00','#00ff00']),
        spruce_leaves:png(['transparent','transparent','#ffffff','#808080']),
        water_still:png(Array(4).fill('#ffffff80'),'#ffff00'),
        lava_still:png(Array(4).fill('#ff6600'),'#00ffff'),
        magma:png(Array(4).fill('#ff3300'),'#00ff00')
      }
    })()`)
    const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
    await zip.add('pack.mcmeta', new TextReader('{"pack":{"description":"Synthetic fixture","pack_format":46}}'))
    for (const [block, png] of Object.entries(pngs)) {
      await zip.add(`assets/minecraft/textures/block/${block}.png`, new Uint8ArrayReader(Buffer.from(png, 'base64')))
    }
    await upload(name, Buffer.from(await zip.close()).toString('base64'))
  }
  const namedActive = `${hasActivePack} && ${section}.textContent.includes(${JSON.stringify(`${name} · Active`)})`
  await wait(`(${namedActive}) || ${section}.querySelector('[role="alert"]')`)
  assert.equal(await evaluate(`${section}.querySelector('[role="alert"]')?.textContent || ''`), '')
  await upload('Invalid fixture', Buffer.from('this is not a resource pack').toString('base64'))
  await wait(`${section}.querySelector('[role="alert"]')`)
  assert.ok(await evaluate(hasActivePack), 'Invalid imports keep the active pack')
  await click('Use default colors')
  await wait(`!${section}.textContent.includes('· Active') && !${section}.querySelector('[role="status"]')`)
  await click(`Use ${name}`)
  await wait(hasActivePack)
  if (!source) {
    await navigate('/tests/resource-pack-alpha.html')
    await wait('window.terrainAlpha?.ready()')
    const [clear, translucent, opaque, cutout, leaves] = await evaluate(
      '[-0.375, -0.125, 0.125, 0.625, 1.125].map(x=>terrainAlpha.sample(x))'
    )
    assert.ok(clear[0] > 100 && clear[2] < 20, `Clear glass should reveal red stone: ${clear}`)
    assert.ok(translucent[0] > 25 && translucent[2] > 25, `Glass should blend over red stone: ${translucent}`)
    assert.ok(opaque[0] < 20 && opaque[2] > 100, `Opaque glass texels should be solid blue: ${opaque}`)
    assert.deepEqual(cutout, clear, 'Cutout leaves also reveal red stone')
    assertPixel(leaves, [0, 255, 0], 'Pre-colored oak leaves keep their original green')
    const [water, bubbles, lava] = await evaluate(
      '[2, 3, 4].map(x=>terrainAlpha.sample(x, -0.375))'
    )
    assertPixel(water, [32, 59, 114], 'The translucent first water frame uses plains blue')
    assert.deepEqual(bubbles, water, 'Bubble columns use the same texture and transparency as water')
    assert.ok(lava[0] > 100 && lava[1] > 40 && lava[2] < 20, `Lava should use the orange first frame: ${lava}`)
    const [spruce, shadedSpruce] = await evaluate('[5.125, 5.375].map(x=>terrainAlpha.sample(x))')
    assertPixel(spruce, [97, 153, 97], 'Spruce leaves use the vanilla evergreen tint')
    assertPixel(shadedSpruce, [49, 77, 49], 'The tint preserves spruce texture shading')
    const magma = await evaluate('terrainAlpha.sample(6, -0.375)')
    assertPixel(magma, [255, 51, 0], 'Magma blocks use the first frame of magma.png')
    await navigate('/tests/resource-pack-alpha.html?mode=colors')
    await wait('window.terrainAlpha?.ready()')
    const [leavesOverStone, leavesOverSky] = await evaluate('[1.125, 5.125].map(x=>terrainAlpha.sample(x))')
    assert.notDeepEqual(leavesOverStone, leavesOverSky, 'Untextured leaves reveal the block behind them')
  }
  await navigate()
  await openSettings()
  await wait(namedActive)
  await click(`Remove ${name}`)
  await wait(`!${section}.textContent.includes(${JSON.stringify(name)})`)
  assert.deepEqual(errors, [])
  console.log(
    `Resource packs passed: import, activate, invalid ZIP recovery, persistence, removal${source ? '' : ', PNG transparency, fluid textures, and default tints'}`
  )
} finally {
  socket.close()
  await fetch(`${debug}/json/close/${tab.id}`)
}
