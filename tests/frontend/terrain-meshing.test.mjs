import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { terrainChunks, meshTerrain } from '../../frontend/src/renderer/src/lib/terrainMeshing.ts'
import { terrainBlockBoxes } from '../../frontend/src/renderer/src/lib/terrainBlockShapes.ts'
import { TerrainSkylight } from '../../frontend/src/renderer/src/lib/terrainSkylight.ts'
import { blockChunkKey, blockIndex, BlockEdits, materializeBlocks } from '../../frontend/src/renderer/src/lib/blockStore.ts'
import { createBlockPicker, terrainHitCell } from '../../frontend/src/renderer/src/lib/blockPicking.ts'
import { countViewportGeometry } from '../../frontend/src/renderer/src/lib/viewportStatistics.ts'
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
  assert.equal(shapes('oak_slab', undefined), undefined)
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
