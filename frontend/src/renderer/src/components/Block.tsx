/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { memo, useMemo, useRef, useEffect, useLayoutEffect, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  MeshDepthMaterial,
  MeshStandardMaterial,
  RGBADepthPacking,
  Sphere,
  Vector2,
  Vector3,
  Vector4
} from 'three'
import type { OrbitControls } from 'three-stdlib'
import type { MeshStandardNodeMaterial } from 'three/webgpu'
import { BlockData } from './BlockData'
import { terrainChunks } from '../lib/terrainMeshing'
import type { TerrainChunk } from '../lib/terrainMeshing'
import { useResourcePackAtlas } from '../hooks/useResourcePacks'
import { configureTerrainMaterial, updateFluidFrames } from '../lib/terrainAtlas'
import type { TerrainAtlas } from '../lib/terrainAtlas'
import { terrainTypeFilter } from '../lib/blockTypeFilter'
import type { BlockGroup, BlockSource } from '../lib/blockStore'
import { localCell, PackedSection } from '../lib/packedTerrain'
import { TerrainSkylight } from '../lib/terrainSkylight'
import type { SkylightRegion } from '../lib/terrainSkylight'
import { TerrainBlockLight } from '../lib/terrainBlockLight'
import type { BlockLightRegion } from '../lib/terrainBlockLight'
import { TerrainMesher } from '../lib/terrainMesher'
import { blockColor } from '../lib/terrainMeshData'
import type { TerrainMeshData } from '../lib/terrainMeshData'
import { selectWebGPUMaterials } from '../lib/viewportRenderer'

const ALL_BLOCK_TYPES: readonly string[] = []

// Single block component with instanced rendering support
const Block = memo(function Block({ name, x, y, z }: BlockData): React.JSX.Element {
  const color = useMemo(() => blockColor(name, new Color()), [name])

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
  selectedTypes = ALL_BLOCK_TYPES,
  fadedCells,
  textured = true,
  animateFluids = true,
  animateLeaves = false,
  caveShading = false,
  blockLighting = false,
  shadows = false,
  onShadowChange
}: {
  blocks: BlockSource
  selectedTypes?: readonly string[]
  fadedCells?: ReadonlySet<string>
  textured?: boolean
  animateFluids?: boolean
  animateLeaves?: boolean
  caveShading?: boolean
  blockLighting?: boolean
  shadows?: boolean
  onShadowChange?: () => void
}) {
  const get = useThree((state) => state.get)
  const mesher = useMemo(
    () =>
      new TerrainMesher(() => {
        const { controls, camera } = get()
        return (controls as OrbitControls | null)?.target ?? camera.position
      }),
    [get]
  )
  useLayoutEffect(() => () => mesher.dispose(), [mesher])
  const partition = useMemo(() => terrainTypeFilter(selectedTypes), [selectedTypes])
  const { solid, faded } = useMemo(
    () => partition(blocks, fadedCells),
    [blocks, fadedCells, partition]
  )
  const previousSkylight = useRef<TerrainSkylight>(null)
  const skylight = useMemo(() => {
    const next = caveShading
      ? new TerrainSkylight(blocks, previousSkylight.current ?? undefined)
      : null
    previousSkylight.current = next
    return next
  }, [blocks, caveShading])
  const previousBlockLight = useRef<TerrainBlockLight>(null)
  const blockLight = useMemo(() => {
    const next = blockLighting
      ? new TerrainBlockLight(blocks, previousBlockLight.current ?? undefined)
      : null
    previousBlockLight.current = next
    return next
  }, [blocks, blockLighting])
  return (
    <>
      <TerrainLayer
        mesher={mesher}
        blocks={solid}
        faded={false}
        textured={textured}
        animateFluids={animateFluids}
        animateLeaves={animateLeaves}
        skylight={skylight}
        blockLight={blockLight}
        shadows={shadows}
        onShadowChange={onShadowChange}
      />
      {!!(Array.isArray(faded) ? faded.length : faded.size) && (
        <TerrainLayer
          mesher={mesher}
          blocks={faded}
          faded
          textured={textured}
          animateFluids={animateFluids}
          animateLeaves={animateLeaves}
          skylight={skylight}
          blockLight={blockLight}
          shadows={false}
        />
      )}
    </>
  )
})

const TerrainLayer = memo(function TerrainLayer({
  mesher,
  blocks,
  faded,
  textured,
  animateFluids,
  animateLeaves,
  skylight,
  blockLight,
  shadows,
  onShadowChange
}: {
  mesher: TerrainMesher
  blocks: BlockSource
  faded: boolean
  textured: boolean
  animateFluids: boolean
  animateLeaves: boolean
  skylight: TerrainSkylight | null
  blockLight: TerrainBlockLight | null
  shadows: boolean
  onShadowChange?: () => void
}) {
  const previous = useRef(new Map<string, TerrainChunk>())
  const activeAtlas = useResourcePackAtlas()
  const atlas = textured ? activeAtlas : null
  const caveShading = Boolean(skylight)
  const blockLighting = Boolean(blockLight)
  const webGPU = useThree(selectWebGPUMaterials)
  const fluidFrames = useMemo(
    () => atlas?.fluidAnimations.map(({ tile }) => new Vector4(tile, tile, tile, 0)) ?? [],
    [atlas]
  )
  const leafWind = useMemo(() => (animateLeaves ? new Vector2(0, 0.045) : undefined), [animateLeaves])
  useFrame(({ clock }) => {
    if (atlas && fluidFrames.length)
      updateFluidFrames(atlas, fluidFrames, animateFluids ? clock.elapsedTime * 20 : 0)
    if (leafWind) leafWind.x = clock.elapsedTime
  })
  const materials = useMemo(() => {
    if (webGPU) {
      const options = { atlas, fluidFrames, leafWind, faded, caveShading, blockLighting, shadows }
      const solid = webGPU.terrainMaterial({ ...options, blended: false })
      return faded ? [solid] : [solid, webGPU.terrainMaterial({ ...options, blended: true })]
    }
    const solid = new MeshStandardMaterial({
      vertexColors: true,
      transparent: faded,
      opacity: faded ? 0.1 : 1,
      depthWrite: !faded
    })
    if (atlas || caveShading || blockLighting || leafWind)
      configureTerrainMaterial(solid, atlas, fluidFrames, caveShading, blockLighting, leafWind)
    if (faded) return [solid]
    const blended = solid.clone()
    blended.transparent = true
    blended.depthWrite = false
    if (atlas || caveShading || blockLighting || leafWind)
      configureTerrainMaterial(blended, atlas, fluidFrames, caveShading, blockLighting, leafWind)
    return [solid, blended]
  }, [webGPU, atlas, caveShading, blockLighting, faded, fluidFrames, leafWind, shadows])
  useEffect(() => () => materials.forEach((material) => material.dispose()), [materials])
  const shadowMaterial = useMemo(() => {
    if (!shadows || webGPU) return undefined
    const material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking })
    configureTerrainMaterial(material, atlas, [])
    return material
  }, [atlas, shadows, webGPU])
  useEffect(() => () => shadowMaterial?.dispose(), [shadowMaterial])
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
          mesher={mesher}
          chunk={chunk}
          materials={materials}
          atlas={atlas}
          faded={faded}
          skylight={skylight?.forChunk(key)}
          blockLight={blockLight?.forChunk(key)}
          blockLighting={blockLighting}
          webGPU={Boolean(webGPU)}
          shadows={shadows}
          shadowMaterial={shadowMaterial}
          onShadowChange={onShadowChange}
        />
      ))}
    </>
  )
})

const TerrainChunkMesh = memo(function TerrainChunkMesh({
  mesher,
  chunk,
  materials,
  atlas,
  faded,
  skylight,
  blockLight,
  blockLighting,
  webGPU,
  shadows,
  shadowMaterial,
  onShadowChange
}: {
  mesher: TerrainMesher
  chunk: TerrainChunk
  materials: (MeshStandardMaterial | MeshStandardNodeMaterial)[]
  atlas: TerrainAtlas | null
  faded: boolean
  skylight?: SkylightRegion
  blockLight?: BlockLightRegion
  blockLighting: boolean
  webGPU: boolean
  shadows: boolean
  shadowMaterial?: MeshDepthMaterial
  onShadowChange?: () => void
}) {
  const shaded = Boolean(skylight)
  const hasBlockLight = Boolean(blockLight)
  const meshOwner = useRef({}).current
  const [finished, setFinished] = useState<{
    blocks: BlockGroup
    atlas: TerrainAtlas | null
    shaded: boolean
    data: TerrainMeshData
  }>()
  useLayoutEffect(() => () => mesher.cancel(meshOwner), [mesher, meshOwner])
  useLayoutEffect(() => {
    mesher.request(meshOwner, { chunk, atlas, skylight, blockLight }, (data) => {
      setFinished({ blocks: chunk.blocks, atlas, shaded, data })
    })
  }, [mesher, meshOwner, chunk, atlas, skylight, blockLight, shaded])
  const displayed = finished?.atlas === atlas && finished.shaded === shaded ? finished : undefined
  const mesh = displayed?.data

  const geometry = useMemo(() => {
    if (!mesh) return undefined
    const result = new BufferGeometry()
    result.setAttribute('position', new BufferAttribute(mesh.positions, 3))
    result.setAttribute('normal', new BufferAttribute(mesh.normals, 3))
    result.setIndex(new BufferAttribute(mesh.indices, 1))
    if (atlas) {
      result.setAttribute('blockUV', new BufferAttribute(mesh.blockUV, 2))
      result.setAttribute('blockTile', new BufferAttribute(mesh.blockTile, 1))
    }
    if (mesh.blendedIndexStart) result.addGroup(0, mesh.blendedIndexStart, 0)
    if (mesh.indices.length > mesh.blendedIndexStart) {
      result.addGroup(mesh.blendedIndexStart, mesh.indices.length - mesh.blendedIndexStart, 1)
    }
    result.setAttribute('color', new BufferAttribute(mesh.colors, 4))
    const lightAttribute = (light: Uint8Array): BufferAttribute =>
      webGPU
        ? new BufferAttribute(
            Float32Array.from(light, (value) => value / 255),
            1
          )
        : new BufferAttribute(light, 1, true)
    // Three r181's WebGPU backend does not support normalized scalar byte attributes.
    result.setAttribute(
      'terrainFlags',
      new BufferAttribute(webGPU ? Float32Array.from(mesh.terrainFlags) : mesh.terrainFlags, 1)
    )
    if (mesh.light) result.setAttribute('skylight', lightAttribute(mesh.light))
    if (blockLighting) {
      result.setAttribute(
        'blockLight',
        lightAttribute(
          (hasBlockLight ? mesh.blockLight : undefined) ?? new Uint8Array(mesh.positions.length / 3)
        )
      )
    }
    result.boundingBox = new Box3(new Vector3(...mesh.min), new Vector3(...mesh.max))
    result.boundingSphere = new Sphere(new Vector3(...mesh.center), mesh.radius)
    if (mesh.terrainFlags.some((flag) => flag >= 2)) result.boundingSphere.radius += 0.06
    return result
  }, [mesh, atlas, hasBlockLight, blockLighting, webGPU])
  useEffect(() => () => geometry?.dispose(), [geometry])
  useLayoutEffect(() => {
    if (!geometry || !shadows) return
    onShadowChange?.()
    return onShadowChange
  }, [geometry, materials, onShadowChange, shadowMaterial, shadows])
  const blocks = displayed?.blocks
  const userData = useMemo(() => {
    if (!blocks) return undefined
    const cellBounds = new Box3()
    const positions = blocks instanceof PackedSection ? blocks.positions() : blocks
    for (const block of positions) {
      cellBounds.min.x = Math.min(cellBounds.min.x, block.x - 0.5)
      cellBounds.min.y = Math.min(cellBounds.min.y, block.y - 0.5)
      cellBounds.min.z = Math.min(cellBounds.min.z, block.z - 0.5)
      cellBounds.max.x = Math.max(cellBounds.max.x, block.x + 0.5)
      cellBounds.max.y = Math.max(cellBounds.max.y, block.y + 0.5)
      cellBounds.max.z = Math.max(cellBounds.max.z, block.z + 0.5)
    }
    const blockLookup = blocks instanceof PackedSection ? {
      size: blocks.size,
      get(key: string) {
        const [x, y, z] = key.split(',').map(Number)
        const [ox, oy, oz] = blocks.origin
        if (x >= ox && x < ox + 16 && y >= oy && y < oy + 16 && z >= oz && z < oz + 16)
          return blocks.get(localCell({ x, y, z }))
        return undefined
      }
    } : new Map(blocks.map((block) => [`${block.x},${block.y},${block.z}`, block]))
    return {
      viewportKind: 'blocks',
      terrainChunk: true,
      blockPickable: !faded,
      blocks,
      cellBounds,
      blockLookup
    }
  }, [blocks, faded])
  if (!geometry) return null
  return (
    <mesh
      geometry={geometry}
      material={materials.length > 1 ? materials : materials[0]}
      customDepthMaterial={shadowMaterial}
      castShadow={shadows}
      receiveShadow={shadows}
      userData={userData}
      dispose={null}
    />
  )
})

export default Block
