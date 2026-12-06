import type { BlockData } from '../components/BlockData'
import { blockIndex } from './blockStore.ts'
import type { BlockGroup, BlockSource, Cells } from './blockStore.ts'
import { localCell, PackedSection } from './packedTerrain.ts'
import { TERRAIN_CHUNK_SIZE as size, terrainBlocksSkylight } from './terrainMeshing.ts'

interface Section {
  blockers: BlockGroup
  roof: Float32Array
}
interface Column {
  sections: ReadonlyMap<number, Section>
  roof: Float32Array
}
type RegionColumn = Pick<Column, 'roof'> & {
  sections: ReadonlyMap<number, Pick<Section, 'blockers'>>
}
export interface SkylightSnapshot {
  x: number
  y: number
  z: number
  columns: ({ roof: Float32Array; sections: [number, number][] } | undefined)[]
}

const sections = new WeakMap<Cells, Section>()
const noRoof = -Infinity
const daylight = 7
const blocked = 255
const padding = daylight + 1 // Includes the cell outside each face and a guard layer.
const width = size + padding * 2
const stride = width * width
const neighbors = [-1, 1, -width, width, -stride, stride]
const columnKey = (x: number, z: number) => `${x},${z}`
const roofCell = (x: number, z: number) => (z & 15) * size + (x & 15)

function sectionFor(id: string, cells: Cells): Section {
  const cached = sections.get(cells)
  if (cached) return cached
  const roof = new Float32Array(size * size).fill(noRoof)
  const blockers: BlockData[] = []
  for (const block of cells.values()) {
    if (!terrainBlocksSkylight(block)) continue
    const index = roofCell(block.x, block.z)
    roof[index] = Math.max(roof[index], block.y)
    // A skylight blocker is only a coordinate; its appearance is already in the terrain palette.
    blockers.push({ x: block.x, y: block.y, z: block.z, name: 'minecraft:stone', direction: null })
  }
  const section = {
    blockers: cells instanceof PackedSection
      ? PackedSection.from(id, new Map(blockers.map((block) => [localCell(block), block])))
      : blockers,
    roof
  }
  sections.set(cells, section)
  return section
}

/** Column roofs include every loaded height; light travels only a few cells around openings. */
export class TerrainSkylight {
  private readonly version: object
  private readonly columns: Map<string, Column>
  private readonly regions = new Map<string, SkylightRegion>()
  private readonly previousRegions?: ReadonlyMap<string, SkylightRegion>

  constructor(blocks: BlockSource, previous?: TerrainSkylight) {
    const index = blockIndex(blocks)
    this.version = index.version
    const incremental = previous && index.parentVersion === previous.version
    this.columns = new Map(incremental ? previous.columns : undefined)
    this.previousRegions = previous?.regions
    const edits = new Map<string, Map<number, Section>>()
    for (const id of incremental ? index.changed : index.chunks.keys()) {
      const [x, y, z] = id.split(',').map(Number)
      const key = columnKey(x, z)
      let levels = edits.get(key)
      if (!levels) {
        levels = new Map(this.columns.get(key)?.sections)
        edits.set(key, levels)
      }
      const cells = index.chunks.get(id)
      const section = cells && sectionFor(id, cells)
      if (section && (Array.isArray(section.blockers) ? section.blockers.length : section.blockers.size))
        levels.set(y, section)
      else levels.delete(y)
    }
    for (const [key, levels] of edits) {
      if (!levels.size) {
        this.columns.delete(key)
        continue
      }
      const old = previous?.columns.get(key)
      if (
        old?.sections.size === levels.size &&
        [...levels].every(([y, part]) => old.sections.get(y) === part)
      ) {
        this.columns.set(key, old)
        continue
      }
      const roof = new Float32Array(size * size).fill(noRoof)
      for (const section of levels.values())
        for (let cell = 0; cell < roof.length; cell++)
          roof[cell] = Math.max(roof[cell], section.roof[cell])
      this.columns.set(key, { sections: levels, roof })
    }
  }

  forChunk(id: string): SkylightRegion {
    const existing = this.regions.get(id)
    if (existing) return existing
    const [x, y, z] = id.split(',').map(Number)
    const columns: (Column | undefined)[] = []
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) columns.push(this.columns.get(columnKey(x + dx, z + dz)))
    const old = this.previousRegions?.get(id)
    const region = old?.matches(columns) ? old : new SkylightRegion(x, y, z, columns)
    this.regions.set(id, region)
    return region
  }
}

export class SkylightRegion {
  private readonly x: number
  private readonly y: number
  private readonly z: number
  private readonly columns: readonly (RegionColumn | undefined)[]

  constructor(x: number, y: number, z: number, columns: readonly (RegionColumn | undefined)[]) {
    this.x = x
    this.y = y
    this.z = z
    this.columns = columns
  }

  matches(columns: readonly (Column | undefined)[]): boolean {
    return columns.every((column, index) => this.columns[index] === column)
  }

  snapshot(idFor: (blocks: BlockGroup) => number): SkylightSnapshot {
    return {
      x: this.x,
      y: this.y,
      z: this.z,
      columns: this.columns.map((column) => {
        if (!column) return undefined
        const sections: [number, number][] = []
        for (let y = this.y - 1; y <= this.y + 1; y++) {
          const section = column.sections.get(y)
          if (section) sections.push([y, idFor(section.blockers)])
        }
        return { roof: column.roof, sections }
      })
    }
  }

  static fromSnapshot(
    { x, y, z, columns }: SkylightSnapshot,
    blocksFor: (id: number) => BlockData[]
  ): SkylightRegion {
    return new SkylightRegion(
      x,
      y,
      z,
      columns.map(
        (column) =>
          column && {
            roof: column.roof,
            sections: new Map(column.sections.map(([y, id]) => [y, { blockers: blocksFor(id) }]))
          }
      )
    )
  }

  private roofAt(x: number, z: number): number {
    const column = Math.floor(x / size) - this.x + 1 + (Math.floor(z / size) - this.z + 1) * 3
    return this.columns[column]?.roof[roofCell(x, z)] ?? noRoof
  }

  /** A sampler is local to one mesh build; open surfaces never allocate a volume. */
  sampler(): (x: number, y: number, z: number) => number {
    const baseX = this.x * size - padding
    const baseY = this.y * size - padding
    const baseZ = this.z * size - padding
    let light: Uint8Array | undefined
    return (x, y, z) => {
      if (y > this.roofAt(x, z)) return 255
      light ??= this.propagate(baseX, baseY, baseZ)
      const level = light[x - baseX + (z - baseZ) * width + (y - baseY) * stride]
      return level === blocked ? 0 : Math.round((level / daylight) * 255)
    }
  }

  private propagate(baseX: number, baseY: number, baseZ: number): Uint8Array {
    // The solid guard at the volume's edges keeps the neighbor offsets in bounds.
    const light = new Uint8Array(width * stride).fill(blocked)
    for (let z = 1; z < width - 1; z++)
      for (let x = 1; x < width - 1; x++) {
        const roof = this.roofAt(baseX + x, baseZ + z)
        for (let y = 1; y < width - 1; y++)
          light[x + z * width + y * stride] = baseY + y > roof ? daylight : 0
      }
    for (const column of this.columns) {
      if (!column) continue
      for (let sy = this.y - 1; sy <= this.y + 1; sy++) {
        const section = column.sections.get(sy)
        if (!section) continue
        for (const block of section.blockers) {
          const x = block.x - baseX
          const y = block.y - baseY
          const z = block.z - baseZ
          if (x > 0 && x < width - 1 && y > 0 && y < width - 1 && z > 0 && z < width - 1)
            light[x + z * width + y * stride] = blocked
        }
      }
    }

    // Seed covered air next to open sky, then let light fade one level per step.
    const queue = new Uint16Array(light.length)
    let tail = 0
    for (let index = 0; index < light.length; index++) {
      if (light[index] !== 0) continue
      for (const offset of neighbors) {
        if (light[index + offset] !== daylight) continue
        light[index] = daylight - 1
        queue[tail++] = index
        break
      }
    }
    for (let head = 0; head < tail; head++) {
      const index = queue[head]
      const level = light[index] - 1
      if (!level) break
      for (const offset of neighbors) {
        const next = index + offset
        if (light[next] !== 0) continue
        light[next] = level
        queue[tail++] = next
      }
    }
    return light
  }
}
