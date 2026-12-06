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
    errors.push(
      ...event.params.args.map((arg) => arg.value).filter((value) => /Shader Error/.test(value))
    )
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
  const result = await command('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  })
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
  await command('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13
  })
  await command('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13
  })
  await wait(`document.querySelector('[role="menu"]')`)
  await evaluate(
    `[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent==='Settings…').click()`
  )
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

async function checkTextureAtlas() {
  const pngs = await evaluate(`(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=2
    const ctx=canvas.getContext('2d')
    const png=(colors)=>{
      const pixels=ctx.createImageData(2,2)
      pixels.data.set(colors.flat())
      ctx.putImageData(pixels,0,0)
      return canvas.toDataURL().split(',')[1]
    }
    const solid=(r,g,b)=>png(Array(4).fill([r,g,b,255]))
    const strip=(first,next)=>{
      const image=document.createElement('canvas')
      image.width=16
      image.height=48
      const brush=image.getContext('2d')
      brush.fillStyle=first
      brush.fillRect(0,0,16,16)
      brush.fillStyle=next
      brush.fillRect(0,16,16,32)
      return image.toDataURL().split(',')[1]
    }
    return {
      'block/grass_block_side':solid(100,60,30),
      'block/grass_block_side_overlay':png([[255,255,255,255],[255,255,255,128],[0,0,0,0],[0,0,0,0]]),
      'block/grass_block_top':solid(255,255,255),
      'blocks/grass_top':solid(255,0,0),
      'blocks/leaves_oak':png([[185,188,185,255],[104,100,104,255],[0,0,0,0],[0,255,0,255]]),
      'blocks/leaves_birch':solid(183,185,183),
      'block/pale_oak_leaves':solid(160,166,156),
      'block/cherry_leaves':solid(245,218,239),
      'block/azalea_leaves':solid(112,146,45),
      'blocks/log_spruce':solid(90,60,30),
      'blocks/log_spruce_top':solid(180,150,90),
      'blocks/torch_on':solid(255,200,10),
      'block/lantern':strip('#e09020','#335599'),
      'block/soul_lantern':strip('#40c0e0','#e09020'),
      'block/copper_lantern':strip('#c68457','#335599'),
      'entity/chest/normal':solid(140,95,40),
      'entity/chest/trapped_left':solid(170,75,40),
      'entity/bed/red':solid(177,32,29),
      'blocks/redstone_torch_off':solid(70,40,20),
      'block/short_grass':solid(184,183,184),
      'blocks/tallgrass':solid(255,0,0)
    }
  })()`)
  const writer = new ZipWriter(new Uint8ArrayWriter(), {
    useWebWorkers: false
  })
  await writer.add(
    'pack.mcmeta',
    new TextReader('{"pack":{"description":"Texture-only synthetic fixture","pack_format":46}}')
  )
  for (const [path, png] of Object.entries(pngs))
    await writer.add(
      `assets/minecraft/textures/${path}.png`,
      new Uint8ArrayReader(Buffer.from(png, 'base64'))
    )
  const zip = Buffer.from(await writer.close()).toString('base64')
  const result = await evaluate(`(async()=>{
    const {loadTerrainAtlas,disposeTerrainAtlas,terrainFaceTile}=await import('/src/lib/terrainAtlas.ts')
    const data=Uint8Array.from(atob(${JSON.stringify(zip)}),c=>c.charCodeAt(0))
    const atlas=await loadTerrainAtlas(data.buffer)
    try {
      const ctx=atlas.texture.image.getContext('2d')
      const pixel=(id,x=0,y=0)=>{
        const tile=atlas.tiles.get('minecraft:'+id)
        if(tile===undefined)throw new Error('Missing atlas ID '+id)
        return [...ctx.getImageData((tile%atlas.columns)*34+1+x,Math.floor(tile/atlas.columns)*34+1+y,1,1).data]
      }
      const leafTile=atlas.tiles.get('minecraft:oak_leaves')
      const sideTile=atlas.tiles.get('minecraft:grass_block_side')
      const spruce={name:'minecraft:spruce_log',direction:null,x:0,y:0,z:0,state:{axis:'x'}}
      return {
        side:pixel('grass_block_side'), sideBlend:pixel('grass_block_side',24),
        dirt:pixel('grass_block_side',0,24), top:pixel('grass_block_top'),
        oak:pixel('oak_leaves'), clear:pixel('oak_leaves',0,24),
        authored:pixel('oak_leaves',24,24), birch:pixel('birch_leaves'),
        pale:pixel('pale_oak_leaves'), cherry:pixel('cherry_leaves'), azalea:pixel('azalea_leaves'),
        grass:pixel('short_grass'),
        lantern:pixel('lantern',16,24), soulLantern:pixel('soul_lantern',16,24),
        copperLantern:pixel('copper_lantern',16,24),
         chest:pixel('entity/chest/normal'), trapped:pixel('entity/chest/trapped_left'),
         bed:pixel('entity/bed/red'),
        chestFace:pixel('entity/chest/normal/latch/2/1'),
        leafCutout:atlas.transparentTiles.has(leafTile)&&!atlas.blendedTiles.has(leafTile),
        sideOpaque:!atlas.transparentTiles.has(sideTile)&&!atlas.blendedTiles.has(sideTile),
        logEnds:[terrainFaceTile(atlas,spruce,0,1),terrainFaceTile(atlas,spruce,1,1)],
        expectedLogEnds:[atlas.tiles.get('minecraft:spruce_log_top'),atlas.tiles.get('minecraft:spruce_log')],
        torch:terrainFaceTile(atlas,{...spruce,name:'minecraft:wall_torch'},0,1),
        expectedTorch:atlas.tiles.get('minecraft:torch'),
        off:terrainFaceTile(atlas,{...spruce,name:'minecraft:redstone_wall_torch',state:{lit:false}},0,1),
        expectedOff:atlas.tiles.get('minecraft:redstone_torch_off')
      }
    } finally { disposeTerrainAtlas(atlas) }
  })()`)
  assertPixel(result.side, [145, 189, 89, 255], 'Grass side overlay is tinted and composited')
  assertPixel(result.sideBlend, [123, 125, 60, 255], 'Partial overlay alpha composites over dirt')
  assert.deepEqual(result.dirt, [100, 60, 30, 255], 'Clear overlay preserves untinted dirt')
  assert.deepEqual(result.top, [145, 189, 89, 255], 'Modern filename wins over later legacy alias')
  assertPixel(result.oak, [86, 126, 34, 255], 'Near-neutral legacy oak is tinted')
  assert.equal(result.clear[3], 0, 'Cutout alpha survives atlas drawing')
  assert.deepEqual(result.authored, [0, 255, 0, 255], 'Authored colored texels survive')
  assertPixel(result.birch, [92, 121, 61, 255], 'Legacy birch uses its species palette')
  assert.deepEqual(result.pale, [160, 166, 156, 255], 'Pale oak stays authored')
  assert.deepEqual(result.cherry, [245, 218, 239, 255], 'Cherry stays authored')
  assert.deepEqual(result.azalea, [112, 146, 45, 255], 'Azalea stays authored')
  assertPixel(result.grass, [105, 136, 64, 255], 'Current short grass wins over legacy tallgrass')
  assert.deepEqual(result.lantern, [224, 144, 32, 255], 'Lantern uses the first strip frame')
  assert.deepEqual(result.soulLantern, [64, 192, 224, 255], 'Soul lantern has its own strip')
  assert.deepEqual(result.copperLantern, [198, 132, 87, 255], 'Copper lantern strips also load')
  assert.deepEqual(result.chest, [140, 95, 40, 255], 'Chest entity textures enter the atlas')
  assert.deepEqual(result.trapped, [170, 75, 40, 255], 'Double chest variants enter the atlas')
  assert.deepEqual(result.bed, [177, 32, 29, 255], 'Bed entity textures enter the atlas')
  assert.deepEqual(result.chestFace, [140, 95, 40, 255], 'The separate latch tile preserves skin texels')
  assert.equal(result.leafCutout, true)
  assert.equal(result.sideOpaque, true)
  assert.deepEqual(result.logEnds, result.expectedLogEnds)
  assert.equal(result.torch, result.expectedTorch)
  assert.equal(result.off, result.expectedOff)
}

// Optional curated raw vanilla pack, kept outside the repository. This is not
// assumed for SMOKE_PACK_ZIP, which may contain deliberately pre-colored art.
async function checkVanillaAtlas(path) {
  const { readFile } = await import('node:fs/promises')
  const zip = (await readFile(path)).toString('base64')
  const result = await evaluate(`(async()=>{
    const {loadTerrainAtlas,disposeTerrainAtlas,terrainFaceTile}=await import('/src/lib/terrainAtlas.ts')
    const {scanResourcePack,readStaticBlockTexture}=await import('/src/lib/resourcePackArchive.ts')
    const data=Uint8Array.from(atob(${JSON.stringify(zip)}),c=>c.charCodeAt(0))
    const atlas=await loadTerrainAtlas(data.buffer)
    const palettes={
      oak_leaves:[119,171,47],jungle_leaves:[119,171,47],acacia_leaves:[119,171,47],
      dark_oak_leaves:[119,171,47],spruce_leaves:[97,153,97],birch_leaves:[128,167,85],
      mangrove_leaves:[146,198,72],grass_block_top:[145,189,89],grass_block_side_overlay:[145,189,89],
      cherry_leaves:null,pale_oak_leaves:null,azalea_leaves:null,flowering_azalea_leaves:null
    }
    const checked={}
    try {
      await scanResourcePack(data.buffer,async(entries)=>{
        const canvas=document.createElement('canvas')
        canvas.width=canvas.height=32
        const ctx=canvas.getContext('2d',{willReadFrequently:true})
        ctx.imageSmoothingEnabled=false
        const atlasCtx=atlas.texture.image.getContext('2d')
        for(const [name,tint] of Object.entries(palettes)){
          const entry=entries.get('minecraft:'+name)
          if(!entry)throw new Error('Curated vanilla pack missing '+name)
          const image=await readStaticBlockTexture(entry)
          if(!image)throw new Error('Could not decode '+name)
          ctx.clearRect(0,0,32,32)
          ctx.drawImage(image,0,0,32,32)
          image.close()
          const raw=ctx.getImageData(0,0,32,32).data
          const tile=atlas.tiles.get('minecraft:'+name)
          const actual=atlasCtx.getImageData((tile%atlas.columns)*34+1,Math.floor(tile/atlas.columns)*34+1,32,32).data
          const counts={tinted:0,authored:0,clear:0}
          for(let i=0;i<raw.length;i+=4){
            if(raw[i+3]!==actual[i+3])throw new Error(name+' alpha changed at '+i)
            if(!raw[i+3]){counts.clear++;continue}
            const neutral=Math.max(raw[i],raw[i+1],raw[i+2])-Math.min(raw[i],raw[i+1],raw[i+2])<=8
            const apply=tint&&neutral
            counts[apply?'tinted':'authored']++
            for(let c=0;c<3;c++){
              const expected=apply?Math.round(raw[i+c]*tint[c]/255):raw[i+c]
              if(Math.abs(actual[i+c]-expected)>2)
                throw new Error(name+' pixel '+i+' channel '+c+': '+actual[i+c]+' != '+expected)
            }
          }
          checked[name]=counts
        }
      })
      for(const species of ['oak','spruce']){
        for(const prefix of ['','stripped_']){
          const name=prefix+species
          for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
            const tile=terrainFaceTile(atlas,{name:'minecraft:'+name+'_wood',state:{axis:'xyz'[axis]},direction:null,x:0,y:0,z:0},axis,sign)
            if(tile!==atlas.tiles.get('minecraft:'+name+'_log'))throw new Error(name+' wood selected an end texture')
          }
        }
      }
      return checked
    } finally {disposeTerrainAtlas(atlas)}
  })()`)
  for (const name of [
    'oak_leaves',
    'spruce_leaves',
    'birch_leaves',
    'jungle_leaves',
    'acacia_leaves',
    'dark_oak_leaves',
    'mangrove_leaves'
  ])
    assert.ok(result[name].tinted > 0, `${name} must receive plains tint`)
  for (const name of [
    'cherry_leaves',
    'pale_oak_leaves',
    'azalea_leaves',
    'flowering_azalea_leaves'
  ])
    assert.equal(result[name].tinted, 0, `${name} must retain authored colors`)
  assert.ok(result.jungle_leaves.authored > 0, 'Jungle colored details must survive independently')
  console.log('Curated vanilla atlas pixel checks passed:', JSON.stringify(result))
}

try {
  await command('Runtime.enable')
  await command('Page.enable')
  await command('Page.bringToFront')
  await navigate()
  await checkTextureAtlas()
  if (process.env.SMOKE_VANILLA_PACK_ZIP)
    await checkVanillaAtlas(process.env.SMOKE_VANILLA_PACK_ZIP)
  await openSettings()
  await wait(`!${section}.querySelector('[role="status"]')`)
  const source = process.env.SMOKE_PACK_ZIP
  const name = source
    ? basename(source).replace(/\.zip$/i, '')
    : `Resource pack smoke ${tab.id.slice(0, 8)}`
  if (source) {
    const { root } = await command('DOM.getDocument')
    const { nodeId } = await command('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: 'input[aria-label="Resource pack ZIP"]'
    })
    await command('DOM.setFileInputFiles', {
      nodeId,
      files: [resolve(source)]
    })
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
    await zip.add(
      'pack.mcmeta',
      new TextReader('{"pack":{"description":"Synthetic fixture","pack_format":46}}')
    )
    for (const [block, png] of Object.entries(pngs)) {
      await zip.add(
        `assets/minecraft/textures/block/${block}.png`,
        new Uint8ArrayReader(Buffer.from(png, 'base64'))
      )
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
  await wait(
    `!${section}.textContent.includes('· Active') && !${section}.querySelector('[role="status"]')`
  )
  await click(`Use ${name}`)
  await wait(hasActivePack)
  if (!source) {
    await navigate('/tests/resource-pack-alpha.html')
    await wait('window.terrainAlpha?.ready()')
    const [clear, translucent, opaque, cutout, leaves] = await evaluate(
      '[-0.375, -0.125, 0.125, 0.625, 1.125].map(x=>terrainAlpha.sample(x))'
    )
    assert.ok(clear[0] > 100 && clear[2] < 20, `Clear glass should reveal red stone: ${clear}`)
    assert.ok(
      translucent[0] > 25 && translucent[2] > 25,
      `Glass should blend over red stone: ${translucent}`
    )
    assert.ok(
      opaque[0] < 20 && opaque[2] > 100,
      `Opaque glass texels should be solid blue: ${opaque}`
    )
    assert.deepEqual(cutout, clear, 'Cutout leaves also reveal red stone')
    assertPixel(leaves, [0, 255, 0], 'Pre-colored oak leaves keep their original green')
    const [water, bubbles, lava] = await evaluate(
      '[2, 3, 4].map(x=>terrainAlpha.sample(x, -0.375))'
    )
    assertPixel(water, [32, 59, 114], 'The translucent first water frame uses plains blue')
    assert.deepEqual(
      bubbles,
      water,
      'Bubble columns use the same texture and transparency as water'
    )
    assert.ok(
      lava[0] > 100 && lava[1] > 40 && lava[2] < 20,
      `Lava should use the orange first frame: ${lava}`
    )
    const [spruce, shadedSpruce] = await evaluate('[5.125, 5.375].map(x=>terrainAlpha.sample(x))')
    assertPixel(spruce, [97, 153, 97], 'Spruce leaves use the vanilla evergreen tint')
    assertPixel(shadedSpruce, [49, 77, 49], 'The tint preserves spruce texture shading')
    const magma = await evaluate('terrainAlpha.sample(6, -0.375)')
    assertPixel(magma, [255, 51, 0], 'Magma blocks use the first frame of magma.png')
    await navigate('/tests/resource-pack-alpha.html?mode=colors')
    await wait('window.terrainAlpha?.ready()')
    const [leavesOverStone, leavesOverSky] = await evaluate(
      '[1.125, 5.125].map(x=>terrainAlpha.sample(x))'
    )
    assert.notDeepEqual(
      leavesOverStone,
      leavesOverSky,
      'Untextured leaves reveal the block behind them'
    )
    await navigate('/tests/resource-pack-alpha.html?mode=colors&wind')
    await wait('window.terrainAlpha?.ready()')
    const colors = await evaluate(`new Promise((resolve) => {
      const start = performance.now()
      const moving = new Set(), stationary = new Set()
      function sample() {
        moving.add(String(terrainAlpha.sample(1.515)))
        stationary.add(String(terrainAlpha.sample(0.25)))
        if (performance.now() - start < 4200) requestAnimationFrame(sample)
        else resolve({ moving: moving.size, stationary: stationary.size })
      }
      requestAnimationFrame(sample)
    })`)
    assert.ok(colors.moving > 1, 'The leaf silhouette moves when wind is enabled')
    assert.equal(colors.stationary, 1, 'Wind does not move neighboring blocks')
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
