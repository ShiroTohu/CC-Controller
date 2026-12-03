import { memo, useMemo, useRef, useEffect } from 'react'
import { useFrame } from '@react-three/fiber'
import { Box3, BufferAttribute, BufferGeometry, Color, MeshStandardMaterial, Vector4 } from 'three'
import { BlockData } from './BlockData'
import { meshTerrain, terrainChunks } from '../lib/terrainMeshing'
import type { TerrainChunk } from '../lib/terrainMeshing'
import { useResourcePackAtlas } from '../hooks/useResourcePacks'
import { applyTerrainAtlas, terrainFaceTile, updateFluidFrames } from '../lib/terrainAtlas'
import type { TerrainAtlas } from '../lib/terrainAtlas'
import { filterBlockTypes } from '../lib/blockTypeFilter'

const noBlockTypes: readonly string[] = []

// Generate a consistent color based on a string (name)
// Cache colors to avoid recalculating for same block names
const colorCache = new Map<string, string>()

function stringToColor(str: string): string {
  if (colorCache.has(str)) {
    return colorCache.get(str)!
  }

  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash)
  }

  // Convert hash to HSL color (hue: 0-360, saturation: 70%, lightness: 60%)
  const hue = Math.abs(hash) % 360
  const color = `hsl(${hue}, 70%, 60%)`
  colorCache.set(str, color)
  return color
}

// Single block component with instanced rendering support
const Block = memo(function Block({ name, x, y, z }: BlockData): React.JSX.Element {
  const color = stringToColor(name)

  // Memoize position array to avoid creating new array on every render
  const position = useMemo(() => [x, y, z] as [number, number, number], [x, y, z])

  return (
    <mesh position={position}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={color} />
    </mesh>
  )
})

export const TerrainBlocks = memo(function TerrainBlocks({
  blocks,
  selectedTypes = noBlockTypes,
  fadedCells,
  textured = true,
  animateFluids = true
}: {
  blocks: BlockData[]
  selectedTypes?: readonly string[]
  fadedCells?: ReadonlySet<string>
  textured?: boolean
  animateFluids?: boolean
}) {
  const { solid, faded } = useMemo(
    () => filterBlockTypes(blocks, selectedTypes, fadedCells),
    [blocks, selectedTypes, fadedCells]
  )
  return (
    <>
      <TerrainLayer blocks={solid} textured={textured} animateFluids={animateFluids} />
      {!!faded.length && (
        <TerrainLayer blocks={faded} textured={textured} animateFluids={animateFluids} faded />
      )}
    </>
  )
})

const TerrainLayer = memo(function TerrainLayer({
  blocks,
  faded = false,
  textured = true,
  animateFluids = true
}: {
  blocks: BlockData[]
  faded?: boolean
  textured?: boolean
  animateFluids?: boolean
}) {
  const previous = useRef(new Map<string, TerrainChunk>())
  const activeAtlas = useResourcePackAtlas()
  const atlas = textured ? activeAtlas : null
  const fluidFrames = useMemo(
    () => atlas?.fluidAnimations.map(({ tile }) => new Vector4(tile, tile, tile, 0)) ?? [],
    [atlas]
  )
  useFrame(({ clock }) => {
    if (atlas && fluidFrames.length)
      updateFluidFrames(atlas, fluidFrames, animateFluids ? clock.elapsedTime * 20 : 0)
  })
  const materials = useMemo(() => {
    const solid = new MeshStandardMaterial({
      vertexColors: true,
      transparent: faded,
      opacity: faded ? 0.1 : 1,
      depthWrite: !faded
    })
    if (!atlas) return [solid]
    applyTerrainAtlas(solid, atlas, fluidFrames)
    if (faded || !atlas.blendedTiles.size) return [solid]
    const blended = solid.clone()
    blended.transparent = true
    blended.depthWrite = false
    applyTerrainAtlas(blended, atlas, fluidFrames)
    return [solid, blended]
  }, [atlas, faded, fluidFrames])
  useEffect(() => () => materials.forEach((material) => material.dispose()), [materials])
  const blockGroups = useMemo(() => {
    const groups = terrainChunks(blocks, previous.current)
    previous.current = groups
    return groups
  }, [blocks])

  // Create a component for each group of blocks
  return (
    <>
      {Array.from(blockGroups.entries()).map(([key, chunk]) => (
        <TerrainChunkMesh
          key={key}
          chunk={chunk}
          materials={materials}
          atlas={atlas}
          faded={faded}
        />
      ))}
    </>
  )
})

const TerrainChunkMesh = memo(function TerrainChunkMesh({
  chunk,
  materials,
  atlas,
  faded
}: {
  chunk: TerrainChunk
  materials: MeshStandardMaterial[]
  atlas: TerrainAtlas | null
  faded: boolean
}) {
  const geometry = useMemo(() => {
    const data = meshTerrain(
      chunk,
      atlas
        ? {
            tileForFace: (block, axis, sign) => terrainFaceTile(atlas, block, axis, sign),
            tileForTexture: (name) => atlas.tiles.get(name),
            transparentTiles: atlas.transparentTiles,
            blendedTiles: atlas.blendedTiles
          }
        : undefined
    )
    const result = new BufferGeometry()
    result.setAttribute('position', new BufferAttribute(data.positions, 3))
    result.setAttribute('normal', new BufferAttribute(data.normals, 3))
    result.setIndex(new BufferAttribute(data.indices, 1))
    if (atlas) {
      result.setAttribute('blockUV', new BufferAttribute(data.blockUV, 2))
      result.setAttribute('blockTile', new BufferAttribute(data.blockTile, 1))
      if (data.blendedIndexStart) result.addGroup(0, data.blendedIndexStart, 0)
      if (data.indices.length > data.blendedIndexStart) {
        result.addGroup(data.blendedIndexStart, data.indices.length - data.blendedIndexStart, 1)
      }
    }
    const colors = new Float32Array(data.positions.length)
    const color = new Color()
    data.materials.forEach((name, quad) => {
      color.set(stringToColor(name))
      for (let vertex = 0; vertex < 4; vertex++) color.toArray(colors, (quad * 4 + vertex) * 3)
    })
    result.setAttribute('color', new BufferAttribute(colors, 3))
    result.computeBoundingBox()
    result.computeBoundingSphere()
    return result
  }, [chunk, atlas])
  useEffect(() => () => geometry.dispose(), [geometry])
  const userData = useMemo(() => {
    const cellBounds = new Box3()
    for (const block of chunk.blocks) {
      cellBounds.min.x = Math.min(cellBounds.min.x, block.x - 0.5)
      cellBounds.min.y = Math.min(cellBounds.min.y, block.y - 0.5)
      cellBounds.min.z = Math.min(cellBounds.min.z, block.z - 0.5)
      cellBounds.max.x = Math.max(cellBounds.max.x, block.x + 0.5)
      cellBounds.max.y = Math.max(cellBounds.max.y, block.y + 0.5)
      cellBounds.max.z = Math.max(cellBounds.max.z, block.z + 0.5)
    }
    return {
      viewportKind: 'blocks',
      blockPickable: !faded,
      terrainChunk: true,
      blocks: chunk.blocks,
      cellBounds,
      blockLookup: new Map(chunk.blocks.map((block) => [`${block.x},${block.y},${block.z}`, block]))
    }
  }, [chunk, faded])
  return (
    <mesh
      geometry={geometry}
      material={materials.length > 1 ? materials : materials[0]}
      userData={userData}
      dispose={null}
    />
  )
})

export default Block
