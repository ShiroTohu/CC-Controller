import type { BlockData, BlockState } from '../components/BlockData'

export type TerrainPoint = Pick<BlockData, 'x' | 'y' | 'z'>
export type SectionOrigin = [number, number, number]
export type TerrainStyle = Omit<BlockData, keyof TerrainPoint>

export const localCell = ({ x, y, z }: TerrainPoint): number =>
  (x & 15) | ((y & 15) << 4) | ((z & 15) << 8)

export function cellPosition([x, y, z]: SectionOrigin, cell: number): TerrainPoint {
  return { x: x + (cell & 15), y: y + ((cell >> 4) & 15), z: z + (cell >> 8) }
}

function findCell(data: Uint16Array, cell: number, stride: number): number {
  let low = 0
  let high = data.length / stride
  while (low < high) {
    const middle = (low + high) >>> 1
    if (data[middle * stride] < cell) low = middle + 1
    else high = middle
  }
  const offset = low * stride
  return data[offset] === cell ? offset : -1
}

function stateKey(state: BlockData['state']): [string, BlockState[string]][] | null | undefined {
  return state == null ? state : Object.entries(state).sort(([a], [b]) => a.localeCompare(b))
}

/** Exact solid cells. Known air is stored separately; neither implies anything about absent cells. */
export class PackedSection {
  readonly origin: SectionOrigin
  readonly data: Uint16Array
  readonly palette: readonly TerrainStyle[]
  readonly size: number

  constructor(origin: SectionOrigin, data: Uint16Array, palette: readonly TerrainStyle[]) {
    this.origin = origin
    this.data = data
    this.palette = palette
    this.size = data.length / 2
  }

  static from(id: string, cells: ReadonlyMap<number, BlockData>): PackedSection {
    const origin = id.split(',').map((part) => Number(part) * 16) as SectionOrigin
    const data = new Uint16Array(cells.size * 2)
    const palette: TerrainStyle[] = []
    const styles = new Map<string, number>()
    let offset = 0
    for (const cell of [...cells.keys()].sort((a, b) => a - b)) {
      const { name, direction, state, manual_state, state_revision } = cells.get(cell)!
      const key = JSON.stringify({
        name,
        direction,
        state: stateKey(state),
        manual_state: stateKey(manual_state),
        state_revision
      })
      let style = styles.get(key)
      if (style === undefined) {
        style = palette.length
        styles.set(key, style)
        palette.push({
          name,
          direction,
          ...(state !== undefined && { state }),
          ...(manual_state !== undefined && { manual_state }),
          ...(state_revision !== undefined && { state_revision })
        })
      }
      data[offset++] = cell
      data[offset++] = style
    }
    return new PackedSection(origin, data, palette)
  }

  get(cell: number): BlockData | undefined {
    const offset = findCell(this.data, cell, 2)
    return offset === -1 ? undefined : this.blockAt(offset)
  }

  has(cell: number): boolean {
    return findCell(this.data, cell, 2) !== -1
  }

  private blockAt(offset: number): BlockData {
    return {
      ...cellPosition(this.origin, this.data[offset]),
      ...this.palette[this.data[offset + 1]]
    }
  }

  *positions(matches?: (name: string) => boolean): IterableIterator<TerrainPoint> {
    const included = matches && this.palette.map(({ name }) => matches(name))
    if (included && !included.includes(true)) return
    for (let offset = 0; offset < this.data.length; offset += 2) {
      if (!included || included[this.data[offset + 1]]) {
        yield cellPosition(this.origin, this.data[offset])
      }
    }
  }

  partition(matches: (name: string, cell: number) => boolean): [PackedSection?, PackedSection?] {
    const solid: number[] = []
    const faded: number[] = []
    for (let offset = 0; offset < this.data.length; offset += 2) {
      const cell = this.data[offset]
      const style = this.data[offset + 1]
      const target = matches(this.palette[style].name, cell) ? solid : faded
      target.push(cell, style)
    }
    const subset = (data: number[]): PackedSection | undefined => {
      if (data.length === this.data.length) return this
      return data.length
        ? new PackedSection(this.origin, Uint16Array.from(data), this.palette)
        : undefined
    }
    return [subset(solid), subset(faded)]
  }

  *values(): IterableIterator<BlockData> {
    for (let offset = 0; offset < this.data.length; offset += 2) yield this.blockAt(offset)
  }

  *[Symbol.iterator](): IterableIterator<BlockData> {
    yield* this.values()
  }
}

export class PackedAir {
  readonly data: Uint16Array
  readonly size: number

  constructor(cells: ReadonlySet<number> | Uint16Array) {
    this.data = cells instanceof Uint16Array ? cells : Uint16Array.from([...cells].sort((a, b) => a - b))
    this.size = this.data.length
  }

  has(cell: number): boolean {
    return findCell(this.data, cell, 1) !== -1
  }

  [Symbol.iterator](): IterableIterator<number> {
    return this.data.values()
  }
}
