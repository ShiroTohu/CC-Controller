/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { Matrix3, Raycaster, Vector2, Vector3 } from 'three'
import type { Intersection, Mesh, Object3D } from 'three'
import { buildJobName } from '../hooks/useBuildWorkflow'
import type { BuildDraft, BuildJob } from '../hooks/useBuildWorkflow'
import { api } from '../lib/api'
import { createBlockPicker } from '../lib/blockPicking'
import { setCameraRay } from '../lib/cameraRay'
import { buildAdjacent, buildKey } from '../lib/buildPlan'
import type { BuildBlock } from '../lib/buildPlan'
import type { MinePoint } from '../lib/mineSelection'
import { BUILD_COLOR } from '../lib/viewportMode'

/** Holograms have their own picking metadata and never enter the terrain store. */
export function BuildViewport({
  enabled, drafts, selectedId, selectedBlock, material, erase, onEdit, onSelect
}: {
  enabled: boolean
  drafts: readonly BuildDraft[]
  selectedId: string | null
  selectedBlock?: BuildBlock
  material: string
  erase: boolean
  onEdit: (point: MinePoint, type?: string) => void
  onSelect?: (id: string, block: BuildBlock) => void
}): React.JSX.Element {
  const get = useThree((state) => state.get)
  const canvas = useThree((state) => state.gl.domElement)
  const pick = useMemo(() => createBlockPicker(), [])
  const handlers = useRef({ selectedId, material, erase, onEdit, onSelect })
  handlers.current = { selectedId, material, erase, onEdit, onSelect }
  const selectable = !enabled && !!onSelect
  useEffect(() => {
    if (!enabled && !selectable) return
    const pointer = new Vector2()
    const normal = new Vector3()
    const ray = new Raycaster()
    const normalMatrix = new Matrix3()
    let down: { id: number; x: number; y: number } | undefined
    const cancel = (): void => { down = undefined }
    const start = (event: PointerEvent): void => {
      cancel()
      if (!event.isPrimary || event.button !== 0 || event.buttons & 4 ||
          document.elementFromPoint(event.clientX, event.clientY) !== canvas) return
      if (!enabled && (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey)) return
      if (enabled) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      down = { id: event.pointerId, x: event.clientX, y: event.clientY }
    }
    const moved = (event: MouseEvent): boolean =>
      !down || Math.hypot(event.clientX - down.x, event.clientY - down.y) >= 5
    const move = (event: PointerEvent): void => {
      if (event.pointerId === down?.id && moved(event)) cancel()
    }
    const hit = (event: MouseEvent): Intersection | undefined => {
      const bounds = canvas.getBoundingClientRect()
      pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1,
        1 - (event.clientY - bounds.top) / bounds.height * 2)
      const { scene, camera } = get()
      scene.updateMatrixWorld()
      camera.updateMatrixWorld()
      setCameraRay(ray, pointer, camera, Infinity)
      ray.layers.mask = camera.layers.mask
      const targets: Object3D[] = []
      scene.traverseVisible((object) => {
        const mesh = object as Mesh
        if (!mesh.isMesh) return
        const visible = Array.isArray(mesh.material)
          ? mesh.material.some((material) => material.visible) : mesh.material.visible
        if (!visible) return
        if (object.userData.buildBlock ||
            (object.userData.viewportKind === 'blocks' && object.userData.blockPickable !== false))
          targets.push(object)
        else for (let parent = object.parent; parent; parent = parent.parent)
          if (parent.userData.viewportKind === 'turtle') { targets.push(object); break }
      })
      return ray.intersectObjects(targets, false)[0]
    }
    const finish = (event: PointerEvent): void => {
      if (event.pointerId !== down?.id || event.button !== 0) return
      const dragged = moved(event)
      cancel()
      if (dragged || document.elementFromPoint(event.clientX, event.clientY) !== canvas) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const nearest = hit(event)
      const { selectedId, erase, material, onEdit } = handlers.current
      const hologram = nearest?.object.userData.buildBlock as BuildBlock | undefined
      if (nearest && hologram) {
        if (nearest.object.userData.buildDraftId !== selectedId || !nearest.face) return
        if (erase || event.shiftKey) onEdit(hologram)
        else {
          normal.copy(nearest.face.normal).applyNormalMatrix(
            normalMatrix.getNormalMatrix(nearest.object.matrixWorld))
          const point = buildAdjacent(hologram, normal)
          if (point && material) onEdit(point, material)
        }
        return
      }
      if (erase || event.shiftKey || !material) return
      const { scene, camera } = get()
      normal.set(0, 0, 0)
      const block = pick(scene, camera, pointer, normal)
      const point = block && buildAdjacent(block, normal)
      if (point) onEdit(point, material)
    }
    const select = (event: MouseEvent): void => {
      const dragged = moved(event)
      cancel()
      if (dragged || event.target !== canvas || event.button !== 0 ||
          document.elementFromPoint(event.clientX, event.clientY) !== canvas) return
      const data = hit(event)?.object.userData
      if (!data?.buildBlock || typeof data.buildDraftId !== 'string') return
      event.preventDefault()
      event.stopImmediatePropagation()
      handlers.current.onSelect?.(data.buildDraftId, data.buildBlock)
    }
    canvas.addEventListener('pointerdown', start, true)
    window.addEventListener('pointermove', move, true)
    if (enabled) window.addEventListener('pointerup', finish, true)
    // Select before the canvas click reaches the terrain/turtle handlers.
    else window.addEventListener('click', select, true)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    return () => {
      canvas.removeEventListener('pointerdown', start, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('click', select, true)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
    }
  }, [canvas, enabled, get, pick, selectable])
  const selectedKey = selectedBlock && buildKey(selectedBlock)
  const visibleDrafts = selectable ? drafts : drafts.filter(({ id }) => id === selectedId)
  return (
    <group name="Build holograms — not terrain">
      {visibleDrafts.flatMap(({ id, blocks }) => blocks.map((block) => {
        const key = buildKey(block)
        const selected = selectedId === id && selectedKey === key
        return (
          <BuildHologram key={`${id}:${key}`} block={block} draftId={id} opacity={selected ? 0.65 : 0.3} />
        )
      }))}
    </group>
  )
}

export function BuildJobOverlay({ job, scope, onError }: {
  job: BuildJob
  scope: string
  onError: (message: string) => void
}): React.JSX.Element | null {
  const { id } = job
  const [blocks, setBlocks] = useState<BuildBlock[]>()
  useEffect(() => {
    const request = new AbortController()
    void api<{ blocks: BuildBlock[] }>(`/building/jobs/${id}/plan?${scope}`, 'GET',
      undefined, undefined, request.signal).then(
      (plan) => {
        if (!request.signal.aborted) setBlocks(plan.blocks)
      },
      (error: unknown) => {
        if (!request.signal.aborted)
          onError(`Could not show Build #${id}: ${error instanceof Error ? error.message : 'Plan unavailable'}`)
      }
    )
    return () => request.abort()
  }, [id, scope, onError])
  if (!blocks) return null
  return (
    <group name={buildJobName(job)} userData={{ buildJobId: id }}>
      {blocks.map((block) => <BuildHologram key={buildKey(block)} block={block} opacity={0.3} />)}
    </group>
  )
}

function BuildHologram({ block, draftId, opacity }: {
  block: BuildBlock
  draftId?: string
  opacity: number
}): React.JSX.Element {
  return (
    <mesh position={[block.x, block.y, block.z]}
      userData={draftId === undefined ? undefined : { buildBlock: block, buildDraftId: draftId }}>
      <boxGeometry args={[1.002, 1.002, 1.002]} />
      <meshBasicMaterial color={BUILD_COLOR} transparent opacity={opacity}
        depthWrite={false} toneMapped={false} />
    </mesh>
  )
}
