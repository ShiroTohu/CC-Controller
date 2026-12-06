import type { BlockData } from '../components/BlockData'
import TerrainWorker from './terrainMesh.worker?worker'
import { buildTerrainMesh } from './terrainMeshData'
import type { MeshInput, MeshRequest, PackedBlocks, TerrainMeshData } from './terrainMeshData'
import { effectiveBlockState } from './blockState'

interface Job {
  owner: object
  input: MeshInput
  origin: number[]
  deliver: (data: TerrainMeshData) => void
  cancelled: boolean
}

/** One outstanding build, with at most one finished mesh published per animation frame. */
export class TerrainMesher {
  private readonly focus: () => { x: number; y: number; z: number }
  private readonly pending = new Map<object, Job>()
  private readonly groups = new Map<BlockData[], number>()
  private lastAtlas?: MeshInput['atlas']
  private nextGroup = 0
  private nearbyBuilds = 0
  private frame?: number
  private worker?: Worker | null
  private building?: Job
  private finished?: { job: Job; data: TerrainMeshData }

  constructor(focus: () => { x: number; y: number; z: number }) {
    this.focus = focus
  }

  request(owner: object, input: MeshInput, deliver: Job['deliver']): void {
    const origin = input.chunk.key.split(',').map((coordinate) => Number(coordinate) * 16 + 7.5)
    // Replace queued work for this section without losing its place in line.
    // An in-flight build can still be displayed while the latest one waits.
    this.pending.set(owner, { owner, input, origin, deliver, cancelled: false })
    this.schedule()
  }

  cancel(owner: object): void {
    this.pending.delete(owner)
    if (this.building?.owner === owner) this.building.cancelled = true
    if (this.finished?.job.owner === owner) this.finished.job.cancelled = true
  }

  dispose(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame)
    this.frame = undefined
    this.worker?.terminate()
    this.worker = undefined
    this.pending.clear()
    this.groups.clear()
    this.lastAtlas = undefined
    this.nearbyBuilds = 0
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

    const job = this.nextJob()
    if (!job) return
    this.pending.delete(job.owner)
    const worker = this.getWorker()
    if (!worker) {
      job.deliver(buildTerrainMesh(job.input))
      this.schedule()
      return
    }
    this.building = job
    try {
      const request = this.pack(job.input)
      const transfer = request.added.map(([, data]) => data.buffer)
      worker.postMessage(request, transfer)
    } catch {
      this.fallback()
    }
  }

  private nextJob(): Job | undefined {
    const oldest = this.pending.values().next().value
    if (!oldest) return undefined
    // Keep nearby sections responsive without holding up older distant work
    // indefinitely when new terrain keeps arriving around the camera.
    this.nearbyBuilds++
    if (this.nearbyBuilds === 4) {
      this.nearbyBuilds = 0
      return oldest
    }
    const focus = this.focus()
    let closest = oldest
    let distance = Infinity
    for (const job of this.pending.values()) {
      const [x, y, z] = job.origin
      const squared = (x - focus.x) ** 2 + (y - focus.y) ** 2 + (z - focus.z) ** 2
      if (squared < distance) {
        closest = job
        distance = squared
      }
    }
    return closest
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
    const job = this.building
    if (job && !job.cancelled && !this.pending.has(job.owner)) this.pending.set(job.owner, job)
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
