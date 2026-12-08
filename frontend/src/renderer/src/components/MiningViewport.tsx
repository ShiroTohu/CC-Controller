/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useEffect, useMemo } from 'react'
import type { RefObject } from 'react'
import { useThree } from '@react-three/fiber'
import { BoxGeometry, BufferGeometry, EdgesGeometry, Float32BufferAttribute, Vector2 } from 'three'
import type { OrbitControls } from 'three-stdlib'
import type { BlockData } from './BlockData'
import { createBlockPicker } from '../lib/blockPicking'
import { cubeBoundsError, cubeSize, minePointKey } from '../lib/mineSelection'
import type { MineBrush, MineCuboid, MinePoint, MineSelection } from '../lib/mineSelection'
import { TERRAIN_CHUNK_SIZE as CHUNK_SIZE } from '../lib/terrainMeshing'
import { areaVolumeError } from '../lib/miningArea'
import type { MiningAreaVolume } from '../lib/miningArea'
import { chunkKey } from '../lib/chunkSelection'
import { miningOpenEdges } from '../lib/miningGeometry'
import {
  AuthoredOverlay,
  AxisGuide,
  BlocksOverlay,
  DEPOSIT_MARKER_COLOR,
  DepositMarker,
  SelectedFaces
} from './MiningViewportOverlay'
import { useMiningViewportGestures } from './useMiningViewportGestures'
import type { MiningViewportDraft } from './useMiningViewportGestures'

export type {
  MiningTransform,
  MiningViewportDraft,
  MiningViewportEdit,
  MiningViewportShape
} from './useMiningViewportGestures'

const paintColor = '#72e3ff'
const keepColor = '#ff86a7'

export function MiningViewport({
  enabled,
  selection,
  editor,
  brush,
  onPick,
  area,
  anchor,
  draft,
  overlayColor
}: {
  enabled: boolean
  selection: Pick<MineSelection, 'painted' | 'keep'> &
    Partial<Pick<MineSelection, 'cuboids' | 'include_unmapped'>>
  editor?: { cube: MineCuboid; index: number | null }
  brush: MineBrush
  onPick?: (block: BlockData) => void
  area?: MiningAreaVolume
  anchor: RefObject<(() => MinePoint) | null>
  draft?: MiningViewportDraft
  overlayColor?: string
}): React.JSX.Element | null {
  const get = useThree((state) => state.get)
  const canvas = useThree((state) => state.gl.domElement)
  const pick = useMemo(() => createBlockPicker(), [])
  const picking =
    !!onPick &&
    enabled &&
    !area &&
    (!draft ||
      (draft.mode === 'mining' && !!draft.draftId && draft.brushActive && !draft.loopCutActive))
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
    if (!picking) return
    let stroke: { pointer: number; visited: Set<string> } | null = null
    const pointer = new Vector2()
    const finish = (): void => {
      stroke = null
    }
    const sample = (event: PointerEvent): boolean => {
      if (!stroke || document.elementFromPoint(event.clientX, event.clientY) !== canvas)
        return false
      const bounds = canvas.getBoundingClientRect()
      const x = event.clientX - bounds.left
      const y = event.clientY - bounds.top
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
      stroke = { pointer: event.pointerId, visited: new Set() }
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
    // Track the gesture through release outside the viewport. Sampling still
    // requires the actual canvas so a stroke never paints through a menu.
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', finish, true)
    window.addEventListener('blur', finish)
    return () => {
      canvas.removeEventListener('pointerdown', start, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', finish, true)
      window.removeEventListener('blur', finish)
      finish()
    }
  }, [brush, canvas, get, onPick, pick, picking])

  const painted = useMemo(() => {
    const kept = new Set(selection.keep.map(minePointKey))
    return selection.painted.filter((block) => !kept.has(minePointKey(block)))
  }, [selection.keep, selection.painted])
  if (!enabled) return null
  if (area) {
    if (areaVolumeError(area)) return null
    return (
      <group name="Mining chunk footprint preview">
        {area.chunks.map((chunk) => (
          <CubeOutline
            key={chunkKey(chunk)}
            color="#ffd981"
            preview
            cube={{
              lower: { x: chunk.x * CHUNK_SIZE, y: area.min_y, z: chunk.z * CHUNK_SIZE },
              upper: {
                x: (chunk.x + 1) * CHUNK_SIZE - 1,
                y: area.max_y,
                z: (chunk.z + 1) * CHUNK_SIZE - 1
              },
              block_types: null
            }}
          />
        ))}
      </group>
    )
  }
  return (
    <group aria-label="Mining preview">
      {draft ? (
        <DraftViewport draft={draft} canvas={canvas} getScene={get} pickBlock={pick} color={overlayColor} />
      ) : (
        <>
          {selection.cuboids?.map((cube, index) =>
            index === editor?.index ? null : (
              <CubeOutline key={index} cube={cube} color={paintColor} />
            )
          )}
          {editor && !cubeBoundsError(editor.cube) && (
            <CubeOutline cube={editor.cube} color="#ffd981" preview />
          )}
        </>
      )}
      <CellOutlines cells={painted} color={paintColor} />
      <CellOutlines cells={selection.keep} color={keepColor} />
    </group>
  )
}

function DraftViewport({
  draft,
  canvas,
  getScene,
  pickBlock,
  color
}: {
  draft: MiningViewportDraft
  canvas: HTMLCanvasElement
  getScene: Parameters<typeof useMiningViewportGestures>[1]
  pickBlock: ReturnType<typeof createBlockPicker>
  color?: string
}): React.JSX.Element {
  const activeShape = draft.shapes.find(
    ({ id, draftId }) => id === draft.activeShapeId && draftId === draft.draftId
  )
  const { preview, hover, axisGuide, depositPreview, depositHovered } = useMiningViewportGestures(
    canvas,
    getScene,
    draft,
    activeShape,
    pickBlock
  )
  const edit = draft.mode === 'mining'
  const depositPoint = depositPreview ?? draft.depositMarker?.point
  const depositSelected = !!draft.depositMarker?.selected
  const replacedShapeId = draft.boxPreview?.replacesShapeId ?? preview?.replacesShapeId
  const selectedCube =
    activeShape && replacedShapeId === activeShape.id
      ? (draft.boxPreview?.surface ?? preview)
      : activeShape?.surface
  const smoothFrom = preview?.smooth ? activeShape?.surface : undefined
  const blockRuns =
    edit && draft.display === 'blocks' && !draft.showOpenBoundaries && !replacedShapeId
      ? draft.runs
      : undefined
  return (
    <>
      {blockRuns && <BlocksOverlay runs={blockRuns} color={color} />}
      {draft.shapes.map((shape) => {
        const inActiveDraft = shape.draftId === draft.draftId
        if (inActiveDraft && (blockRuns || shape.id === replacedShapeId)) return null
        return (
          <AuthoredOverlay
            key={`${shape.draftId}:${shape.id}`}
            surface={shape.surface}
            color={color}
            active={!depositSelected && shape === activeShape}
            hovered={
              edit
                ? draft.elementMode === 'cube' && shape === hover?.shape
                : shape.draftId === hover?.shape.draftId
            }
          />
        )
      })}
      {edit &&
        draft.showOpenBoundaries &&
        draft.shapes.map(({ id, draftId, surface }) => {
          if (draftId !== draft.draftId) return null
          const { mesh } = id === replacedShapeId && selectedCube ? selectedCube : surface
          return (
            <AuthoredOverlay
              key={`boundary:${id}`}
              surface={{ mesh, edges: miningOpenEdges(mesh) }}
              color={color}
              from={id === replacedShapeId ? smoothFrom : undefined}
              boundary
            />
          )
        })}
      {edit && draft.boxPreview && (
        <AuthoredOverlay surface={draft.boxPreview.surface} color={color} preview />
      )}
      {preview && <AuthoredOverlay surface={preview} color={color} from={smoothFrom} preview />}
      {axisGuide && (
        <AxisGuide guide={axisGuide} color={depositSelected ? DEPOSIT_MARKER_COLOR : color} />
      )}
      {depositPoint && (
        <DepositMarker point={depositPoint} selected={depositSelected} hovered={depositHovered} />
      )}
      {!depositSelected &&
      (!edit || draft.elementMode === 'cube') &&
      selectedCube?.faces?.length ? (
        <SelectedFaces
          key={smoothFrom ? 'transform' : 'selected'}
          surface={selectedCube}
          color={color}
          from={smoothFrom}
          selected
        />
      ) : null}
      {edit &&
        !depositSelected &&
        selectedCube &&
        draft.selectedFace !== undefined &&
        draft.elementMode === 'face' &&
        (!preview || smoothFrom) && (
          <SelectedFaces
            key={smoothFrom ? 'face-transform' : 'selected-face'}
            surface={selectedCube}
            color={color}
            from={smoothFrom}
            index={draft.selectedFace}
            selected
          />
        )}
      {edit &&
        hover &&
        draft.elementMode === 'face' &&
        (hover.shape !== activeShape || hover.face !== draft.selectedFace) && (
          <SelectedFaces surface={hover.shape.surface} color={color} index={hover.face} />
        )}
    </>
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
  const groups = useMemo(() => {
    const result = new Map<string, { origin: MinePoint; cells: MinePoint[] }>()
    for (const cell of cells) {
      const origin = {
        x: Math.floor(cell.x / CHUNK_SIZE) * CHUNK_SIZE,
        y: Math.floor(cell.y / CHUNK_SIZE) * CHUNK_SIZE,
        z: Math.floor(cell.z / CHUNK_SIZE) * CHUNK_SIZE
      }
      const key = minePointKey(origin)
      const group = result.get(key)
      if (group) group.cells.push(cell)
      else result.set(key, { origin, cells: [cell] })
    }
    return result
  }, [cells])
  return (
    <>
      {[...groups].map(([key, group]) => (
        <LocalCellOutlines key={key} {...group} color={color} />
      ))}
    </>
  )
}

function LocalCellOutlines({
  cells,
  color,
  origin
}: {
  cells: MinePoint[]
  color: string
  origin: MinePoint
}): React.JSX.Element {
  const geometry = useMemo(() => {
    const box = new BoxGeometry(1.016, 1.016, 1.016)
    const edges = new EdgesGeometry(box)
    const local = edges.getAttribute('position')
    const positions = new Float32Array(cells.length * local.count * 3)
    let i = 0
    for (const cell of cells) {
      for (let j = 0; j < local.count; j++) {
        positions[i++] = cell.x - origin.x + local.getX(j)
        positions[i++] = cell.y - origin.y + local.getY(j)
        positions[i++] = cell.z - origin.z + local.getZ(j)
      }
    }
    const merged = new BufferGeometry()
    merged.setAttribute('position', new Float32BufferAttribute(positions, 3))
    edges.dispose()
    box.dispose()
    return merged
  }, [cells, origin])
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <lineSegments
      position={[origin.x, origin.y, origin.z]}
      geometry={geometry}
      renderOrder={14}
      raycast={() => null}
    >
      <lineBasicMaterial
        transparent
        color={color}
        depthTest={false}
        depthWrite={false}
        toneMapped={false}
      />
    </lineSegments>
  )
}
