/* eslint react/no-unknown-property: off -- These are typed React Three Fiber scene properties, not HTML attributes. */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  EdgesGeometry,
  LineBasicMaterial,
  MeshBasicMaterial,
  Plane,
  PlaneGeometry,
  Raycaster,
  Vector2,
  Vector3
} from 'three'
import type { Group } from 'three'
import {
  chunkAtPoint,
  chunkCenter,
  chunkStroke,
  chunkRectangle,
  chunkKey
} from '../lib/chunkSelection'
import type { ChunkCoordinate, ChunkBrushMode } from '../lib/chunkSelection'
import { CHUNK_SIZE, SEA_LEVEL, VIEW_DISTANCE } from './WorldGrid'
import { useThemeColors } from '../hooks/useTheme'
import { setCameraRay } from '../lib/cameraRay'

/** A view-only overlay: chunk selection never changes terrain, devices, or server data. */
export function ChunkSelection({
  enabled,
  selected,
  onPaint
}: {
  enabled: boolean
  selected: ChunkCoordinate[]
  onPaint: (chunks: ChunkCoordinate[], mode: ChunkBrushMode) => void
}): React.JSX.Element {
  const canvas = useThree((state) => state.gl.domElement)
  const get = useThree((state) => state.get)
  const hover = useRef<Group>(null)
  const pointer = useRef({ inside: false, x: 0, y: 0 })
  const anchor = useRef<ChunkCoordinate | null>(null)
  useEffect(() => {
    if (!selected.length) anchor.current = null
  }, [selected.length])
  const { accent } = useThemeColors()
  const pick = useMemo(() => {
    const ray = new Raycaster(),
      screen = new Vector2(),
      point = new Vector3()
    const plane = new Plane(new Vector3(0, 1, 0), -SEA_LEVEL)
    return (x: number, y: number): ChunkCoordinate | null => {
      const bounds = canvas.getBoundingClientRect()
      if (
        !bounds.width ||
        !bounds.height ||
        x < bounds.left ||
        x >= bounds.right ||
        y < bounds.top ||
        y >= bounds.bottom
      )
        return null
      screen.set(
        ((x - bounds.left) / bounds.width) * 2 - 1,
        (-(y - bounds.top) / bounds.height) * 2 + 1
      )
      const camera = get().camera
      camera.updateMatrixWorld()
      setCameraRay(ray, screen, camera)
      if (
        Math.abs(ray.ray.direction.y) < 1e-5 ||
        !ray.ray.intersectPlane(plane, point) ||
        point.distanceTo(camera.position) > VIEW_DISTANCE
      )
        return null
      return chunkAtPoint(point.x, point.z)
    }
  }, [canvas, get])
  useEffect(() => {
    pointer.current.inside = false
    if (hover.current) hover.current.visible = false
    if (!enabled) return
    let stroke: {
      id: number
      button: number
      visited: Set<string>
      last: ChunkCoordinate | null
      rectangle: ChunkCoordinate | null
    } | null = null
    const track = (event: PointerEvent): void => {
      pointer.current = {
        inside: event.target === canvas && !(event.buttons & 4) && event.pointerType !== 'touch',
        x: event.clientX,
        y: event.clientY
      }
    }
    const finish = (): void => {
      const previous = stroke
      stroke = null
      if (previous && canvas.hasPointerCapture(previous.id))
        canvas.releasePointerCapture(previous.id)
    }
    const paint = (event: PointerEvent): void => {
      if (!stroke) return
      const chunk = pick(event.clientX, event.clientY)
      if (chunk && (!stroke.last || chunk.x !== stroke.last.x || chunk.z !== stroke.last.z)) {
        const region = stroke.rectangle
          ? chunkRectangle(stroke.rectangle, chunk)
          : stroke.last
            ? chunkStroke(stroke.last, chunk)
            : [chunk]
        const fresh = region.filter((cell) => !stroke!.visited.has(chunkKey(cell)))
        for (const cell of fresh) stroke.visited.add(chunkKey(cell))
        if (fresh.length || !region.length) onPaint(fresh, stroke.rectangle ? 'fill' : 'toggle')
        if (!stroke.rectangle) anchor.current = chunk
      }
      stroke.last = chunk
    }
    const down = (event: PointerEvent): void => {
      // Right-click during MMB navigation belongs to Blender's cancel gesture.
      if (event.button !== 0 || event.buttons & 4) return
      event.preventDefault()
      event.stopImmediatePropagation()
      finish()
      stroke = {
        id: event.pointerId,
        button: event.button,
        visited: new Set(),
        last: null,
        rectangle: event.shiftKey ? anchor.current : null
      }
      canvas.setPointerCapture(event.pointerId)
      paint(event)
    }
    const click = (event: MouseEvent): void => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const move = (event: PointerEvent): void => {
      if (!stroke || stroke.id !== event.pointerId) return
      if (!(event.buttons & 1) || event.buttons & 4) {
        finish()
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      paint(event)
    }
    const up = (event: PointerEvent): void => {
      if (!stroke || stroke.id !== event.pointerId || stroke.button !== event.button) return
      event.preventDefault()
      event.stopImmediatePropagation()
      paint(event)
      finish()
    }
    const leave = (): void => {
      pointer.current.inside = false
    }
    window.addEventListener('pointermove', track, true)
    window.addEventListener('pointerdown', track, true)
    window.addEventListener('pointerup', track, true)
    window.addEventListener('blur', finish)
    canvas.addEventListener('pointerdown', down, true)
    canvas.addEventListener('pointermove', move, true)
    canvas.addEventListener('click', click, true)
    canvas.addEventListener('pointerup', up, true)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('pointercancel', finish)
    canvas.addEventListener('lostpointercapture', finish)
    return () => {
      finish()
      window.removeEventListener('pointermove', track, true)
      window.removeEventListener('pointerdown', track, true)
      window.removeEventListener('pointerup', track, true)
      window.removeEventListener('blur', finish)
      canvas.removeEventListener('pointerdown', down, true)
      canvas.removeEventListener('pointermove', move, true)
      canvas.removeEventListener('click', click, true)
      canvas.removeEventListener('pointerup', up, true)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('pointercancel', finish)
      canvas.removeEventListener('lostpointercapture', finish)
      pointer.current.inside = false
    }
  }, [enabled, canvas, pick, onPaint])
  const shapes = useMemo(() => {
    const plane = new PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE)
    return { plane, edges: new EdgesGeometry(plane) }
  }, [])
  useEffect(
    () => () => {
      shapes.plane.dispose()
      shapes.edges.dispose()
    },
    [shapes]
  )
  const selectedGeometry = useMemo(() => {
    const faces: number[] = [],
      lines: number[] = []
    for (const chunk of selected) {
      const [x, z] = chunkCenter(chunk),
        half = CHUNK_SIZE / 2,
        y = SEA_LEVEL + 0.025
      const corners = [
        [x - half, y, z - half],
        [x + half, y, z - half],
        [x + half, y, z + half],
        [x - half, y, z + half]
      ]
      for (const i of [0, 1, 2, 0, 2, 3]) faces.push(...corners[i])
      for (let i = 0; i < 4; i++) lines.push(...corners[i], ...corners[(i + 1) % 4])
    }
    const fill = new BufferGeometry(),
      edges = new BufferGeometry()
    fill.setAttribute('position', new BufferAttribute(new Float32Array(faces), 3))
    edges.setAttribute('position', new BufferAttribute(new Float32Array(lines), 3))
    return { fill, edges }
  }, [selected])
  useEffect(
    () => () => {
      selectedGeometry.fill.dispose()
      selectedGeometry.edges.dispose()
    },
    [selectedGeometry]
  )
  const materials = useMemo(
    () => ({
      selected: new MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.24,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        side: DoubleSide
      }),
      hover: new MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.12,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        side: DoubleSide
      }),
      edge: new LineBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
        depthWrite: false,
        toneMapped: false
      })
    }),
    [accent]
  )
  useEffect(
    () => () => {
      materials.selected.dispose()
      materials.hover.dispose()
      materials.edge.dispose()
    },
    [materials]
  )
  useFrame(() => {
    const group = hover.current
    if (!group) return
    const chunk =
      enabled && pointer.current.inside ? pick(pointer.current.x, pointer.current.y) : null
    group.visible = !!chunk
    if (chunk) {
      const [x, z] = chunkCenter(chunk)
      group.position.set(x, SEA_LEVEL + 0.035, z)
    }
  })
  return (
    <group dispose={null}>
      {!!selected.length && (
        <group userData={{ chunkSelection: true, count: selected.length }}>
          <mesh
            geometry={selectedGeometry.fill}
            material={materials.selected}
            renderOrder={10}
            frustumCulled={false}
          />
          <lineSegments
            geometry={selectedGeometry.edges}
            material={materials.edge}
            renderOrder={11}
            frustumCulled={false}
          />
        </group>
      )}
      <group
        ref={hover}
        visible={false}
        rotation={[-Math.PI / 2, 0, 0]}
        userData={{ chunkHover: true }}
      >
        <mesh geometry={shapes.plane} material={materials.hover} renderOrder={12} />
        <lineSegments geometry={shapes.edges} material={materials.edge} renderOrder={13} />
      </group>
    </group>
  )
}
