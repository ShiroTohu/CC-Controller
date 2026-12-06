import type { BlockData } from '../components/BlockData'
import TerrainWorker from './terrainMesh.worker?worker'
import { buildTerrainMesh } from './terrainMeshData'
import type { MeshInput, MeshRequest, PackedBlocks, TerrainMeshData } from './terrainMeshData'
import { effectiveBlockState } from './blockState'

interface Job {
  input: MeshInput
  origin: number[]
  deliver: (data: TerrainMeshData) => void
  cancelled: boolean
}

/** One outstanding build, with at most one finished mesh published per animation frame. */
export class TerrainMesher {
  private readonly focus: () => { x: number; y: number; z: number }
  private readonly pending = new Set<Job>()
  private readonly groups = new Map<BlockData[], number>()
  private lastAtlas?: MeshInput['atlas']
  private nextGroup = 0
  private frame?: number
  private worker?: Worker | null
  private building?: Job
  private finished?: { job: Job; data: TerrainMeshData }

  constructor(focus: () => { x: number; y: number; z: number }) {
    this.focus = focus
  }

  request(input: MeshInput, deliver: Job['deliver']): () => void {
    const origin = input.chunk.key.split(',').map((coordinate) => Number(coordinate) * 16 + 7.5)
    const job = { input, origin, deliver, cancelled: false }
    this.pending.add(job)
    this.schedule()
    return () => {
      job.cancelled = true
      this.pending.delete(job)
    }
  }

  dispose(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame)
    this.frame = undefined
    this.worker?.terminate()
    this.worker = undefined
    this.pending.clear()
    this.groups.clear()
    this.lastAtlas = undefined
    this.building = this.finished = undefined
  }

  private schedule(): void {
    if (this.frame === undefined && (this.finished || (!this.building && this.pending.size))) {
      this.frame = requestAnimationFrame(this.pump)
    }
  }

  private readonly pump = (): void => {
    this.frame = undefined
    if (this.finished) {
      const { job, data } = this.finished
      this.finished = undefined
      if (!job.cancelled) job.deliver(data)
    }

    const focus = this.focus()
    let closest: Job | undefined
    let distance = Infinity
    for (const job of this.pending) {
      const [x, y, z] = job.origin
      const squared = (x - focus.x) ** 2 + (y - focus.y) ** 2 + (z - focus.z) ** 2
      if (squared < distance) {
        closest = job
        distance = squared
      }
    }
    if (!closest) return
    this.pending.delete(closest)
    const worker = this.getWorker()
    if (!worker) {
      closest.deliver(buildTerrainMesh(closest.input))
      this.schedule()
      return
    }
    this.building = closest
    try {
      const request = this.pack(closest.input)
      const transfer = request.added.map(([, data]) => data.buffer)
      worker.postMessage(request, transfer)
    } catch {
      this.fallback()
    }
  }

  private getWorker(): Worker | null {
    if (this.worker !== undefined) return this.worker
    try {
      const worker = new TerrainWorker({ name: 'terrain-mesher' })
      this.worker = worker
      worker.onmessage = (event: MessageEvent<TerrainMeshData>) => {
        if (this.worker !== worker || !this.building) return
        this.finished = { job: this.building, data: event.data }
        this.building = undefined
        this.schedule()
      }
      worker.onerror = (event) => {
        if (this.worker !== worker) return
        event.preventDefault()
        this.fallback()
      }
      worker.onmessageerror = () => {
        if (this.worker === worker) this.fallback()
      }
      return worker
    } catch {
      this.fallback()
      return null
    }
  }

  private fallback(): void {
    this.worker?.terminate()
    this.worker = null
    this.groups.clear()
    this.lastAtlas = undefined
    if (this.building && !this.building.cancelled) this.pending.add(this.building)
    this.building = undefined
    this.schedule()
  }

  private pack({ chunk, atlas, skylight, blockLight }: MeshInput): MeshRequest {
    const added: PackedBlocks[] = []
    const idFor = (blocks: BlockData[]): number => {
      const previous = this.groups.get(blocks)
      if (previous !== undefined) {
        this.groups.delete(blocks)
        this.groups.set(blocks, previous)
        return previous
      }
      const id = ++this.nextGroup
      const data = new Int32Array(blocks.length * 4)
      const styles: PackedBlocks[2] = []
      const styleIds = new Map<string, number>()
      blocks.forEach((block, i) => {
        const { x, y, z, name, direction } = block
        const state = effectiveBlockState(block)
        const properties = state ? JSON.stringify(Object.entries(state).sort()) : ''
        const key = `${name}\0${direction ?? ''}\0${properties}`
        let style = styleIds.get(key)
        if (style === undefined) {
          style = styles.length
          styleIds.set(key, style)
          styles.push([name, direction, state ?? undefined])
        }
        const start = i * 4
        data[start] = x
        data[start + 1] = y
        data[start + 2] = z
        data[start + 3] = style
      })
      this.groups.set(blocks, id)
      added.push([id, data, styles])
      return id
    }
    const entry = {
      key: chunk.key,
      blocks: idFor(chunk.blocks),
      neighbors: chunk.neighbors.map(idFor),
      air: chunk.air
    }
    const lighting = skylight?.snapshot(idFor)
    const localLight = blockLight?.snapshot(idFor)
    const removed: number[] = []
    // Reuse neighboring block data without holding a second copy of the world.
    for (const [blocks, id] of this.groups) {
      if (this.groups.size <= 64) break
      this.groups.delete(blocks)
      removed.push(id)
    }
    const tiles =
      this.lastAtlas === atlas
        ? undefined
        : atlas && {
            tiles: atlas.tiles,
            transparentTiles: atlas.transparentTiles,
            blendedTiles: atlas.blendedTiles
          }
    this.lastAtlas = atlas
    return {
      chunk: entry,
      added,
      removed,
      skylight: lighting,
      blockLight: localLight,
      atlas: tiles
    }
  }
}
