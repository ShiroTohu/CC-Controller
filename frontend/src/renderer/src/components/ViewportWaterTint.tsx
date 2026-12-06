import { useLayoutEffect, useMemo } from 'react'
import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import { Vector3 } from 'three'
import { blockIndex, indexedBlock } from '../lib/blockStore'
import { terrainMaterialName } from '../lib/terrainMeshing'
import type { BlockSource } from '../lib/blockStore'

export function ViewportWaterTint({
  blocks,
  viewport
}: {
  blocks: BlockSource
  viewport: RefObject<HTMLDivElement | null>
}): null {
  const index = useMemo(() => blockIndex(blocks), [blocks])
  const position = useMemo(() => new Vector3(), [])

  useLayoutEffect(() => {
    const element = viewport.current
    return () => element?.removeAttribute('data-underwater')
  }, [viewport])
  useFrame(({ camera }) => {
    const { x, y, z } = camera.getWorldPosition(position)
    // Rendered blocks are centered at integer coordinates.
    const block = indexedBlock(index, {
      x: Math.floor(x + 0.5),
      y: Math.floor(y + 0.5),
      z: Math.floor(z + 0.5)
    })
    const material = block && terrainMaterialName(block.name)
    viewport.current?.toggleAttribute(
      'data-underwater',
      material === 'minecraft:water' || material === 'water'
    )
  })
  return null
}
