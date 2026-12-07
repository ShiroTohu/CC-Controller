/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useEffect, useMemo, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import { Matrix3, Raycaster, Vector2, Vector3 } from 'three'
import type { Mesh, Object3D } from 'three'
import { createBlockPicker } from '../lib/blockPicking'
import { setCameraRay } from '../lib/cameraRay'
import { buildAdjacent, buildKey } from '../lib/buildPlan'
import type { BuildBlock } from '../lib/buildPlan'
import type { MinePoint } from '../lib/mineSelection'

/** Holograms have their own picking metadata and never enter the terrain store. */
export function BuildViewport({ enabled, blocks, material, erase, onEdit }: {
  enabled: boolean
  blocks: BuildBlock[]
  material: string
  erase: boolean
  onEdit: (point: MinePoint, type?: string) => void
}): React.JSX.Element {
  const get = useThree((state) => state.get)
  const canvas = useThree((state) => state.gl.domElement)
  const group = useRef<Object3D>(null)
  const pick = useMemo(() => createBlockPicker(), [])
  useEffect(() => {
    if (!enabled) return
    const pointer = new Vector2()
    const normal = new Vector3()
    const ray = new Raycaster()
    const normalMatrix = new Matrix3()
    let down: { id: number; x: number; y: number } | undefined
    const cancel = (): void => { down = undefined }
    const start = (event: PointerEvent): void => {
      if (!event.isPrimary || event.button !== 0 || event.buttons & 4 ||
          document.elementFromPoint(event.clientX, event.clientY) !== canvas) return
      event.preventDefault()
      event.stopImmediatePropagation()
      down = { id: event.pointerId, x: event.clientX, y: event.clientY }
    }
    const finish = (event: PointerEvent): void => {
      const started = down
      cancel()
      if (!started || started.id !== event.pointerId || event.button !== 0 ||
          Math.hypot(event.clientX - started.x, event.clientY - started.y) > 5 ||
          document.elementFromPoint(event.clientX, event.clientY) !== canvas) return
      event.preventDefault()
      event.stopImmediatePropagation()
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
        if (object.userData.buildBlock ||
            (object.userData.viewportKind === 'blocks' && object.userData.blockPickable !== false))
          targets.push(object)
        else for (let parent = object.parent; parent; parent = parent.parent)
          if (parent.userData.viewportKind === 'turtle') { targets.push(object); break }
      })
      const nearest = ray.intersectObjects(targets, false)[0]
      const hologram = nearest?.object.userData.buildBlock as BuildBlock | undefined
      if (hologram && nearest.face) {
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
      normal.set(0, 0, 0)
      const block = pick(scene, camera, pointer, normal)
      const point = block && buildAdjacent(block, normal)
      if (point) onEdit(point, material)
    }
    canvas.addEventListener('pointerdown', start, true)
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    return () => {
      canvas.removeEventListener('pointerdown', start, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
    }
  }, [canvas, enabled, erase, get, material, onEdit, pick])
  return (
    <group ref={group} name="Build holograms — not terrain">
      {blocks.map((block) => (
        <mesh key={buildKey(block)} position={[block.x, block.y, block.z]}
          userData={{ buildBlock: block }}>
          <boxGeometry args={[1.002, 1.002, 1.002]} />
          <meshBasicMaterial color="#47efaa" transparent opacity={0.3}
            depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </group>
  )
}
