import { memo, useMemo, useRef, useLayoutEffect } from 'react'
import { InstancedMesh, Object3D } from 'three'
import { BlockData } from './BlockData'
import { groupBlockChunks, instanceCapacity } from '../lib/blockChunks'
import type { BlockChunks } from '../lib/blockChunks'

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

// Instanced blocks component for better performance with many blocks
export const InstancedBlocks = memo(function InstancedBlocks({ blocks }: { blocks: BlockData[] }) {
  const previous = useRef<BlockChunks>(new Map())
  // Spatial groups bound raycast/bounds work and isolate updates to changed chunks.
  const blockGroups = useMemo(() => {
    const groups = groupBlockChunks(blocks, previous.current)
    previous.current = groups
    return groups
  }, [blocks])

  // Create a component for each group of blocks
  return (
    <>
      {Array.from(blockGroups.entries()).map(([key, groupBlocks]) => (
        <InstancedBlockGroup key={key} name={groupBlocks[0].name} blocks={groupBlocks} />
      ))}
    </>
  )
})

// Component for a single group of blocks with the same name
const InstancedBlockGroup = memo(function InstancedBlockGroup({
  name,
  blocks
}: {
  name: string
  blocks: BlockData[]
}) {
  const meshRef = useRef<InstancedMesh>(null)
  const color = stringToColor(name)

  useLayoutEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return

    const tempObject = new Object3D()

    blocks.forEach((block, i) => {
      tempObject.position.set(block.x, block.y, block.z)
      tempObject.updateMatrix()
      mesh.setMatrixAt(i, tempObject.matrix)
    })

    mesh.instanceMatrix.needsUpdate = true
    // Live updates can move instances outside the previous cached bounds.
    mesh.computeBoundingSphere()
    mesh.computeBoundingBox()
  }, [blocks])

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, instanceCapacity(blocks.length)]}
      count={blocks.length}
      userData={{ viewportKind: 'blocks', blocks }}
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={color} />
    </instancedMesh>
  )
})

export default Block
