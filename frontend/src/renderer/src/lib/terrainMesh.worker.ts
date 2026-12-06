import type { BlockData } from '../components/BlockData'
import { buildTerrainMesh } from './terrainMeshData'
import type { MeshAtlas, MeshRequest } from './terrainMeshData'
import { unpackBlocks } from './terrainWorkerBlocks'
import { SkylightRegion } from './terrainSkylight'
import { BlockLightRegion } from './terrainBlockLight'

const groups = new Map<number, BlockData[]>()
let atlas: MeshAtlas | null = null
const blocksFor = (id: number): BlockData[] => {
  const blocks = groups.get(id)
  if (!blocks) throw new Error('Terrain worker received a missing block group.')
  return blocks
}

self.addEventListener('message', ({ data }: MessageEvent<MeshRequest>) => {
  for (const id of data.removed) groups.delete(id)
  for (const [id, origin, blocks, styles] of data.added) {
    groups.set(id, unpackBlocks(origin, blocks, styles))
  }
  if (data.atlas !== undefined) atlas = data.atlas
  const { key, blocks, neighbors, air } = data.chunk
  const result = buildTerrainMesh({
    chunk: { key, blocks: blocksFor(blocks), neighbors: neighbors.map(blocksFor), air },
    atlas,
    skylight: data.skylight && SkylightRegion.fromSnapshot(data.skylight, blocksFor),
    blockLight: data.blockLight && BlockLightRegion.fromSnapshot(data.blockLight, blocksFor)
  })
  const transfer: ArrayBuffer[] = []
  for (const value of Object.values(result)) {
    if (ArrayBuffer.isView(value) && value.buffer instanceof ArrayBuffer)
      transfer.push(value.buffer)
  }
  self.postMessage(result, { transfer })
})
