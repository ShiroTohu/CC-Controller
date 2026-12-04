/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { DoubleSide, Float32BufferAttribute, Plane, Raycaster, Vector2, Vector3 } from 'three'
import type { Group } from 'three'
import { setCameraRay } from '../lib/cameraRay'
import {
  chunkAtPoint,
  chunkCenter,
  chunkKey,
  chunkRectangle,
  chunkStroke
} from '../lib/chunkSelection'
import type { ChunkBrushMode, ChunkCoordinate } from '../lib/chunkSelection'
import { MINE_BOUNDS } from '../lib/mineSelection'
import { CHUNK_SIZE, SEA_LEVEL, VIEW_DISTANCE } from './WorldGrid'

const ignoreRaycast = (): void => {}
const color = '#ffa94d'
const halfChunk = CHUNK_SIZE / 2
const hoverOutline = new Float32BufferAttribute(
  [
    -halfChunk,
    -halfChunk,
    0,
    halfChunk,
    -halfChunk,
    0,
    halfChunk,
    -halfChunk,
    0,
    halfChunk,
    halfChunk,
    0,
    halfChunk,
    halfChunk,
    0,
    -halfChunk,
    halfChunk,
    0,
    -halfChunk,
    halfChunk,
    0,
    -halfChunk,
    -halfChunk,
    0
  ],
  3
)

/** Footprint painting is local to the viewport and never contributes to a mining payload. */
export function MiningChunkSelection({
  enabled,
  selected,
  onPaint,
  dimension
}: {
  enabled: boolean
  selected: ChunkCoordinate[]
  onPaint: (chunks: ChunkCoordinate[], mode: ChunkBrushMode) => void
  dimension: string
}): React.JSX.Element {
  const canvas = useThree((state) => state.gl.domElement)
  const get = useThree((state) => state.get)
  const hover = useRef<Group>(null)
  const pointer = useRef<PointerEvent | undefined>(undefined)
  const anchor = useRef<ChunkCoordinate | null>(null)
  useEffect(() => {
    anchor.current = null
  }, [dimension])
  const pick = useMemo(() => {
    const ray = new Raycaster()
    const screen = new Vector2()
    const point = new Vector3()
    const plane = new Plane(new Vector3(0, 1, 0), -SEA_LEVEL)
    return (x: number, y: number): ChunkCoordinate | null => {
      const bounds = canvas.getBoundingClientRect()
      if (x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom) return null
      screen.set(
        ((x - bounds.left) / bounds.width) * 2 - 1,
        1 - ((y - bounds.top) / bounds.height) * 2
      )
      const { camera } = get()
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
    if (!enabled) return
    let stroke: {
      pointer: number
      visited: Set<string>
      last: ChunkCoordinate | null
      rectangle: ChunkCoordinate | null
    } | null = null
    const stop = (event: Event): void => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const paint = (event: PointerEvent): void => {
      if (!stroke) return
      const chunk = pick(event.clientX, event.clientY)
      const { last, rectangle, visited } = stroke
      stroke.last = chunk
      if (!chunk || (last?.x === chunk.x && last.z === chunk.z)) return
      const region = rectangle
        ? chunkRectangle(rectangle, chunk)
        : last
          ? chunkStroke(last, chunk)
          : [chunk]
      const fresh = region.filter((cell) => !visited.has(chunkKey(cell)))
      for (const cell of fresh) visited.add(chunkKey(cell))
      if (fresh.length) onPaint(fresh, rectangle ? 'fill' : 'toggle')
      if (!rectangle) anchor.current = chunk
    }
    const finish = (): void => {
      const previous = stroke
      stroke = null
      if (previous && canvas.hasPointerCapture(previous.pointer))
        canvas.releasePointerCapture(previous.pointer)
    }
    const down = (event: PointerEvent): void => {
      if (event.button !== 0 || event.buttons & 6 || !event.isPrimary) return
      stop(event)
      finish()
      stroke = {
        pointer: event.pointerId,
        visited: new Set(),
        last: null,
        rectangle: event.shiftKey ? anchor.current : null
      }
      canvas.setPointerCapture(event.pointerId)
      paint(event)
    }
    const move = (event: PointerEvent): void => {
      pointer.current = event
      if (stroke?.pointer !== event.pointerId) return
      if (!(event.buttons & 1) || event.buttons & 4) {
        finish()
        return
      }
      stop(event)
      paint(event)
    }
    const up = (event: PointerEvent): void => {
      if (stroke?.pointer !== event.pointerId || event.button !== 0) return
      stop(event)
      paint(event)
      finish()
    }
    const click = (event: MouseEvent): void => {
      if (event.button === 0) stop(event)
    }
    const leave = (): void => {
      pointer.current = undefined
    }
    canvas.addEventListener('pointerdown', down, true)
    canvas.addEventListener('pointermove', move, true)
    canvas.addEventListener('pointerup', up, true)
    canvas.addEventListener('click', click, true)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('pointercancel', finish)
    canvas.addEventListener('lostpointercapture', finish)
    window.addEventListener('blur', finish)
    return () => {
      finish()
      leave()
      canvas.removeEventListener('pointerdown', down, true)
      canvas.removeEventListener('pointermove', move, true)
      canvas.removeEventListener('pointerup', up, true)
      canvas.removeEventListener('click', click, true)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('pointercancel', finish)
      canvas.removeEventListener('lostpointercapture', finish)
      window.removeEventListener('blur', finish)
    }
  }, [canvas, enabled, onPaint, pick])
  useFrame(() => {
    const group = hover.current
    if (!group) return
    const event = pointer.current
    const chunk =
      enabled && event && !(event.buttons & 4) && event.pointerType !== 'touch'
        ? pick(event.clientX, event.clientY)
        : null
    group.visible = !!chunk
    if (chunk) {
      const [x, z] = chunkCenter(chunk)
      group.position.set(x, SEA_LEVEL + 0.035, z)
    }
  })
  const top =
    dimension === 'minecraft:overworld'
      ? 319.5
      : dimension === 'minecraft:the_nether' || dimension === 'minecraft:the_end'
        ? 255.5
        : MINE_BOUNDS.y.max + 0.5
  const buffers = useMemo(() => {
    const footprint: number[] = []
    const walls: number[] = []
    const lines: number[] = []
    const keys = new Set(selected.map(chunkKey))
    for (const chunk of selected) {
      const [x, z] = chunkCenter(chunk)
      const h = halfChunk
      const y = SEA_LEVEL + 0.025
      const corners = [
        [x - h, z - h],
        [x + h, z - h],
        [x + h, z + h],
        [x - h, z + h]
      ]
      const neighbors = [
        { x: chunk.x, z: chunk.z - 1 },
        { x: chunk.x + 1, z: chunk.z },
        { x: chunk.x, z: chunk.z + 1 },
        { x: chunk.x - 1, z: chunk.z }
      ]
      for (const i of [0, 1, 2, 0, 2, 3]) footprint.push(corners[i][0], y, corners[i][1])
      for (const [i, [ax, az]] of corners.entries()) {
        const [bx, bz] = corners[(i + 1) % corners.length]
        const a = [ax, y, az],
          b = [bx, y, bz]
        lines.push(...a, ...b)
        if (keys.has(chunkKey(neighbors[i]))) continue
        const c = [bx, top, bz],
          d = [ax, top, az]
        walls.push(...a, ...b, ...c, ...a, ...c, ...d)
        lines.push(...a, ...d, ...d, ...c)
      }
    }
    return [footprint, walls, lines].map((points) => new Float32BufferAttribute(points, 3))
  }, [selected, top])
  return (
    <group name="Chunk preview">
      {buffers.slice(0, 2).map((position, index) => (
        <mesh key={index} raycast={ignoreRaycast} renderOrder={10} frustumCulled={false}>
          <bufferGeometry>
            <primitive object={position} attach="attributes-position" />
          </bufferGeometry>
          <meshBasicMaterial
            color={color}
            transparent
            opacity={index === 0 ? 0.24 : 0.075}
            side={DoubleSide}
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      ))}
      <lineSegments raycast={ignoreRaycast} renderOrder={11} frustumCulled={false}>
        <bufferGeometry>
          <primitive object={buffers[2]} attach="attributes-position" />
        </bufferGeometry>
        <lineBasicMaterial
          color={color}
          transparent
          opacity={0.65}
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      </lineSegments>
      <group ref={hover} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
        <mesh raycast={ignoreRaycast} renderOrder={12}>
          <planeGeometry args={[CHUNK_SIZE, CHUNK_SIZE]} />
          <meshBasicMaterial
            color={color}
            transparent
            opacity={0.15}
            side={DoubleSide}
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        <lineSegments raycast={ignoreRaycast} renderOrder={13}>
          <bufferGeometry>
            <primitive object={hoverOutline} attach="attributes-position" />
          </bufferGeometry>
          <lineBasicMaterial
            color={color}
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
          />
        </lineSegments>
      </group>
    </group>
  )
}
