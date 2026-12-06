import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { terrainChunks, meshTerrain, terrainCastsShadow } from '../../frontend/src/renderer/src/lib/terrainMeshing.ts'
import { terrainBlockBoxes, stairFacing } from '../../frontend/src/renderer/src/lib/terrainBlockShapes.ts'
import { inferAttachmentState, isOrientationAttachment } from '../../frontend/src/renderer/src/lib/terrainAttachments.ts'
import { crossPlant, terrainPlantColor } from '../../frontend/src/renderer/src/lib/terrainPlants.ts'
import { TerrainSkylight } from '../../frontend/src/renderer/src/lib/terrainSkylight.ts'
import { BlockLightRegion, TerrainBlockLight } from '../../frontend/src/renderer/src/lib/terrainBlockLight.ts'
import { terrainBlockEmission } from '../../frontend/src/renderer/src/lib/terrainEmission.ts'
import { blockChunkKey, blockIndex, BlockEdits, materializeBlocks } from '../../frontend/src/renderer/src/lib/blockStore.ts'
import { createBlockPicker, terrainHitCell } from '../../frontend/src/renderer/src/lib/blockPicking.ts'
import { countViewportGeometry } from '../../frontend/src/renderer/src/lib/viewportStatistics.ts'
import { packBlocks, unpackBlocks } from '../../frontend/src/renderer/src/lib/terrainWorkerBlocks.ts'
import { terrainFaceTile } from '../../frontend/src/renderer/src/lib/terrainTextures.ts'
const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { BufferGeometry, BufferAttribute, Mesh, MeshBasicMaterial, Scene, PerspectiveCamera, Vector2, Box3, Vector3 } = require('three')
const block = (x,y,z,name='stone') => ({x,y,z,name,direction:null})
const box = (sx,sy,sz) => Array.from({length:sx*sy*sz}, (_,i) => block(i%sx, Math.floor(i/sx)%sy, Math.floor(i/(sx*sy))))
const meshAll = blocks => [...terrainChunks(blocks).values()].map(meshTerrain)

test('greedy merging reduces an opaque 16-cubed chunk to six quads / 24 vertices', () => {
  const data = meshAll(box(16,16,16))[0]
  assert.equal(data.materials.length, 6)
  assert.equal(data.positions.length / 3, 24)
  assert.equal(data.indices.length, 36)
  assert.ok(data.indices instanceof Uint16Array)
})

test('dense partial shapes keep full indices beyond WebGL’s 16-bit restart index', () => {
  const [data] = meshAll(box(12, 12, 12).map((block) => ({ ...block, name: 'minecraft:lantern' })))
  assert.ok(data.positions.length / 3 > 65535)
  assert.ok(data.indices instanceof Uint32Array)
  assert.equal(data.indices.reduce((highest, index) => Math.max(highest, index), 0),
    data.positions.length / 3 - 1)
})

test('compact worker groups keep signed coordinates and effective render state', () => {
  const blocks = [
    { ...block(-16, -1, 31, 'minecraft:oak_button'), direction: 'north', state: { face: 'wall', powered: false },
      manual_state: { powered: true } },
    block(-1, -16, 16)
  ]
  const [id, origin, data, styles] = packBlocks(42, blocks)
  assert.equal(id, 42)
  assert.deepEqual(origin, [-16, -16, 16])
  assert.equal(data.byteLength, 4 * blocks.length)
  assert.deepEqual(unpackBlocks(origin, data, styles), [
    { ...block(-16, -1, 31, 'minecraft:oak_button'), direction: 'north', state: { face: 'wall', powered: true } },
    { ...blocks[1], state: undefined }
  ])
  assert.throws(() => packBlocks(43, [...blocks, block(0, -1, 31)]), /more than one terrain section/)
})

test('adjacent blocks hide shared faces but different materials do not merge', () => {
  assert.equal(meshAll([block(0,0,0),block(1,0,0)])[0].materials.length, 6)
  const mixed = meshAll([block(0,0,0),block(1,0,0,'dirt')])[0]
  assert.equal(mixed.materials.length, 10)
  assert.equal(mixed.materials.filter(name => name === 'dirt').length, 5)
})

test('water and bubble columns share the same default material and merge', () => {
  const [data] = meshAll([block(0, 0, 0, 'minecraft:water'), block(1, 0, 0, 'minecraft:bubble_column')])
  assert.deepEqual(data.materials, Array(6).fill('minecraft:water'))
})

test('texture coordinates repeat across merged faces and differing tiles split a face', () => {
  const chunk = terrainChunks([block(0, 0, 0), block(1, 0, 0)]).get('0,0,0')
  const merged = meshTerrain(chunk, { tileForFace: (_, axis) => axis + 1 })
  assert.equal(merged.materials.length, 6)
  assert.equal(merged.blockTile.length, 24)
  for (let quad = 0; quad < merged.materials.length; quad++) {
    const tile = merged.blockTile[quad * 4]
    assert.deepEqual([...merged.blockTile.slice(quad * 4, quad * 4 + 4)], [tile, tile, tile, tile])
    if (tile === 2 || tile === 3) {
      assert.equal(Math.max(...merged.blockUV.slice(quad * 8, quad * 8 + 8)), 2)
    }
  }
  assert.equal(meshTerrain(chunk, { tileForFace: ({ x }) => x + 1 }).materials.length, 10)
})

test('faces across chunk boundaries are removed, including negative coordinates', () => {
  const parts = meshAll([block(-1,0,0),block(0,0,0)])
  assert.equal(parts.length, 2)
  assert.deepEqual(parts.map(data => data.materials.length), [5,5])
  assert.equal(meshAll(box(32,16,16)).reduce((sum,data) => sum+data.materials.length,0), 10)
})

test('transparent textures keep terrain faces visible behind them across chunk boundaries', () => {
  const chunks = terrainChunks([block(15, 0, 0), block(16, 0, 0, 'glass')])
  const options = {
    tileForFace: ({ name }) => name === 'glass' ? 2 : 1,
    transparentTiles: new Set([2]),
    blendedTiles: new Set([2])
  }
  const stone = meshTerrain(chunks.get('0,0,0'), options)
  const glass = meshTerrain(chunks.get('1,0,0'), options)
  assert.equal(stone.blendedIndexStart, 36, 'Keep the stone face behind the glass')
  assert.equal(glass.indices.length, 30, 'Glass touching opaque stone needs no shared face')
  assert.equal(glass.blendedIndexStart, 0, 'Glass is drawn in the blended pass')
})

test('leaves and water reveal solid faces even without pack transparency', () => {
  for (const name of ['minecraft:oak_leaves', 'minecraft:water', 'minecraft:blue_stained_glass']) {
    const chunks = terrainChunks([block(15, 0, 0), block(16, 0, 0, name)])
    for (const options of [undefined, { tileForFace: () => 1 }]) {
      const stone = meshTerrain(chunks.get('0,0,0'), options)
      const transparent = meshTerrain(chunks.get('1,0,0'), options)
      assert.equal(stone.blendedIndexStart, 36, 'Keep the stone face behind the transparent block')
      assert.equal(transparent.blendedIndexStart, 0)
      assert.ok(transparent.opacities.every(alpha => alpha > 0 && alpha < 1))
    }
  }
})

test('same-texture leaf layers retain their interior faces and use the pack cutouts', () => {
  const chunks = terrainChunks([
    block(15, 0, 0, 'minecraft:oak_leaves'),
    block(16, 0, 0, 'minecraft:oak_leaves'),
  ])
  const options = { tileForFace: () => 1, transparentTiles: new Set([1]) }
  for (const chunk of chunks.values()) {
    const mesh = meshTerrain(chunk, options)
    assert.equal(mesh.blendedIndexStart, 36, 'A leaf behind a cutout still has all six faces')
    assert.ok(mesh.opacities.every(alpha => alpha === 1))
  }
})

test('crossed plants keep neighboring cube faces and use smaller shapes without textures', () => {
  const [stone, mushroom] = meshAll([block(15, 0, 0), block(16, 0, 0, 'minecraft:red_mushroom')])
  assert.equal(stone.indices.length, 36, 'Plants do not occlude an adjacent cube')
  assert.equal(mushroom.positions.length / 3, 8, 'Two crossed planes')
  assert.equal(mushroom.indices.length, 24, 'Each plane can be seen from either side')
  const heights = mushroom.positions.filter((_, index) => index % 3 === 1)
  assert.equal(Math.min(...heights), -0.5, 'Plant rests at the bottom of its block')
  assert.ok(Math.max(...heights) < 0, 'A flat-color mushroom is shorter than a block')
  const [capBlock] = meshAll([block(0, 0, 0, 'minecraft:red_mushroom_block')])
  assert.equal(capBlock.indices.length, 36, 'Giant mushroom blocks remain cubes')
})

test('large ferns use separate textures for their halves across vertical chunk boundaries', () => {
  const [lower, upper] = [
    block(0, 15, 0, 'minecraft:large_fern'),
    block(0, 16, 0, 'large_fern')
  ]
  const chunks = terrainChunks([lower, upper])
  const options = {
    tileForFace: () => 1,
    tileForTexture: name => ({ 'minecraft:large_fern_bottom': 2, 'minecraft:large_fern_top': 3 })[name]
  }
  const bottom = meshTerrain(chunks.get('0,0,0'), options)
  const top = meshTerrain(chunks.get('0,1,0'), options)
  assert.deepEqual([...bottom.blockTile], Array(8).fill(2))
  assert.deepEqual([...top.blockTile], Array(8).fill(3))
  assert.deepEqual([...top.blockUV].slice(0, 8), [0, 1, 1, 1, 1, 0, 0, 0])
  const partial = terrainChunks([upper], chunks)
  assert.deepEqual([...meshTerrain(partial.get('0,1,0'), options).blockTile], Array(8).fill(2))
})

test('cavities and unknown neighbors remain exposed', () => {
  const cells = box(3,3,3).filter(b => !(b.x===1 && b.y===1 && b.z===1))
  assert.equal(meshAll(cells)[0].materials.length, 12)
  assert.equal(meshAll([block(0,0,0)])[0].materials.length, 6)
})

test('skylight fades around a cave bend across chunk boundaries and returns below a skylight', () => {
  const blocks = []
  for (let x = 14; x <= 24; x++) {
    for (let z = -3; z <= 3; z++) {
      blocks.push(block(x, 14, z), block(x, 16, z))
      const tunnel = (x <= 18 && z === -1) || (x === 17 && z >= 0 && z <= 2)
      if (!tunnel) blocks.push(block(x, 15, z))
    }
  }
  const sky = new TerrainSkylight(blocks)
  const samplers = new Map()
  const at = (x, z) => {
    const key = blockChunkKey({ x, y: 15, z })
    if (!samplers.has(key)) samplers.set(key, sky.forChunk(key).sampler())
    return samplers.get(key)(x, 15, z)
  }
  const values = [at(13, -1), at(14, -1), at(16, -1), at(17, 1), at(17, 2)]
  assert.deepEqual(values, [255, 219, 146, 36, 0])

  const edits = new BlockEdits(blockIndex(blocks))
  edits.set(block(17, 16, 2, 'minecraft:glass'))
  const opened = new TerrainSkylight(materializeBlocks(edits.commit()), sky)
  assert.equal(opened.forChunk('1,0,0').sampler()(17, 15, 2), 255, 'Glass does not seal a skylight')
  assert.equal(opened.forChunk('1,0,0').sampler()(17, 15, 1), 219)
  assert.equal(opened.forChunk('1,0,0').sampler()(18, 15, 1), 0, 'Rock blocks the light path')
})

test('an overhead edit refreshes cave shading even far above the mesh and preserves distant regions', () => {
  const blocks = [block(0, 0, 0), block(0, 80, 0), block(64, 0, 0)]
  const sky = new TerrainSkylight(blocks)
  const ground = sky.forChunk('0,0,0')
  const distant = sky.forChunk('4,0,0')
  assert.equal(ground.sampler()(0, 1, 0), 219, 'A high roof still blocks direct sky')

  const edits = new BlockEdits(blockIndex(blocks))
  edits.delete({ x: 0, y: 80, z: 0 })
  const opened = new TerrainSkylight(materializeBlocks(edits.commit()), sky)
  assert.notEqual(opened.forChunk('0,0,0'), ground)
  assert.equal(opened.forChunk('0,0,0').sampler()(0, 1, 0), 255)
  assert.equal(opened.forChunk('4,0,0'), distant)
})

test('greedy meshing splits faces at a skylight boundary and still merges evenly lit terrain', () => {
  const chunk = terrainChunks([block(0, 0, 0), block(1, 0, 0)]).get('0,0,0')
  const open = meshTerrain(chunk, { skylightAt: () => 255 })
  assert.deepEqual(open.skylightLevels, Array(6).fill(255))
  const cave = meshTerrain(chunk, { skylightAt: (x, y) => x === 1 && y === 1 ? 73 : 255 })
  assert.equal(cave.materials.length, 7)
  assert.equal(cave.skylightLevels.filter(level => level === 73).length, 1)
  assert.equal(meshTerrain(chunk).skylightLevels.length, 0)
})

test('partial roofs such as fences, chests and pots do not seal a skylight', () => {
  for (const name of ['oak_fence', 'chest', 'decorated_pot']) {
    const sky = new TerrainSkylight([block(0, 4, 0, `minecraft:${name}`)])
    assert.equal(sky.forChunk('0,0,0').sampler()(0, 3, 0), 255, name)
  }
})

test('block light falls off around an opaque block and reaches nearby chunks', () => {
  const source = block(15, 2, 3, 'minecraft:torch')
  const obstruction = block(16, 2, 3, 'minecraft:stone')
  const blocks = [source, obstruction]
  const light = new TerrainBlockLight(blocks)
  const first = light.forChunk('1,0,0')
  const sample = first.sampler()
  assert.equal(sample(15, 2, 3), 14 * 17, 'A torch lights its own surface')
  assert.equal(sample(16, 2, 3), 0, 'Stone blocks its cell')
  assert.equal(sample(17, 2, 3), 10 * 17, 'Light must travel around the stone')
  assert.equal(light.forChunk('3,0,0'), undefined, 'Distant sections need no light field')

  const groups = []
  const snapshot = first.snapshot((group) => groups.push(group) - 1)
  assert.equal(BlockLightRegion.fromSnapshot(snapshot, (id) => groups[id]).sampler()(17, 2, 3), 170)
  const edits = new BlockEdits(blockIndex(blocks))
  edits.set({ ...obstruction, name: 'minecraft:oak_fence' })
  const opened = new TerrainBlockLight(materializeBlocks(edits.commit()), light)
  const next = opened.forChunk('1,0,0')
  assert.notEqual(next, first)
  assert.equal(next.sampler()(17, 2, 3), 12 * 17, 'The fence does not act as a solid cube')
  const removed = new TerrainBlockLight([obstruction], opened)
  assert.equal(removed.forChunk('1,0,0'), undefined, 'Removing a source clears its light')
})

test('vanilla emission uses current state and splits terrain faces at lighting changes', () => {
  for (const [name, state, level] of [
    ['magma_block', undefined, 3], ['wall_torch', undefined, 14], ['stone', undefined, 0],
    ['lava', undefined, 15], ['soul_lantern', undefined, 10], ['redstone_torch', { lit: false }, 0],
    ['redstone_lamp', { lit: 'true' }, 15], ['furnace', { lit: true }, 13],
    ['waxed_oxidized_copper_bulb', { lit: true }, 4], ['red_candle', { lit: true, candles: 3 }, 9],
    ['respawn_anchor', { charges: 2 }, 7], ['cave_vines_plant', { berries: true }, 14],
    ['light', { level: '6' }, 6], ['sea_pickle', { pickles: 4, waterlogged: false }, 0]
  ]) assert.equal(terrainBlockEmission({ name: `minecraft:${name}`, state }), level, name)
  const lamp = { ...block(0, 0, 0, 'minecraft:redstone_lamp'), state: { lit: true }, manual_state: { lit: false } }
  assert.equal(new TerrainBlockLight([lamp]).forChunk('0,0,0'), undefined)

  const chunk = terrainChunks([block(0,0,0), block(1,0,0)]).get('0,0,0')
  const data = meshTerrain(chunk, { blockLightAt: (x, y) => x === 1 && y === 1 ? 187 : 0 })
  assert.equal(data.materials.length, 7)
  assert.equal(data.blockLightLevels.filter((value) => value === 187).length, 1)
  assert.equal(meshTerrain(chunk).blockLightLevels.length, 0)
})

test('live boundary additions/removals invalidate both sides, not unrelated chunks', () => {
  const cells = [block(15,0,0),block(16,0,0),block(1000,0,0)]
  const first = terrainChunks(cells)
  const second = terrainChunks([cells[0],cells[2]],first)
  assert.notEqual(second.get('0,0,0'),first.get('0,0,0'))
  assert.equal(second.get('62,0,0'),first.get('62,0,0'))
  assert.equal(meshTerrain(second.get('0,0,0')).materials.length,6)
  const third = terrainChunks(cells,second)
  assert.notEqual(third.get('0,0,0'),second.get('0,0,0'))
  assert.equal(meshTerrain(third.get('0,0,0')).materials.length,5)
})

test('state-only section changes move slabs between halves and invalidate neighboring meshes', () => {
  const slab = { ...block(15, 0, 0, 'minecraft:oak_slab'), state: { type: 'bottom' } }
  const cells = [slab, block(16, 0, 0)]
  const before = terrainChunks(cells)
  const edits = new BlockEdits(blockIndex(cells))
  edits.replaceChunk('0,0,0', [{ ...slab, state: { type: 'top' } }])
  const after = terrainChunks(materializeBlocks(edits.commit()), before)
  assert.notEqual(after.get('1,0,0'), before.get('1,0,0'))
  const ys = (chunk) => [...meshTerrain(chunk).positions].filter((_, index) => index % 3 === 1)
  assert.deepEqual([...new Set(ys(before.get('0,0,0')))].sort(), [-0.5, 0])
  assert.deepEqual([...new Set(ys(after.get('0,0,0')))].sort(), [0, 0.5])
  assert.equal(meshTerrain(after.get('1,0,0')).materials.length, 6, 'the visible part of the full neighbor remains')
})

test('stairs use half, facing and corner shape; doors and trapdoors use live open state', () => {
  const shapes = (name, state) => terrainBlockBoxes({ ...block(0, 0, 0, `minecraft:${name}`), state })
  assert.deepEqual(shapes('oak_stairs', { half: 'top', facing: 'north', shape: 'outer_left' }), [
    [0, 8, 0, 16, 16, 16], [0, 0, 0, 8, 8, 8]
  ])
  assert.equal(shapes('oak_stairs', { half: 'bottom', facing: 'east', shape: 'inner_right' }).length, 4)
  assert.deepEqual(shapes('oak_door', { facing: 'east', open: false }), [[0, 0, 0, 3, 16, 16]])
  assert.deepEqual(shapes('oak_door', { facing: 'east', open: true, hinge: 'left' }), [[0, 0, 0, 16, 16, 3]])
  assert.deepEqual(shapes('oak_door', { facing: 'east', open: true, hinge: 'right' }), [[0, 0, 13, 16, 16, 16]])
  assert.deepEqual(shapes('oak_trapdoor', { open: false, half: 'top' }), [[0, 13, 0, 16, 16, 16]])
  assert.deepEqual(shapes('oak_trapdoor', { open: true, facing: 'north' }), [[0, 0, 13, 16, 16, 16]])
  assert.deepEqual(shapes('oak_trapdoor', { open: 'true', facing: 'north' }), [[0, 0, 13, 16, 16, 16]])
  assert.deepEqual(shapes('oak_slab', undefined), [[0, 0, 0, 16, 8, 16]])
  assert.equal(shapes('oak_slab', { type: 'double' }), undefined)
})

test('merged surfaces match a naive exposed-face reference, with outward winding', () => {
  const cells = box(9,7,5).filter(b => (b.x*13+b.y*7+b.z*3)%5 !== 0)
  const occupied = new Set(cells.map(b => `${b.x},${b.y},${b.z}`))
  let expected = 0
  for (const b of cells) for (const [dx,dy,dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
    if(!occupied.has(`${b.x+dx},${b.y+dy},${b.z+dz}`)) expected++
  }
  const data = meshAll(cells)[0]
  let area = 0
  for(let i=0;i<data.positions.length;i+=12) {
    const a = new Vector3().fromArray(data.positions,i), b = new Vector3().fromArray(data.positions,i+3), c = new Vector3().fromArray(data.positions,i+6)
    const cross = b.sub(a).cross(c.sub(a))
    area += cross.length()
    assert.ok(cross.dot(new Vector3().fromArray(data.normals,i)) > 0)
  }
  assert.equal(area,expected)
})

function terrainMesh(cells) {
  const data = meshAll(cells)[0]
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(data.positions,3))
  geometry.setAttribute('normal', new BufferAttribute(data.normals,3))
  geometry.setIndex(new BufferAttribute(data.indices,1))
  const mesh = new Mesh(geometry,new MeshBasicMaterial())
  mesh.userData = {viewportKind:'blocks',terrainChunk:true,blocks:cells,
    blockLookup:new Map(cells.map(b => [`${b.x},${b.y},${b.z}`,b])),cellBounds:new Box3()}
  for(const b of cells) {
    mesh.userData.cellBounds.expandByPoint(new Vector3(b.x-.5,b.y-.5,b.z-.5))
    mesh.userData.cellBounds.expandByPoint(new Vector3(b.x+.5,b.y+.5,b.z+.5))
  }
  return mesh
}

test('merged-face picking identifies the exact voxel, including parent transforms', () => {
  const cells = box(4,1,1)
  const scene = new Scene(), mesh = terrainMesh(cells)
  scene.add(mesh)
  const camera = new PerspectiveCamera(75,1,.1,100)
  camera.position.set(2,0,10); camera.lookAt(2,0,0)
  assert.equal(createBlockPicker()(scene,camera,new Vector2()),cells[2])
  mesh.position.x = 10
  camera.position.x = 12; camera.lookAt(12,0,0)
  assert.equal(createBlockPicker()(scene,camera,new Vector2()),cells[2])
  assert.equal(terrainHitCell({x:-.5,y:0,z:0},{x:-1,y:0,z:0}),'0,0,0')
})

test('picking returns the outward normal of each terrain face', () => {
  const cells = box(4, 1, 1)
  const scene = new Scene()
  scene.add(terrainMesh(cells))
  const camera = new PerspectiveCamera(75, 1, 0.1, 100)
  const pointer = new Vector2()
  const normal = new Vector3()
  const pick = createBlockPicker()
  const views = [
    [[-10, 0, 0], 0, [-1, 0, 0]],
    [[10, 0, 0], 3, [1, 0, 0]],
    [[2, -10, 0], 2, [0, -1, 0]],
    [[2, 10, 0], 2, [0, 1, 0]],
    [[2, 0, -10], 2, [0, 0, -1]],
    [[2, 0, 10], 2, [0, 0, 1]]
  ]
  for (const [eye, x, expected] of views) {
    camera.position.fromArray(eye)
    camera.lookAt(x, 0, 0)
    assert.equal(pick(scene, camera, pointer, normal), cells[x])
    assert.ok(normal.equals(new Vector3().fromArray(expected)), `normal for view from ${eye}`)
  }
})

test('crossed plants are pickable from both sides with a cardinal placement direction', () => {
  const fern = block(0, 0, 0, 'minecraft:fern')
  const scene = new Scene()
  scene.add(terrainMesh([fern]))
  const camera = new PerspectiveCamera(75, 1, 0.1, 100)
  const pointer = new Vector2(), normal = new Vector3()
  const pick = createBlockPicker()
  for (const side of [-1, 1]) {
    camera.position.set(0, 0, side * 10)
    camera.lookAt(0, -0.15, 0)
    assert.equal(pick(scene, camera, pointer, normal), fern)
    assert.deepEqual(normal.toArray(), [0, 0, side])
  }
})

test('footer counts actual merged geometry, not the old full-cube vertex estimate', () => {
  const scene = new Scene(), cells = box(2,2,2)
  scene.add(terrainMesh(cells))
  const camera = new PerspectiveCamera(75,1,.1,100)
  camera.position.set(0,0,10); camera.lookAt(0,0,0)
  assert.deepEqual(countViewportGeometry(scene,camera),{blocks:8,turtles:0,vertices:24})
})

const atOrigin = (name, state, direction = null) => ({
  ...block(0, 0, 0, `minecraft:${name}`), state, direction
})
const meshOne = (b, options) => meshTerrain(terrainChunks([b]).values().next().value, options)
const coordinates = (data, axis) => [...data.positions].filter((_, i) => i % 3 === axis)

test('dirt paths have a seamless 15-unit surface across chunk boundaries', () => {
  const path = { ...atOrigin('dirt_path'), x: 15 }
  const neighbor = { ...atOrigin('grass_path'), x: 16 }
  const chunks = terrainChunks([path, neighbor])
  for (const chunk of chunks.values()) {
    const mesh = meshTerrain(chunk)
    assert.equal(Math.max(...coordinates(mesh, 1)), .4375)
    assert.equal(mesh.materials.length, 5, 'Only exterior faces are drawn')
  }
})

test('the decorated pot has an inset body and can be picked at its raised rim', () => {
  const pot = atOrigin('decorated_pot')
  const mesh = meshOne(pot)
  assert.equal(Math.max(...coordinates(mesh, 0)), .4375)
  assert.equal(Math.max(...coordinates(mesh, 1)), .75)
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(mesh.positions, 3))
  geometry.setIndex(new BufferAttribute(mesh.indices, 1))
  const object = new Mesh(geometry, new MeshBasicMaterial())
  object.userData = {
    viewportKind: 'blocks',
    terrainChunk: true,
    blockLookup: new Map([['0,0,0', pot]])
  }
  const scene = new Scene()
  scene.add(object)
  const camera = new PerspectiveCamera()
  camera.position.set(.22, 3, .22)
  camera.lookAt(.22, 0, .22)
  assert.equal(createBlockPicker()(scene, camera, new Vector2(0, 0)), pot)
})

test('carpets always cover the floor at one model unit thick', () => {
  for (const name of ['red_carpet', 'moss_carpet', 'pale_moss_carpet']) {
    const carpet = atOrigin(name, undefined, 'east')
    assert.deepEqual(terrainBlockBoxes(carpet), [[0, 0, 0, 16, 1, 16]])
    assert.deepEqual(new Set(coordinates(meshOne(carpet), 1)), new Set([-.5, -.4375]))
    assert.equal(carpet.state, undefined)
  }
})

test('standing and hanging lanterns use small models, unlike sea lanterns and jack-o-lanterns', () => {
  assert.ok(terrainBlockBoxes(atOrigin('lantern')))
  assert.ok(terrainBlockBoxes(atOrigin('copper_lantern', { hanging: true })))
  assert.equal(terrainBlockBoxes(atOrigin('sea_lantern')), undefined)
  assert.equal(terrainBlockBoxes(atOrigin('jack_o_lantern')), undefined)
})

test('water cauldrons have an open bowl with an inset surface at the observed level', () => {
  const options = {
    tileForTexture: (name) => ({
      'minecraft:water_still': 6, 'minecraft:cauldron_inner': 7
    })[name],
    tileForFace: () => 4
  }
  const empty = meshOne(atOrigin('cauldron'), options)
  assert.ok(!empty.materials.includes('minecraft:water'))
  assert.ok(empty.blockTile.includes(7), 'The bowl uses the inside texture')
  for (const [level, height] of [[1, 9], ['2', 12], [3, 15], [undefined, 15]]) {
    const cauldron = atOrigin('water_cauldron', level === undefined ? undefined : { level })
    const filled = meshOne(cauldron, options)
    const surface = filled.materials.indexOf('minecraft:water')
    assert.equal(surface, empty.materials.length)
    assert.equal(filled.materials.length, surface + 1)
    assert.deepEqual([...filled.blockTile.slice(surface * 4)], [6, 6, 6, 6])
    const face = filled.positions.slice(surface * 12)
    assert.deepEqual(new Set(coordinates({ positions: face }, 1)), new Set([height / 16 - .5]))
    assert.equal(Math.max(...coordinates({ positions: face }, 0)), .375)
  }
})

test('chests use the entity skin and an inset model with a latch facing the recorded direction', () => {
  const tiles = new Map([
    ['minecraft:entity/chest/normal', 5],
    ['minecraft:entity/chest/trapped_left', 6],
    ['minecraft:entity/chest/ender', 7]
  ])
  const options = { tileForTexture: (name) => tiles.get(name) }
  const east = meshOne(atOrigin('chest', { type: 'single', facing: 'east' }), options)
  assert.equal(Math.max(...coordinates(east, 0)), .5, 'The east-facing latch reaches the cell edge')
  assert.equal(Math.max(...coordinates(east, 1)), .375, 'The lid sits below the top of the cell')
  assert.equal(Math.min(...coordinates(east, 2)), -.4375)
  assert.deepEqual(new Set(east.blockTile), new Set([5]))
  assert.ok(Math.max(...east.blockUV) < 1, 'Chest faces sample regions of the entity sheet')
  const trapped = meshOne(atOrigin('trapped_chest', { type: 'left', facing: 'south' }), options)
  assert.equal(Math.min(...coordinates(trapped, 0)), -.5, 'The joined half reaches the shared edge')
  assert.deepEqual(new Set(trapped.blockTile), new Set([6]))
  const ender = meshOne(atOrigin('ender_chest'), options)
  assert.deepEqual(new Set(ender.blockTile), new Set([7]))
})

test('matching double chest halves omit the middle faces across a section edge', () => {
  const left = { ...atOrigin('chest', { type: 'left', facing: 'north' }), x: 15 }
  const right = { ...atOrigin('chest', { type: 'right', facing: 'north' }), x: 16 }
  const pair = terrainChunks([left, right])
  for (const chunk of pair.values()) assert.equal(meshTerrain(chunk).materials.length, 12)
  assert.equal(meshOne(left).materials.length, 15, 'The open edge is present if the other half is missing')
})

test('chest faces use the separately cropped skin tiles when available', () => {
  const root = 'minecraft:entity/chest/normal'
  const tiles = new Map([[root, 4], [`${root}/latch/2/1`, 7]])
  const chest = meshOne(atOrigin('chest'), { tileForTexture: (name) => tiles.get(name) })
  const latch = [...chest.blockTile].indexOf(7)
  assert.ok(latch >= 0)
  assert.ok(Math.max(...chest.blockUV.slice(latch * 2, latch * 2 + 8)) > .95)
})

test('hoppers use a hollow rim, a textured basin, and a directional outlet', () => {
  const tiles = new Map([['minecraft:hopper_outside', 1], ['minecraft:hopper_top', 2], ['minecraft:hopper_inside', 3]])
  const hopper = atOrigin('hopper', { facing: 'east' })
  const mesh = meshOne(hopper, {
    tileForFace: (block, axis, sign) => terrainFaceTile({ tiles }, block, axis, sign),
    tileForTexture: (name) => tiles.get(name)
  })
  assert.deepEqual(new Set(mesh.blockTile), new Set([1, 2, 3]))
  assert.ok(terrainBlockBoxes(hopper).some(([x, y, , end]) => x === 12 && y === 4 && end === 16))
  assert.ok(terrainBlockBoxes(atOrigin('hopper')).some(([, y]) => y === 0))
})

test('door halves meet without duplicate caps and stay within their own texture tiles', () => {
  const bottom = atOrigin('oak_door', { facing: 'east', half: 'lower', hinge: 'right', open: true })
  const top = { ...atOrigin('oak_door'), y: 1 }
  const mesh = meshTerrain(terrainChunks([bottom, top]).get('0,0,0'), {
    tileForFace: ({ state }) => state.half === 'upper' ? 2 : 1
  })
  assert.equal(mesh.materials.length, 10)
  assert.equal(mesh.blockTile.filter((tile) => tile === 2).length, 20)
  assert.ok(mesh.blockUV.every((uv) => uv >= 0 && uv < 1))
  assert.equal(top.state, undefined)
})

test('beds use separate head and foot regions from their entity skin and join over four legs', () => {
  const foot = atOrigin('red_bed', { facing: 'north', part: 'foot' })
  const head = { ...atOrigin('red_bed', { facing: 'north', part: 'head' }), z: -1 }
  const meshes = [...terrainChunks([foot, head]).values()].map((chunk) =>
    meshTerrain(chunk, { tileForTexture: (name) => name === 'minecraft:entity/bed/red' ? 7 : undefined }))
  const [footMesh, headMesh] = meshes
  for (const mesh of meshes) {
    assert.equal(mesh.materials.filter((name) => name === 'minecraft:red_bed').length, 5)
    assert.equal(mesh.materials.filter((name) => name === 'minecraft:oak_planks').length, 10)
    assert.equal(Math.max(...coordinates(mesh, 1)), 1 / 16)
  }
  assert.ok(footMesh.blockUV[1] >= 22 / 64)
  assert.ok(headMesh.blockUV[1] < 22 / 64)
  assert.equal(footMesh.blockTile[0], 7)
  assert.equal(headMesh.blockTile[0], 7)
})

test('anvils rotate their narrow head and use damage artwork only on the top', () => {
  const tiles = new Map([['minecraft:anvil', 1], ['minecraft:damaged_anvil_top', 2]])
  const anvil = atOrigin('damaged_anvil', { facing: 'east' })
  assert.deepEqual(terrainBlockBoxes(anvil).at(-1), [0, 10, 3, 16, 16, 13])
  const mesh = meshOne(anvil, {
    tileForFace: (block, axis, sign) => terrainFaceTile({ tiles }, block, axis, sign),
    tileForTexture: (name) => tiles.get(name)
  })
  assert.ok(mesh.blockTile.includes(2))
  for (let i = 0; i < mesh.blockTile.length; i++) {
    if (mesh.blockTile[i] === 2) assert.equal(mesh.positions[i * 3 + 1], 0.5)
  }
})

test('rails honor recorded shapes and power; mapped uphill neighbors connect across section corners', () => {
  const tiles = new Map([['minecraft:rail', 1], ['minecraft:rail_corner', 2], ['minecraft:powered_rail_on', 3]])
  const options = { tileForTexture: (name) => tiles.get(name) }
  const corner = meshOne(atOrigin('rail', { shape: 'north_east' }), options)
  assert.deepEqual([...corner.blockTile], Array(8).fill(2))
  assert.equal(Math.max(...coordinates(corner, 1)), -7 / 16)
  const powered = meshOne(atOrigin('powered_rail', { shape: 'ascending_south', powered: true }), options)
  assert.deepEqual([...powered.blockTile], Array(8).fill(3))
  assert.equal(Math.max(...coordinates(powered, 1)), 9 / 16)

  const rail = block(15, 15, 0, 'minecraft:rail')
  const before = terrainChunks([rail])
  const edit = new BlockEdits(blockIndex([rail]))
  edit.set({ ...block(16, 16, 0, 'minecraft:rail'), state: { shape: 'east_west' } })
  const chunk = terrainChunks(edit.commit(), before).get('0,0,0')
  assert.equal(Math.max(...coordinates(meshTerrain(chunk, options), 1)), 15 + 9 / 16)
})

test('cobwebs have two crossed sprites, a strand fallback and no billboard shadow', () => {
  const web = atOrigin('cobweb')
  const textured = meshOne(web, { tileForTexture: (name) => name === 'minecraft:cobweb' ? 4 : undefined })
  assert.deepEqual([...textured.blockTile], Array(8).fill(4))
  assert.equal(textured.indices.length, 24)
  assert.ok(meshOne(web).indices.length > textured.indices.length)
  assert.equal(terrainCastsShadow(web.name, 1), false)
})

test('crop stages use the vanilla age mapping and keep their cutout geometry', () => {
  for (const [name, age, texture] of [
    ['carrots', 5, 'carrots_stage2'], ['potatoes', 7, 'potatoes_stage3'],
    ['beetroots', 2, 'beetroots_stage2'], ['nether_wart', 2, 'nether_wart_stage1']
  ]) {
    const crop = meshOne(atOrigin(name, { age }), {
      tileForTexture: (id) => id === `minecraft:${texture}` ? 7 : undefined
    })
    assert.deepEqual([...crop.blockTile], Array(16).fill(7))
    assert.equal(crop.indices.length, 48)
  }
})

test('flower pots use a hollow six-pixel clay pot, soil, and a plant where present', () => {
  const tileForTexture = (name) => new Map([['minecraft:dirt', 2], ['minecraft:poppy', 3]]).get(name)
  const options = { tileForTexture, tileForFace: () => 1, transparentTiles: new Set([1, 3]) }
  const empty = meshOne(atOrigin('flower_pot'), options)
  assert.equal(Math.max(...coordinates(empty, 0)), .1875)
  assert.equal(Math.max(...coordinates(empty, 1)), -.125)
  assert.ok(empty.blockTile.includes(2), 'The recessed floor uses dirt')
  const poppy = meshOne(atOrigin('potted_poppy'), options)
  assert.equal(Math.max(...coordinates(poppy, 1)), .5)
  assert.ok(poppy.blockTile.includes(3), 'The plant uses its own texture')
})

test('fences connect across chunk edges while recorded sides and incompatible fences take precedence', () => {
  const oak = { ...atOrigin('oak_fence'), x: 15 }
  const spruce = { ...atOrigin('spruce_fence'), x: 16 }
  const edge = (fence, neighbor) => {
    const mesh = meshTerrain(terrainChunks(neighbor ? [fence, neighbor] : [fence]).get('0,0,0'))
    return Math.max(...coordinates(mesh, 0))
  }
  assert.equal(edge(oak), 15.125, 'A lone fence displays just the post')
  assert.equal(edge(oak, spruce), 15.5, 'Compatible wooden fences meet at the chunk edge')
  assert.equal(edge({ ...oak, state: { east: false } }, spruce), 15.125)
  assert.equal(edge(oak, { ...spruce, name: 'minecraft:nether_brick_fence' }), 15.125)
  assert.equal(oak.state, undefined)
})

test('iron bars have a narrow post and open lattice arms toward compatible neighbors', () => {
  const bars = { ...atOrigin('iron_bars'), x: 15 }
  const pane = { ...atOrigin('glass_pane'), x: 16 }
  assert.deepEqual(terrainBlockBoxes(bars), [[7, 0, 7, 9, 16, 9]])
  const alone = meshOne(bars)
  assert.equal(Math.max(...coordinates(alone, 0)), 15.0625)
  const joined = meshTerrain(terrainChunks([bars, pane]).get('0,0,0'), {
    tileForFace: () => 1
  })
  assert.equal(Math.max(...coordinates(joined, 0)), 15.5, 'Pane connections work across sections')
  assert.ok(joined.materials.length > alone.materials.length, 'The connected arm has separate rods and links')
  const arm = terrainBlockBoxes({ ...bars, state: { east: true } })
  assert.ok(!arm.some(([x, y, , right, top]) => x < 15 && right >= 15 && y <= 12 && top >= 12))
  assert.equal(inferAttachmentState({ ...bars, state: { east: false } }, (x) => x === 16 ? pane : null), undefined)
})

test('legacy/current grasses and every flower have cutout planes, never solid cubes', () => {
  for (const name of ['grass', 'short_grass', 'tall_grass', 'dandelion', 'poppy',
    'blue_orchid', 'allium', 'azure_bluet', 'red_tulip', 'orange_tulip', 'white_tulip',
    'pink_tulip', 'oxeye_daisy', 'cornflower', 'lily_of_the_valley', 'wither_rose',
    'torchflower', 'sunflower', 'lilac', 'rose_bush', 'peony', 'pitcher_plant']) {
    const b = atOrigin(name)
    assert.ok(crossPlant(b.name), name)
    assert.match(terrainPlantColor(b.name), /^#[a-f0-9]{6}$/)
    const colored = meshOne(b)
    assert.equal(colored.positions.length, 24, name)
    assert.equal(colored.indices.length, 24, 'Both sides are present')
    assert.ok(Math.max(...coordinates(colored, 0)) < .5)
    const textured = meshOne(b, { tileForTexture: () => 4, transparentTiles: new Set([4]) })
    assert.deepEqual([...textured.blockTile], Array(8).fill(4))
    assert.equal(textured.blockUV.length, 16, 'Texture-only lookup creates complete UV attributes')
    assert.equal(textured.blendedIndexStart, 24, 'Cutouts use opaque alpha-test pass')
    assert.ok(textured.opacities.every(value => value === 1))
  }
  assert.equal(crossPlant('minecraft:grass'), crossPlant('minecraft:short_grass'))
  assert.equal(crossPlant('minecraft:grass_block'), undefined)
})

test('plant aliases use tileForTexture when modern sprites are absent', () => {
  for (const name of ['grass', 'short_grass']) {
    for (const alias of ['minecraft:grass', 'minecraft:tallgrass']) {
      const mesh = meshOne(atOrigin(name), { tileForTexture: texture => texture === alias ? 9 : undefined })
      assert.deepEqual([...mesh.blockTile], Array(8).fill(9))
    }
  }
  const legacyTall = meshOne(atOrigin('tall_grass', { half: 'upper' }), {
    tileForTexture: name => name === 'minecraft:double_plant_grass_top' ? 8 : undefined
  })
  assert.deepEqual([...legacyTall.blockTile], Array(8).fill(8))
})

test('explicit plant halves override neighbor inference and state-only updates change sprites', () => {
  for (const name of ['tall_grass', 'large_fern', 'sunflower', 'lilac', 'rose_bush', 'peony']) {
    const options = { tileForTexture: texture => texture.endsWith('_top') ? 3 : texture.endsWith('_bottom') ? 2 : undefined }
    const upper = meshOne(atOrigin(name, { half: 'upper' }), options)
    assert.deepEqual([...upper.blockTile], Array(8).fill(3), 'Explicit upper needs no lower observation')
    const lower = atOrigin(name, { half: 'lower' })
    const below = { ...atOrigin(name), y: -1 }
    const chunk = { key: '0,0,0', blocks: [lower], neighbors: [[below]] }
    assert.deepEqual([...meshTerrain(chunk, options).blockTile], Array(8).fill(2),
      'Explicit lower wins over a same-type block below')
    const unknown = { ...lower, state: undefined }
    assert.deepEqual([...meshTerrain({ ...chunk, blocks: [unknown] }, options).blockTile],
      Array(8).fill(3))
    assert.equal(unknown.state, undefined, 'Do not persist display inference')
  }
})

test('upper sunflowers include their separate front/back flower head cutouts', () => {
  const data = meshOne(atOrigin('sunflower', { half: 'upper' }), {
    tileForTexture: name => ({
      'minecraft:sunflower_top': 2,
      'minecraft:sunflower_front': 3,
      'minecraft:sunflower_back': 4
    })[name]
  })
  assert.deepEqual([...data.blockTile], [...Array(8).fill(2), ...Array(4).fill(3), ...Array(4).fill(4)])
  assert.equal(data.indices.length, 36)
  assert.equal(data.blendedIndexStart, 36)
})

test('wheat uses four crop planes and stage0 through stage7 including visible missing-stage fallbacks', () => {
  for (let age = 0; age <= 7; age++) {
    const b = atOrigin('wheat', { age })
    const requests = []
    const data = meshOne(b, {
      tileForTexture: name => {
        requests.push(name)
        return name === `minecraft:wheat_stage${age}` ? age + 1 : undefined
      }
    })
    assert.equal(data.positions.length / 3, 16)
    assert.equal(data.indices.length, 48)
    assert.deepEqual([...data.blockTile], Array(16).fill(age + 1))
    assert.equal(requests[0], `minecraft:wheat_stage${age}`)
    assert.equal(Math.min(...coordinates(data, 1)), -.5)
    const colored = meshOne(b)
    assert.ok(Math.max(...coordinates(colored, 1)) <= .400001)
    if (age === 0) assert.ok(Math.max(...coordinates(colored, 1)) < 0)
  }
  const b = atOrigin('wheat')
  assert.deepEqual([...meshOne(b, { tileForTexture: name =>
    name === 'minecraft:wheat_stage7' ? 8 : undefined }).blockTile], Array(16).fill(8))
  assert.equal(b.state, undefined)
  assert.deepEqual([...meshOne(atOrigin('wheat', { age: 2 }), { tileForTexture: name =>
    name === 'minecraft:wheat_stage_7' ? 9 : undefined }).blockTile], Array(16).fill(9))
  assert.deepEqual([...meshOne(atOrigin('wheat', { age: 0 }), { tileForTexture: name =>
    name === 'minecraft:wheat_stage_0' ? 1 : undefined }).blockTile], Array(16).fill(1))
})

test('unknown slabs stay bottom; unknown stairs are stable, varied and honor state then legacy facing', () => {
  assert.deepEqual(terrainBlockBoxes(atOrigin('stone_slab')), [[0, 0, 0, 16, 8, 16]])
  assert.deepEqual(terrainBlockBoxes(atOrigin('stone_slab', { type: 'top' })), [[0, 8, 0, 16, 16, 16]])
  assert.equal(terrainBlockBoxes(atOrigin('stone_slab', { type: 'double' })), undefined)
  const facings = new Set()
  for (let x = -16; x < 16; x++) {
    const b = { ...atOrigin('oak_stairs'), x }
    const before = terrainBlockBoxes(b)
    assert.equal(before.length, 3)
    assert.deepEqual(before[0], [0, 0, 0, 16, 8, 16])
    assert.deepEqual(terrainBlockBoxes(structuredClone(b)), before)
    facings.add(stairFacing(b))
    assert.equal(b.state, undefined)
  }
  assert.equal(facings.size, 4)
  assert.equal(stairFacing(atOrigin('oak_stairs', undefined, 'east')), 1)
  assert.equal(stairFacing(atOrigin('oak_stairs', { facing: 'west' }, 'east')), 3)
  assert.deepEqual(terrainBlockBoxes(atOrigin('oak_stairs', { half: 'top', shape: 'outer_left' }, 'north')),
    [[0, 8, 0, 16, 16, 16], [0, 0, 0, 8, 8, 8]])
})

test('button floor, wall, ceiling and pressed models have the vanilla mounting bounds', () => {
  for (const facing of ['north', 'east', 'south', 'west']) {
    for (const face of ['floor', 'wall', 'ceiling']) {
      const raised = terrainBlockBoxes(atOrigin('oak_button', { face, facing }))[0]
      const pressed = terrainBlockBoxes(atOrigin('oak_button', { face, facing, powered: true }))[0]
      const axis = face === 'wall' ? ['north', 'south'].includes(facing) ? 2 : 0 : 1
      assert.equal(raised[axis + 3] - raised[axis], 2)
      assert.equal(pressed[axis + 3] - pressed[axis], 1)
      if (face === 'floor') assert.equal(raised[1], 0)
      if (face === 'ceiling') assert.equal(raised[4], 16)
    }
  }
  assert.deepEqual(terrainBlockBoxes(atOrigin('stone_button', { face: 'wall', facing: 'north' })),
    [[5, 6, 14, 11, 10, 16]], 'North faces away from its south support')
})

test('pressure plates use thin inset raised/pressed shapes for wood, stone and metal', () => {
  for (const name of ['oak_pressure_plate', 'stone_pressure_plate',
    'polished_blackstone_pressure_plate', 'light_weighted_pressure_plate', 'heavy_weighted_pressure_plate']) {
    assert.deepEqual(terrainBlockBoxes(atOrigin(name)), [[1, 0, 1, 15, 1, 15]])
    for (const state of [{ powered: true }, { power: 1 }, { power: 15 }])
      assert.deepEqual(terrainBlockBoxes(atOrigin(name, state)), [[1, 0, 1, 15, .5, 15]])
    assert.deepEqual(terrainBlockBoxes(atOrigin(name, { powered: false, power: 0 })), [[1, 0, 1, 15, 1, 15]])
  }
})

test('standing/wall torches use matching variants, tilted geometry, bounded picking cells and outward winding', () => {
  for (const family of ['', 'soul_', 'redstone_']) {
    for (const wall of [false, true]) {
      for (const facing of ['north', 'east', 'south', 'west']) {
        for (const lit of [true, false]) {
          const name = `${family}${wall ? 'wall_' : ''}torch`
          const texture = `minecraft:${family}torch${family === 'redstone_' && !lit ? '_off' : ''}`
          const b = atOrigin(name, { facing, lit })
          const data = meshOne(b, { tileForTexture: name => name === texture ? 6 : undefined })
          assert.deepEqual([...data.blockTile], Array(24).fill(6), name)
          assert.equal(data.positions.length / 3, 24)
          assert.ok([...data.positions].every(value => value >= -.5 && value <= .5))
          assert.ok(Math.max(...coordinates(data, 1)) < .4)
          if (wall) {
            const axis = ['north', 'south'].includes(facing) ? 2 : 0
            const coords = coordinates(data, axis)
            const mean = coords.reduce((sum, n) => sum + n, 0) / coords.length
            assert.equal(Math.sign(mean), ['north', 'west'].includes(facing) ? 1 : -1)
            assert.ok(new Set(coordinates(data, 1)).size > 2, 'Wall torch is tilted, not a cuboid')
          } else assert.equal(Math.min(...coordinates(data, 1)), -.5)
          for (let i = 0; i < data.positions.length; i += 12) {
            const a = new Vector3().fromArray(data.positions, i)
            const b = new Vector3().fromArray(data.positions, i + 3).sub(a)
            const c = new Vector3().fromArray(data.positions, i + 6).sub(a)
            assert.ok(b.cross(c).dot(new Vector3().fromArray(data.normals, i)) > 0)
          }
        }
      }
    }
  }
})

const six = [[-1,0,0],[1,0,0],[0,-1,0],[0,1,0],[0,0,-1],[0,0,1]]
function observedNeighbors(entries, unknown = []) {
  const cells = new Map(entries.map(b => [`${b.x},${b.y},${b.z}`, b]))
  return (x,y,z) => cells.get(`${x},${y},${z}`) ??
    (unknown.includes(`${x},${y},${z}`) ? undefined : null)
}

test('sign mount follows the ID and legacy signs need a sole credible wall support', () => {
  const sign = atOrigin('sign')
  const support = block(0, 0, 1)
  const trapdoor = {
    ...block(0, -1, 0, 'minecraft:oak_trapdoor'),
    state: { open: false, half: 'top' }
  }
  const wall = { face: 'wall', facing: 'north' }
  assert.deepEqual(inferAttachmentState(sign, observedNeighbors([support])), wall)
  assert.deepEqual(inferAttachmentState(sign, observedNeighbors([support, trapdoor])), wall)
  assert.equal(inferAttachmentState(sign, observedNeighbors([support], ['0,-1,0'])), undefined)
  assert.equal(inferAttachmentState(sign, observedNeighbors([support, block(0, -1, 0)])), undefined)
  assert.equal(inferAttachmentState(sign, observedNeighbors([support, block(0, -1, 0, 'minecraft:oak_slab')])), undefined)
  assert.equal(inferAttachmentState(sign, observedNeighbors([block(0, 0, 1, 'minecraft:oak_trapdoor')])), undefined)
  assert.equal(inferAttachmentState(atOrigin('oak_sign'), observedNeighbors([support])), undefined)
  assert.deepEqual(inferAttachmentState(atOrigin('oak_wall_sign'), observedNeighbors([support])), {
    facing: 'north'
  })
  assert.equal(terrainBlockBoxes(atOrigin('oak_sign')).length, 2, 'Standing signs have a post')
  assert.equal(terrainBlockBoxes(atOrigin('oak_wall_sign')).length, 1, 'Wall signs have just the board')
})

test('attachment inference distinguishes observed air, unsupported blocks, unknowns and rotational symmetry', () => {
  const button = atOrigin('oak_button')
  assert.equal(isOrientationAttachment(button.name), true)
  assert.equal(isOrientationAttachment('minecraft:stone'), false)
  assert.equal(inferAttachmentState(button, () => undefined), undefined)
  assert.equal(inferAttachmentState(button, () => null), undefined)
  assert.equal(inferAttachmentState(button, observedNeighbors([], ['0,0,1'])), undefined,
    'Do not infer a mount without a confirmed support')
  const south = block(0,0,1), below = block(0,-1,0), above = block(0,1,0)
  assert.deepEqual(inferAttachmentState(button, observedNeighbors([south])), { face: 'wall', facing: 'north' })
  assert.deepEqual(inferAttachmentState(button, observedNeighbors([below])), { face: 'floor' },
    'Sole floor support does not determine a horizontal facing')
  assert.deepEqual(inferAttachmentState(button, observedNeighbors([above])), { face: 'ceiling' })
  assert.equal(inferAttachmentState(button, observedNeighbors([south], ['0,-1,0'])), undefined,
    'An unobserved lower neighbor is still a possible floor support')
  assert.deepEqual(inferAttachmentState(button, observedNeighbors([south, block(0,0,-1)])), { face: 'wall' },
    'Opposing supports determine the mount but not its facing')
  assert.deepEqual(inferAttachmentState(button, observedNeighbors([south, { ...below, name: 'minecraft:poppy' }])),
    { face: 'wall', facing: 'north' }, 'A known flower is not a support')
  assert.equal(inferAttachmentState(atOrigin('oak_button', { face: 'floor' }),
    observedNeighbors([south])), undefined, 'Known mount wins even if no support can be inferred')
  assert.deepEqual(inferAttachmentState(atOrigin('oak_button', { facing: 'north' }),
    observedNeighbors([south])), { face: 'wall' })
  assert.deepEqual(inferAttachmentState(atOrigin('oak_button', undefined, 'north'),
    observedNeighbors([south])), { face: 'wall' }, 'Legacy direction constrains inference')
  assert.equal(inferAttachmentState(atOrigin('oak_button', { face: 'floor' }),
    observedNeighbors([below])), undefined, 'Do not return known fields as inferred')
})

test('attachment inference respects ID mounting rules, vanilla facing and partial support faces', () => {
  for (const [offset, facing] of [[[0,0,1], 'north'], [[-1,0,0], 'east'],
    [[0,0,-1], 'south'], [[1,0,0], 'west']]) {
    const support = block(...offset)
    assert.deepEqual(inferAttachmentState(atOrigin('wall_torch'), observedNeighbors([support])), { facing })
    assert.equal(inferAttachmentState(atOrigin('torch'), observedNeighbors([support])), undefined,
      'A standing torch ID cannot become a wall torch')
    assert.deepEqual(inferAttachmentState(atOrigin('ladder'), observedNeighbors([support])), { facing })
  }
  assert.equal(inferAttachmentState(atOrigin('wall_torch'), observedNeighbors([block(0,-1,0)])), undefined,
    'A wall torch ID cannot attach to the floor')
  const southSlab = { ...block(0,0,1,'minecraft:oak_slab'), state: { type: 'bottom' } }
  assert.equal(inferAttachmentState(atOrigin('wall_torch'), observedNeighbors([southSlab])), undefined)
  const belowSlab = { ...southSlab, y: -1, z: 0, state: { type: 'top' } }
  assert.deepEqual(inferAttachmentState(atOrigin('stone_button'), observedNeighbors([belowSlab])), { face: 'floor' })
  assert.equal(inferAttachmentState(atOrigin('stone_button'),
    observedNeighbors([{ ...belowSlab, state: { type: 'bottom' } }])), undefined)
  assert.equal(inferAttachmentState(atOrigin('stone_button'),
    observedNeighbors([{ ...belowSlab, state: undefined }])), undefined,
    'Unknown slabs cannot prove a sturdy top')
  assert.deepEqual(inferAttachmentState(atOrigin('lantern'), observedNeighbors([block(0,-1,0)])),
    { hanging: false })
})

test('meshing infers across chunk boundaries using only explicit known air, passes display state to texture lookup', () => {
  const torch = { ...atOrigin('wall_torch'), x: 15 }
  const support = block(16,0,0)
  const chunk = terrainChunks([torch, support]).get('0,0,0')
  const facings = []
  const options = { tileForFace: b => { if (b === torch || b.name === torch.name) facings.push(b.state?.facing); return 1 } }
  meshTerrain(chunk, options)
  assert.ok(facings.every(facing => facing === undefined), 'Unknown neighbors keep inference ambiguous')
  facings.length = 0
  chunk.air = new Set(six.map(([x,y,z]) => `${x+15},${y},${z}`))
  meshTerrain(chunk, options)
  assert.ok(facings.length > 0 && facings.every(facing => facing === 'west'))
  assert.equal(torch.state, undefined, 'Display state does not pollute observations')
  facings.length = 0
  meshTerrain({ ...chunk, blocks: [{ ...torch, state: { facing: 'east' } }] }, options)
  assert.ok(facings.every(facing => facing === 'east'), 'Observed/manual state is consumed before inference')
})

test('selection hits actual plant/fixture geometry, not the old cell cube', () => {
  const camera = new PerspectiveCamera(75, 1, .1, 100)
  const pointer = new Vector2(), pick = createBlockPicker()
  for (const name of ['grass', 'poppy', 'wheat', 'torch', 'soul_torch', 'redstone_torch',
    'oak_button', 'stone_pressure_plate', 'oak_slab', 'oak_stairs']) {
    const b = atOrigin(name)
    const scene = new Scene()
    scene.add(terrainMesh([b]))
    camera.position.set(0, -.47, 10); camera.lookAt(0, -.47, 0)
    // Unknown buttons display an unverified wall model, centered vertically.
    if (name === 'oak_button') {
      camera.position.set(0, 0, 10); camera.lookAt(0, 0, 0)
    }
    assert.equal(pick(scene, camera, pointer), b, `${name} is actually pickable`)
    if (name !== 'oak_stairs') {
      camera.position.set(.48, .45, 10); camera.lookAt(.48, .45, 0)
      assert.equal(pick(scene, camera, pointer), null, `${name} does not have an invisible full-cube target`)
    }
  }
  for (const facing of ['north', 'east', 'south', 'west']) {
    const b = atOrigin('wall_torch', { facing })
    const data = meshOne(b)
    const center = [0,1,2].map(axis => {
      const values = coordinates(data, axis)
      return (Math.max(...values) + Math.min(...values)) / 2
    })
    const scene = new Scene()
    scene.add(terrainMesh([b]))
    camera.position.set(center[0], center[1], 10)
    camera.lookAt(...center)
    assert.equal(pick(scene, camera, pointer), b, `Tilted ${facing} torch is picked in its own cell`)
  }
})
