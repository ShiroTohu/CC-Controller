import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { deserialize, serialize } from 'node:v8'
import {
  BlockEdits,
  blockChunkKey,
  blockIndex,
  materializeBlocks,
  observedNeighbor
} from '../../frontend/src/renderer/src/lib/blockStore.ts'
import { filterBlockTypes } from '../../frontend/src/renderer/src/lib/blockTypeFilter.ts'
import { meshTerrain, terrainChunks } from '../../frontend/src/renderer/src/lib/terrainMeshing.ts'

// Synthetic section snapshots only. The packed envelope is an instrument, not a protocol.
const capacity = 16 ** 3
const headerBytes = 24
const bitmapBytes = capacity / 8
const styles = [
  { name: 'minecraft:stone', direction: null },
  { name: 'minecraft:oak_stairs', direction: 'north', state: { half: 'bottom', waterlogged: false } },
  { name: 'minecraft:oak_button', direction: 'east', state: { powered: false }, manual_state: { pressed: true } },
  { name: 'minecraft:deepslate', direction: null, state: { variant: 2 } }
]
const formats = ['dense', 'sparse', 'bitmap']
const ordinal = ({ x, y, z }) => (x & 15) | ((y & 15) << 4) | ((z & 15) << 8)
const point = ({ x, y, z }, cell) => ({
  x: x * 16 + (cell & 15),
  y: y * 16 + ((cell >> 4) & 15),
  z: z * 16 + (cell >> 8)
})
const sectionKey = ({ x, y, z }) => `${x},${y},${z}`
const stringify = (value) => Buffer.from(JSON.stringify(value))
const sizes = (bytes) => ({ raw: bytes.byteLength, gzip: gzipSync(bytes).byteLength })

function fixture(x, solids, air, wide = false) {
  const section = { x, y: -1, z: -2, revision: 'shared:42', blocks: [], air: [] }
  for (let i = 0; i < solids + air; i++) {
    // An odd multiplier visits each of the 4096 addresses once.
    const cell = (i * 2053 + 31) % capacity
    if (i >= solids) section.air.push(cell)
    else {
      const style = wide ? { ...styles[3], state: { variant: i } } : styles[i % styles.length]
      section.blocks.push({ ...point(section, cell), ...style })
    }
  }
  if (!air) delete section.air
  return section
}

function encode(section, format) {
  const palette = []
  const styleIds = new Map()
  const values = new Uint16Array(capacity)
  for (const cell of section.air ?? []) values[cell] = 1
  for (const { x, y, z, ...style } of section.blocks) {
    const key = JSON.stringify(style)
    let id = styleIds.get(key)
    if (id === undefined) {
      id = palette.length + 2
      styleIds.set(key, id)
      palette.push(style)
    }
    values[ordinal({ x, y, z })] = id
  }
  const width = palette.length <= 254 ? 1 : 2
  const count = values.reduce((total, id) => total + Number(id !== 0), 0)
  const revision = Buffer.from(section.revision)
  const metadata = stringify(palette)
  const prefixBytes = format === 'bitmap' ? bitmapBytes : 0
  const cellBytes = format === 'dense' ? capacity * width : count * (width + (format === 'sparse' ? 2 : 0))
  const start = headerBytes + revision.length + metadata.length
  const out = Buffer.alloc(start + prefixBytes + cellBytes)
  out.writeUInt8(1, 0)
  out.writeUInt8(formats.indexOf(format) * 2 + width - 1, 1)
  out.writeUInt16LE(count, 2)
  out.writeInt32LE(section.x, 4)
  out.writeInt32LE(section.y, 8)
  out.writeInt32LE(section.z, 12)
  out.writeUInt16LE(revision.length, 16)
  out.writeUInt32LE(metadata.length, 18)
  revision.copy(out, headerBytes)
  metadata.copy(out, headerBytes + revision.length)
  let offset = start + prefixBytes
  for (let cell = 0; cell < capacity; cell++) {
    const id = values[cell]
    if (format !== 'dense' && !id) continue
    if (format === 'sparse') offset = out.writeUInt16LE(cell, offset)
    if (format === 'bitmap') out[start + (cell >> 3)] |= 1 << (cell & 7)
    offset = out.writeUIntLE(id, offset, width)
  }
  assert.equal(offset, out.length)
  return { out, width, paletteBytes: metadata.length }
}

function decode(out) {
  assert.equal(out[0], 1)
  const format = formats[out[1] >> 1]
  const width = (out[1] & 1) + 1
  const count = out.readUInt16LE(2)
  const paletteOffset = headerBytes + out.readUInt16LE(16)
  const start = paletteOffset + out.readUInt32LE(18)
  const palette = JSON.parse(out.toString('utf8', paletteOffset, start))
  const section = {
    x: out.readInt32LE(4), y: out.readInt32LE(8), z: out.readInt32LE(12),
    revision: out.toString('utf8', headerBytes, paletteOffset), blocks: []
  }
  let offset = start + (format === 'bitmap' ? bitmapBytes : 0)
  for (let i = 0; i < (format === 'sparse' ? count : capacity); i++) {
    const cell = format === 'sparse' ? out.readUInt16LE(offset) : i
    if (format === 'sparse') offset += 2
    if (format === 'bitmap' && !(out[start + (cell >> 3)] & (1 << (cell & 7)))) continue
    const id = out.readUIntLE(offset, width)
    offset += width
    if (id === 1) (section.air ??= []).push(cell)
    else if (id >= 2) section.blocks.push({ ...point(section, cell), ...palette[id - 2] })
  }
  assert.equal(offset, out.length)
  return section
}

function currentIndex(sections, base = blockIndex([])) {
  const edits = new BlockEdits(base)
  for (const section of sections) edits.replaceChunk(sectionKey(section), section.blocks, section.air)
  return edits.commit()
}

function canonical(section) {
  return {
    ...section,
    blocks: [...section.blocks].sort((a, b) => ordinal(a) - ordinal(b)),
    air: [...(section.air ?? [])].sort((a, b) => a - b)
  }
}

function verify(section, decoded, index) {
  assert.deepEqual(canonical(decoded), canonical(section))
  const solids = new Map(decoded.blocks.map((block) => [ordinal(block), block]))
  const air = new Set(decoded.air)
  for (let i = 0; i < capacity; i++) {
    const position = point(decoded, i)
    assert.equal(blockChunkKey(position), sectionKey(section))
    assert.deepEqual(observedNeighbor(index, position), solids.get(i) ?? (air.has(i) ? null : undefined))
  }
}

function sectionResults(section) {
  const index = currentIndex([section])
  const encoded = {}
  for (const format of formats) {
    const { out, width, paletteBytes } = encode(section, format)
    verify(section, decode(out), index)
    encoded[format] = { ...sizes(out), width, paletteBytes }
  }
  return {
    solid: section.blocks.length,
    air: section.air?.length ?? 0,
    unknown: capacity - section.blocks.length - (section.air?.length ?? 0),
    json: sizes(stringify(section)),
    ...encoded
  }
}

function sparseEdits(section, untouched) {
  const base = currentIndex([section, untouched])
  const key = sectionKey(section)
  const edits = new BlockEdits(base)
  const known = new Set(section.blocks.map(ordinal).concat(section.air))
  const [unknownToAir, unknownToSolid] =
    Array.from({ length: capacity }, (_, i) => i).filter((i) => !known.has(i))
  const [airToUnknown, airToSolid, keepAir] = section.air
  const [solidToAir, solidToUnknown, changeSolid] = section.blocks.map(ordinal)
  const airBlock = { name: 'minecraft:air', direction: null }
  const changes = [
    [unknownToAir, airBlock], [unknownToSolid, styles[0]], [airToUnknown, undefined],
    [airToSolid, styles[1]], [solidToAir, airBlock], [solidToUnknown, undefined],
    [changeSolid, styles[3]], [keepAir, airBlock]
  ]
  const solids = new Map(section.blocks.map((block) => [ordinal(block), block]))
  const air = new Set(section.air)
  for (const [cell, style] of changes) {
    const position = point(section, cell)
    if (style) edits.set({ ...position, ...style })
    else edits.delete(position)
    solids.delete(cell)
    air.delete(cell)
    if (style === airBlock) air.add(cell)
    else if (style) solids.set(cell, { ...position, ...style })
  }
  const expected = { ...section, revision: 'shared:43', blocks: [...solids.values()], air: [...air] }
  const edited = edits.commit()
  const replacement = currentIndex([expected], base)
  assert.deepEqual([...edited.changed], [key])
  assert.strictEqual(edited.chunks.get(sectionKey(untouched)), base.chunks.get(sectionKey(untouched)))
  assert.strictEqual(currentIndex([section], base), base)
  assert.equal(materializeBlocks(edited).length, expected.blocks.length + untouched.blocks.length)
  for (const format of formats) {
    const decoded = decode(encode(expected, format).out)
    verify(expected, decoded, edited)
    verify(expected, decoded, replacement)
  }
  // This negative control catches a codec that collapses known air into unknown.
  const withoutAir = { ...expected, air: [] }
  assert.throws(() => verify(withoutAir, withoutAir, edited), { code: 'ERR_ASSERTION' })
  return { operations: changes.length, changedCells: changes.length - 1, noOp: 1, after: sectionResults(expected) }
}

function meshCounts(mesh) {
  const { positions, normals, indices, blockUV, blockTile } = mesh
  const vertices = positions.length / 3
  const meshBytes = positions.byteLength + normals.byteLength + indices.byteLength +
    blockUV.byteLength + blockTile.byteLength
  const narrow = Uint16Array.from(indices)
  assert.ok(narrow.every((index, i) => index === indices[i]))
  return { quads: mesh.materials.length, vertices, indices: indices.length, meshBytes, index16Bytes: narrow.byteLength }
}

function projectedAt(mesh, px, py) {
  const { positions, indices } = mesh
  const cross = (ax, ay, bx, by) => ax * by - ay * bx
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3]
    const ax = positions[a], ay = positions[a + 1]
    const abx = positions[b] - ax, aby = positions[b + 1] - ay
    const acx = positions[c] - ax, acy = positions[c + 1] - ay
    const area = cross(abx, aby, acx, acy)
    if (!area) continue
    const u = cross(px - ax, py - ay, acx, acy) / area
    const v = cross(abx, aby, px - ax, py - ay) / area
    if (u >= 0 && v >= 0 && u + v <= 1) return true
  }
  return false
}

function meshControls() {
  const wall = fixture(-1, 0, 0)
  wall.y = 0
  wall.z = 0
  const stone = (x, y, z) => ({ x, y, z, ...styles[0] })
  const features = { arch: [], window: [], roofNotch: [] }
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 10; x++) {
      const arch = (y < 4 && x >= 3 && x <= 6) || (y === 4 && x >= 4 && x <= 5) || (y === 5 && x === 4)
      const window = y >= 4 && y <= 5 && x === 1
      const roofNotch = y === 7 && x >= 2 && x <= 3
      if (arch) features.arch.push([x - 16, y])
      if (window) features.window.push([x - 16, y])
      if (roofNotch) features.roofNotch.push([x - 16, y])
      if (!arch && !window && !roofNotch) wall.blocks.push(stone(x - 16, y, 0))
    }
  }
  const expected = new Set(wall.blocks.map(ordinal))
  wall.air = Array.from({ length: 128 }, (_, i) => i).filter((cell) => !expected.has(cell))
  const coarse = new Map()
  for (const { x, y, z } of wall.blocks) {
    const origin = [x, y, z].map((axis) => Math.floor(axis / 2) * 2)
    for (let dz = 0; dz < 2; dz++)
      for (let dy = 0; dy < 2; dy++)
        for (let dx = 0; dx < 2; dx++) {
          const block = stone(origin[0] + dx, origin[1] + dy, origin[2] + dz)
          coarse.set(ordinal(block), block)
        }
  }
  const singleMesh = (blocks) => meshTerrain([...terrainChunks(blocks).values()][0], { tileForFace: () => 1 })
  const original = singleMesh(wall.blocks)
  const exact = singleMesh(decode(encode(wall, 'sparse').out).blocks)
  const proxy = singleMesh([...coarse.values()])
  const samples = Array.from({ length: 80 }, (_, i) => [(i % 10) - 16, Math.floor(i / 10), 0])
  const mismatch = (mesh) => samples.filter(([x, y, z]) =>
    projectedAt(mesh, x, y) !== expected.has(ordinal({ x, y, z }))).length
  assert.deepEqual(exact, original)
  assert.equal(mismatch(original), 0)
  assert.equal(mismatch(exact), 0)
  assert.ok(mismatch(proxy) > 0)

  const touching = [stone(-1, 0, 0), { ...stone(0, 0, 0), name: 'minecraft:deepslate' }]
  const quads = (blocks) => [...terrainChunks(blocks).values()]
    .reduce((total, chunk) => total + meshTerrain(chunk).materials.length, 0)
  const layers = filterBlockTypes(touching, [styles[0].name])
  const filter = { unfiltered: quads(touching), solid: quads(layers.solid), faded: quads(layers.faded) }
  assert.deepEqual(filter, { unfiltered: 10, solid: 6, faded: 6 })
  const coarseOcclusion = Object.fromEntries(Object.entries(features).map(([name, cells]) => [
    name, { openSamples: cells.length, filled: cells.filter(([x, y]) => projectedAt(proxy, x, y)).length }
  ]))
  return {
    samples: samples.length,
    occupiedSamples: expected.size,
    original: { ...meshCounts(original), projectionMismatch: mismatch(original) },
    exact: { ...meshCounts(exact), projectionMismatch: mismatch(exact) },
    coarse: { ...meshCounts(proxy), projectionMismatch: mismatch(proxy) },
    coarseOcclusion,
    filter
  }
}

function batchResults(chunks) {
  const chosen = chunks.map((section) => formats
    .map((format) => ({ format, bytes: encode(section, format).out }))
    .reduce((smallest, choice) => choice.bytes.length < smallest.bytes.length ? choice : smallest).format)
  const encodePacked = () => chunks.map((section, i) => encode(section, chosen[i]).out)
  const packed = encodePacked()
  const json = stringify({ chunks })
  const jsonGzip = gzipSync(json)
  const packedGzip = gzipSync(Buffer.concat(packed))
  function medianMs(run) {
    for (let i = 0; i < 10; i++) run()
    const samples = Array.from({ length: 51 }, () => {
      const start = performance.now()
      run()
      return performance.now() - start
    }).sort((a, b) => a - b)
    return samples[25]
  }
  function legacyIndex(sections) {
    const blocks = sections.flatMap((section) => section.blocks.concat(
      (section.air ?? []).map((cell) => ({
        ...point(section, cell), name: 'minecraft:air', direction: null
      }))
    ))
    return blockIndex(blocks)
  }
  const index = currentIndex(chunks)
  const legacy = legacyIndex(chunks)
  for (const section of chunks) verify(section, decode(encode(section, 'sparse').out), legacy)
  const canonicalStorage = (source) => ({
    solids: [...source.chunks].map(([key, cells]) => [key, Array.from(cells.values())]),
    air: [...source.air].map(([key, cells]) => [key, [...cells]])
  })
  // Serialization sizes are a structure-size comparison, not measurements of live heap.
  const packedStorage = {
    solids: [...index.chunks].map(([key, { origin, data, palette }]) => [key, origin, data, palette]),
    air: [...index.air].map(([key, { data }]) => [key, data])
  }
  const backingBytes = [...index.chunks.values(), ...index.air.values()]
    .reduce((bytes, section) => bytes + section.data.byteLength, 0)
  const clone = deserialize(serialize(packedStorage))
  assert.equal(clone.solids.reduce((count, [, , data]) => count + data.length / 2, 0), index.size)
  return {
    json: sizes(json),
    adaptive: sizes(Buffer.concat(packed)),
    chosen,
    cpuP50Ms: {
      jsonEncode: medianMs(() => stringify({ chunks })),
      packedEncode: medianMs(encodePacked),
      jsonEncodeGzip: medianMs(() => gzipSync(stringify({ chunks }))),
      packedEncodeGzip: medianMs(() => gzipSync(Buffer.concat(encodePacked()))),
      jsonDecode: medianMs(() => JSON.parse(json)),
      packedDecode: medianMs(() => packed.map(decode)),
      jsonDecodeAndApply: medianMs(() => currentIndex(JSON.parse(json).chunks)),
      packedDecodeAndApply: medianMs(() => currentIndex(packed.map(decode)))
    },
    residency: {
      solids: index.size, backingBytes,
      objectStructureBytes: serialize(canonicalStorage(legacy)).byteLength,
      packedStructureBytes: serialize(packedStorage).byteLength
    }
  }
}

const fixtures = {
  dense: fixture(-1, 3584, 384),
  sparse: fixture(-2, 128, 192),
  verySparse: fixture(-3, 8, 12),
  airOnly: fixture(-4, 0, 1000),
  widePalette: fixture(-5, 320, 64, true),
  empty: fixture(-6, 0, 0)
}
console.log(JSON.stringify({
  node: process.version,
  sections: Object.fromEntries(Object.entries(fixtures).map(([name, section]) => [name, sectionResults(section)])),
  batch: batchResults([fixtures.dense, fixtures.sparse, fixtures.verySparse, fixtures.airOnly]),
  edits: sparseEdits(fixtures.sparse, fixtures.dense),
  mesh: meshControls()
}, null, 2))
