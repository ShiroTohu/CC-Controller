/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useEffect, useMemo } from 'react'
import type { RefObject } from 'react'
import { useThree } from '@react-three/fiber'
import { BoxGeometry, BufferGeometry, EdgesGeometry, Float32BufferAttribute, Vector2 } from 'three'
import type { OrbitControls } from 'three-stdlib'
import type { BlockData } from './BlockData'
import { VIEW_DISTANCE } from './WorldGrid'
import { createBlockPicker } from '../lib/blockPicking'
import { cubeBoundsError, cubeSize, minePointKey } from '../lib/mineSelection'
import type { MineBrush, MineCuboid, MinePoint, MineSelection } from '../lib/mineSelection'

const paintColor = '#72e3ff'
const keepColor = '#ff86a7'

export function MiningViewport({
  enabled,
  selection,
  editor,
  brush,
  onPick,
  anchor
}: {
  enabled: boolean
  selection: MineSelection
  editor?: { cube: MineCuboid; index: number | null }
  brush: MineBrush
  onPick: (block: BlockData) => void
  anchor: RefObject<(() => MinePoint) | null>
}): React.JSX.Element | null {
  const get = useThree((state) => state.get)
  const canvas = useThree((state) => state.gl.domElement)
  const pick = useMemo(() => createBlockPicker(VIEW_DISTANCE), [])
  useEffect(() => {
    anchor.current = () => {
      const { controls, camera } = get()
      const { x, y, z } = (controls as OrbitControls | null)?.target ?? camera.position
      return { x, y, z }
    }
    return () => {
      anchor.current = null
    }
  }, [anchor, get])
  useEffect(() => {
    if (!enabled) return
    let stroke: { pointer: number; visited: Set<string> } | null = null
    const pointer = new Vector2()
    const finish = (): void => {
      const id = stroke?.pointer
      stroke = null
      if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    }
    const sample = (event: PointerEvent): boolean => {
      const bounds = canvas.getBoundingClientRect()
      const x = event.clientX - bounds.left
      const y = event.clientY - bounds.top
      if (!stroke || x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return false
      pointer.set((x / bounds.width) * 2 - 1, 1 - (y / bounds.height) * 2)
      const { scene, camera } = get()
      const block = pick(scene, camera, pointer)
      if (!block) return false
      const key = minePointKey(block)
      if (stroke.visited.has(key)) return false
      stroke.visited.add(key)
      onPick(block)
      return true
    }
    const start = (event: PointerEvent): void => {
      if (event.button !== 0 || event.buttons & 4 || !event.isPrimary) return
      event.preventDefault()
      event.stopImmediatePropagation()
      finish()
      stroke = { pointer: event.pointerId, visited: new Set() }
      canvas.setPointerCapture(event.pointerId)
      if (sample(event) && brush === 'eyedropper') finish()
    }
    const move = (event: PointerEvent): void => {
      if (stroke?.pointer !== event.pointerId) return
      if (!(event.buttons & 1) || event.buttons & 4) {
        finish()
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      if (sample(event) && brush === 'eyedropper') finish()
    }
    const up = (event: PointerEvent): void => {
      if (stroke?.pointer !== event.pointerId || event.button !== 0) return
      sample(event)
      finish()
    }
    canvas.addEventListener('pointerdown', start, true)
    canvas.addEventListener('pointermove', move, true)
    canvas.addEventListener('pointerup', up, true)
    canvas.addEventListener('pointercancel', finish)
    canvas.addEventListener('lostpointercapture', finish)
    window.addEventListener('blur', finish)
    return () => {
      canvas.removeEventListener('pointerdown', start, true)
      canvas.removeEventListener('pointermove', move, true)
      canvas.removeEventListener('pointerup', up, true)
      canvas.removeEventListener('pointercancel', finish)
      canvas.removeEventListener('lostpointercapture', finish)
      window.removeEventListener('blur', finish)
      finish()
    }
  }, [brush, canvas, enabled, get, onPick, pick])

  const painted = useMemo(() => {
    const kept = new Set(selection.keep.map(minePointKey))
    return selection.painted.filter((block) => !kept.has(minePointKey(block)))
  }, [selection.keep, selection.painted])
  if (!enabled) return null
  return (
    <group aria-label="Mining preview">
      {selection.cuboids.map((cube, index) =>
        index === editor?.index ? null : <CubeOutline key={index} cube={cube} color={paintColor} />
      )}
      {editor && !cubeBoundsError(editor.cube) && (
        <CubeOutline cube={editor.cube} color="#ffd981" preview />
      )}
      <CellOutlines cells={painted} color={paintColor} />
      <CellOutlines cells={selection.keep} color={keepColor} />
    </group>
  )
}

function CubeOutline({
  cube,
  color,
  preview = false
}: {
  cube: MineCuboid
  color: string
  preview?: boolean
}): React.JSX.Element {
  const x = cubeSize(cube, 'x')
  const y = cubeSize(cube, 'y')
  const z = cubeSize(cube, 'z')
  const edges = useMemo(() => {
    const box = new BoxGeometry(x + 0.01, y + 0.01, z + 0.01)
    const geometry = new EdgesGeometry(box)
    box.dispose()
    return geometry
  }, [x, y, z])
  useEffect(() => () => edges.dispose(), [edges])
  return (
    <lineSegments
      position={[
        cube.lower.x + (x - 1) / 2,
        cube.lower.y + (y - 1) / 2,
        cube.lower.z + (z - 1) / 2
      ]}
      geometry={edges}
      renderOrder={preview ? 13 : 12}
      raycast={() => null}
    >
      <lineBasicMaterial color={color} depthTest={false} depthWrite={false} toneMapped={false} />
    </lineSegments>
  )
}

function CellOutlines({ cells, color }: { cells: MinePoint[]; color: string }): React.JSX.Element {
  const geometry = useMemo(() => {
    const box = new BoxGeometry(1.016, 1.016, 1.016)
    const edges = new EdgesGeometry(box)
    const local = edges.getAttribute('position')
    const positions = new Float32Array(cells.length * local.count * 3)
    let i = 0
    for (const cell of cells) {
      for (let j = 0; j < local.count; j++) {
        positions[i++] = cell.x + local.getX(j)
        positions[i++] = cell.y + local.getY(j)
        positions[i++] = cell.z + local.getZ(j)
      }
    }
    const merged = new BufferGeometry()
    merged.setAttribute('position', new Float32BufferAttribute(positions, 3))
    edges.dispose()
    box.dispose()
    return merged
  }, [cells])
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <lineSegments geometry={geometry} renderOrder={14} raycast={() => null}>
      <lineBasicMaterial color={color} depthTest={false} depthWrite={false} toneMapped={false} />
    </lineSegments>
  )
}
