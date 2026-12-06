import type { BlockData } from '../components/BlockData'
import { blockForRendering } from './blockState.ts'
import { blockIndex, chunkBlocks } from './blockStore.ts'
import type { BlockGroup, BlockIndex, BlockSource } from './blockStore.ts'
import { MAX_BLOCK_LIGHT, terrainBlockEmission } from './terrainEmission.ts'
import { TERRAIN_CHUNK_SIZE as size, terrainBlocksSkylight } from './terrainMeshing.ts'

type Source = [x: number, y: number, z: number, level: number]
interface LightSection {
  blocks: BlockGroup
  sources: Source[]
}
export interface BlockLightSnapshot {
  origin: [number, number, number]
  sections: { blocks: number; sources: Source[] }[]
}

const sections = new WeakMap<BlockGroup, LightSection>()
const blockers = new WeakMap<BlockGroup, Pick<BlockData, 'x' | 'y' | 'z'>[]>()
const padding = MAX_BLOCK_LIGHT + 1
const width = size + padding * 2
const stride = width * width
const blocked = 255
const neighborOffsets = [-1, 1, -width, width, -stride, stride]

function lightSection(blocks: BlockGroup): LightSection {
  const cached = sections.get(blocks)
  if (cached) return cached
  const sources: Source[] = []
  for (const block of blocks) {
    const emission = terrainBlockEmission(blockForRendering(block))
    if (emission) sources.push([block.x, block.y, block.z, emission])
  }
  const section = { blocks, sources }
  sections.set(blocks, section)
  return section
}

/** A source's reach fits within one neighboring section in each direction. */
export class TerrainBlockLight {
  private readonly index: BlockIndex
  private readonly previousRegions?: ReadonlyMap<string, BlockLightRegion | undefined>
  private readonly regions = new Map<string, BlockLightRegion | undefined>()

  constructor(blocks: BlockSource, previous?: TerrainBlockLight) {
    this.index = blockIndex(blocks)
    this.previousRegions = previous?.regions
  }

  forChunk(id: string): BlockLightRegion | undefined {
    if (this.regions.has(id)) return this.regions.get(id)
    const [x, y, z] = id.split(',').map(Number)
    const nearby: LightSection[] = []
    for (let sy = y - 1; sy <= y + 1; sy++)
      for (let sz = z - 1; sz <= z + 1; sz++)
        for (let sx = x - 1; sx <= x + 1; sx++) {
          const cells = this.index.chunks.get(`${sx},${sy},${sz}`)
          if (cells) nearby.push(lightSection(chunkBlocks(cells)))
        }
    const old = this.previousRegions?.get(id)
    const region = nearby.some((section) => section.sources.length)
      ? old?.matches(nearby)
        ? old
        : new BlockLightRegion([x * size - padding, y * size - padding, z * size - padding], nearby)
      : undefined
    this.regions.set(id, region)
    return region
  }
}

export class BlockLightRegion {
  private readonly origin: BlockLightSnapshot['origin']
  private readonly sections: LightSection[]

  constructor(origin: BlockLightSnapshot['origin'], sections: LightSection[]) {
    this.origin = origin
    this.sections = sections
  }

  matches(nearby: LightSection[]): boolean {
    return (
      nearby.length === this.sections.length &&
      nearby.every((section, index) => section === this.sections[index])
    )
  }

  snapshot(idFor: (blocks: BlockGroup) => number): BlockLightSnapshot {
    return {
      origin: this.origin,
      sections: this.sections.map(({ blocks, sources }) => ({ blocks: idFor(blocks), sources }))
    }
  }

  static fromSnapshot(
    snapshot: BlockLightSnapshot,
    blocksFor: (id: number) => BlockData[]
  ): BlockLightRegion {
    return new BlockLightRegion(
      snapshot.origin,
      snapshot.sections.map(({ blocks, sources }) => ({ blocks: blocksFor(blocks), sources }))
    )
  }

  sampler(): (x: number, y: number, z: number) => number {
    const [baseX, baseY, baseZ] = this.origin
    const levels = new Uint8Array(width * stride)
    const indexAt = (x: number, y: number, z: number): number => {
      const dx = x - baseX,
        dy = y - baseY,
        dz = z - baseZ
      if (dx < 1 || dx >= width - 1 || dy < 1 || dy >= width - 1 || dz < 1 || dz >= width - 1)
        return -1
      return dx + dz * width + dy * stride
    }
    // Guard cells stop the flood crossing a row or layer boundary.
    levels.fill(blocked, 0, stride)
    levels.fill(blocked, (width - 1) * stride)
    for (let y = 1; y < width - 1; y++) {
      const layer = y * stride
      levels.fill(blocked, layer, layer + width)
      levels.fill(blocked, layer + stride - width, layer + stride)
      for (let z = 1; z < width - 1; z++) {
        const row = layer + z * width
        levels[row] = levels[row + width - 1] = blocked
      }
    }
    for (const { blocks } of this.sections) {
      let opaque = blockers.get(blocks)
      if (!opaque) {
        opaque = []
        for (const block of blocks) {
          if (terrainBlocksSkylight(block)) opaque.push({ x: block.x, y: block.y, z: block.z })
        }
        blockers.set(blocks, opaque)
      }
      for (const block of opaque) {
        const index = indexAt(block.x, block.y, block.z)
        if (index >= 0) levels[index] = blocked
      }
    }

    const queues = Array.from({ length: MAX_BLOCK_LIGHT + 1 }, () => [] as number[])
    for (const { sources } of this.sections)
      for (const [x, y, z, emission] of sources) {
        const index = indexAt(x, y, z)
        if (index < 0) continue
        // An opaque source can still emit through its own faces.
        levels[index] = emission
        queues[emission].push(index)
      }
    for (let level = MAX_BLOCK_LIGHT; level > 1; level--) {
      for (const index of queues[level]) {
        if (levels[index] !== level) continue
        for (const offset of neighborOffsets) {
          const next = index + offset
          if (levels[next] >= level - 1) continue
          levels[next] = level - 1
          queues[level - 1].push(next)
        }
      }
    }
    return (x, y, z) => {
      const index = indexAt(x, y, z)
      return index < 0 || levels[index] === blocked ? 0 : levels[index] * 17
    }
  }
}
