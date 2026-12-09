import {
  Box3,
  Matrix4,
  Plane,
  Raycaster,
  Vector2,
  Vector3,
  Vector4,
  WebGPUCoordinateSystem
} from 'three'
import type { Camera, Mesh, Object3D, Ray } from 'three'
import { setCameraRay } from './cameraRay.ts'
import { MINE_AXES, validMinePoint } from './mineSelection.ts'
import type { MinePoint } from './mineSelection'
import { boxToMesh, MINING_GEOMETRY_LIMITS, miningMeshEdges, miningRunBoxes } from './miningGeometry.ts'
import type {
  MiningAxis,
  MiningBox,
  MiningEdge,
  MiningElement,
  MiningGeometry,
  MiningMesh,
  MiningRun,
  MiningTriangle
} from './miningGeometry'

export type ViewportAxis = MiningAxis
export type ViewportBox = MiningBox
export type ViewportEdge = MiningEdge
export type ViewportElement = MiningElement
export type ViewportGeometry = MiningGeometry
export type ViewportMesh = MiningMesh
export type ViewportRun = MiningRun
export type ViewportTriangle = MiningTriangle

export type ViewportMeshSurface = {
  mesh: ViewportMesh
  /** Authored boundary edges (including wires), without triangulation diagonals. */
  edges: readonly ViewportEdge[]
  /** Triangles by face index, including preserved triangulation of deformed faces. */
  faces: readonly ViewportTriangle[][]
}

export const viewportAxes = MINE_AXES
export const miningPickTolerance = 8

export function gridToWorld({ x, y, z }: MinePoint): Vector3 {
  return new Vector3(x - 0.5, y - 0.5, z - 0.5)
}

type Pointer = { x: number; y: number }
type ViewportSize = { width: number; height: number }

export type MiningProjection = {
  clip: (point: Vector3) => Vector4
  screen: (point: Vector4) => Pointer & { depth: number }
  ray: (point: Pointer) => Ray
}

/** Use the viewport camera and CSS pixels, independent of renderer pixel ratio. */
export function createMiningProjection(
  camera: Camera,
  { width, height }: ViewportSize
): MiningProjection {
  camera.updateMatrixWorld()
  const webGPU = camera.coordinateSystem === WebGPUCoordinateSystem
  const matrix = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const raycaster = new Raycaster()
  const ndc = new Vector2()
  return {
    clip: (point: Vector3) => {
      const clip = new Vector4(point.x, point.y, point.z, 1).applyMatrix4(matrix)
      // The clipping helpers below use the symmetric WebGL clip volume.
      if (webGPU) clip.z = 2 * clip.z - clip.w
      return clip
    },
    screen: (point: Vector4) => ({
      x: ((point.x / point.w + 1) * width) / 2,
      y: ((1 - point.y / point.w) * height) / 2,
      depth: point.z / point.w
    }),
    ray: (point: Pointer): Ray => {
      ndc.set((point.x / width) * 2 - 1, 1 - (point.y / height) * 2)
      setCameraRay(raycaster, ndc, camera)
      return raycaster.ray
    }
  }
}

function nearestSurface(
  ray: Ray,
  vertices: readonly Vector3[],
  faces: readonly ViewportTriangle[][],
  projection: MiningProjection
): { face: number; distance: number } | undefined {
  const hit = new Vector3()
  let nearest: { face: number; distance: number } | undefined
  for (const [face, triangles] of faces.entries()) {
    for (const [a, b, c] of triangles) {
      if (!ray.intersectTriangle(vertices[a], vertices[b], vertices[c], false, hit)) continue
      const clip = projection.clip(hit)
      if (Math.abs(clip.z) > clip.w) continue
      const distance = hit.distanceTo(ray.origin)
      if (!nearest || distance < nearest.distance) nearest = { face, distance }
    }
  }
  return nearest
}

export function pickMiningSurface(
  surface: ViewportMeshSurface,
  projection: MiningProjection,
  pointer: Pointer
): { face: number; distance: number } | undefined {
  return nearestSurface(
    projection.ray(pointer),
    surface.mesh.vertices.map(gridToWorld),
    surface.faces,
    projection
  )
}

export function pickMiningShape<Shape extends { surface: ViewportMeshSurface }>(
  shapes: readonly Shape[],
  projection: MiningProjection,
  point: Pointer,
  preferred?: Shape
): { shape: Shape; face: number; distance: number } | undefined {
  let nearest: { shape: Shape; face: number; distance: number } | undefined
  for (const shape of shapes) {
    const hit = pickMiningSurface(shape.surface, projection, point)
    if (
      hit &&
      (!nearest ||
        hit.distance < nearest.distance ||
        (hit.distance === nearest.distance && shape === preferred))
    )
      nearest = { ...hit, shape }
  }
  return nearest
}

/** Hit the exact runs, then frame the full region. Holes don't intercept the pointer. */
export function pickMiningRegion(
  regions: readonly (readonly ViewportRun[])[],
  projection: MiningProjection,
  point: Pointer
): { bounds: Box3; distance: number } | undefined {
  const ray = projection.ray(point)
  const runBounds = new Box3()
  const position = new Vector3()
  let nearest: { bounds: Box3; distance: number } | undefined
  for (const runs of regions) {
    const bounds = new Box3()
    let distance = Infinity
    for (const { y, z, min_x, max_x } of runs) {
      runBounds.min.set(min_x - 0.5, y - 0.5, z - 0.5)
      runBounds.max.set(max_x + 0.5, y + 0.5, z + 0.5)
      bounds.union(runBounds)
      if (!ray.intersectBox(runBounds, position)) continue
      const clip = projection.clip(position)
      if (Math.abs(clip.z) <= clip.w) distance = Math.min(distance, position.distanceTo(ray.origin))
    }
    if (Number.isFinite(distance) && (!nearest || distance < nearest.distance))
      nearest = { bounds, distance }
  }
  return nearest
}

/** Keep the normal turtle click path when an interactive model is in front of the draft. */
export function turtlePrecedesMiningShape(
  scene: Object3D,
  camera: Camera,
  projection: MiningProjection,
  pointer: Pointer,
  distance: number
): boolean {
  scene.updateMatrixWorld()
  const raycaster = new Raycaster()
  raycaster.ray.copy(projection.ray(pointer))
  raycaster.layers.mask = camera.layers.mask
  raycaster.far = distance
  const meshes: Mesh[] = []
  scene.traverseVisible((object) => {
    if (object.userData.viewportKind !== 'turtle' || !object.userData.interactive) return
    object.traverseVisible((child) => {
      const mesh = child as Mesh
      if (mesh.isMesh) meshes.push(mesh)
    })
  })
  return raycaster.intersectObjects(meshes, false).some(({ point, object, face }) => {
    const material = (object as Mesh).material
    const visible = Array.isArray(material)
      ? material[face?.materialIndex ?? 0]?.visible
      : material.visible
    const clip = projection.clip(point)
    return visible && Math.abs(clip.z) <= clip.w
  })
}

/** Clip in homogeneous space so edges crossing the near plane keep their visible portion. */
function clipEdge(a: Vector4, b: Vector4): [number, number] | undefined {
  let start = 0
  let end = 1
  for (const coord of ['x', 'y', 'z'] as const) {
    for (const side of [-1, 1]) {
      const first = a.w + side * a[coord]
      const last = b.w + side * b[coord]
      if (first < 0 && last < 0) return undefined
      if (first < 0) start = Math.max(start, first / (first - last))
      if (last < 0) end = Math.min(end, first / (first - last))
    }
  }
  if (start <= end) return [start, end]
  return undefined
}

/** Ignore self-occluded authored elements. Terrain remains see-through, as in the mining overlay. */
export function pickMiningElement(
  surface: ViewportMeshSurface,
  projection: MiningProjection,
  pointer: Pointer,
  kind: ViewportElement['kind']
): ViewportElement | undefined {
  const vertices = surface.mesh.vertices.map(gridToWorld)
  if (kind === 'face') {
    const ray = projection.ray(pointer)
    const hit = nearestSurface(ray, vertices, surface.faces, projection)
    return hit ? { kind, index: hit.face } : undefined
  }
  const clips = vertices.map(projection.clip)
  let best: { index: number; distance: number; depth: number } | undefined
  const candidates =
    kind === 'edge' ? surface.edges : vertices.map((_, index): ViewportEdge => [index, index])
  for (const [index, [a, b]] of candidates.entries()) {
    const clipped = clipEdge(clips[a], clips[b])
    if (!clipped) continue
    const [start, end] = clipped
    const ca = clips[a].clone().lerp(clips[b], start)
    const cb = clips[a].clone().lerp(clips[b], end)
    if (ca.w <= 0 || cb.w <= 0) continue
    const pa = projection.screen(ca)
    const pb = projection.screen(cb)
    const dx = pb.x - pa.x
    const dy = pb.y - pa.y
    const length = dx * dx + dy * dy
    if (kind === 'edge' && length < 1e-6) continue
    const t = length
      ? Math.max(0, Math.min(1, ((pointer.x - pa.x) * dx + (pointer.y - pa.y) * dy) / length))
      : 0
    const closest = { x: pa.x + t * dx, y: pa.y + t * dy }
    const distance = (pointer.x - closest.x) ** 2 + (pointer.y - closest.y) ** 2
    if (distance > miningPickTolerance ** 2) continue
    const depth = pa.depth + t * (pb.depth - pa.depth)
    if (
      best &&
      (distance > best.distance + 1e-9 ||
        (Math.abs(distance - best.distance) <= 1e-9 && depth >= best.depth - 1e-9))
    )
      continue
    const ray = projection.ray(closest)
    const hit = nearestSurface(ray, vertices, surface.faces, projection)
    if (hit) {
      // Perspective-correct segment position, compared in world units.
      const perspectiveT = t / cb.w / ((1 - t) / ca.w + t / cb.w)
      const worldPoint = vertices[a].clone().lerp(vertices[b], start + perspectiveT * (end - start))
      if (hit.distance + 1e-6 < worldPoint.distanceTo(ray.origin)) continue
    }
    best = { index, distance, depth }
  }
  if (!best) return undefined
  return kind === 'edge'
    ? { kind, vertices: surface.edges[best.index] }
    : { kind, index: best.index }
}

export function cutEdgeAxis(mesh: ViewportMesh, [a, b]: ViewportEdge): ViewportAxis | undefined {
  const axes = viewportAxes.filter((axis) => mesh.vertices[a][axis] !== mesh.vertices[b][axis])
  return axes.length === 1 ? axes[0] : undefined
}

export function elementVertices(mesh: ViewportMesh, element: ViewportElement): readonly number[] {
  switch (element.kind) {
    case 'vertex':
      return mesh.vertices[element.index] ? [element.index] : []
    case 'edge':
      return element.vertices
    case 'face':
      return mesh.faces[element.index]?.vertices ?? []
  }
}

export function axisVector(axis: ViewportAxis): Vector3 {
  const vector = new Vector3()
  vector[axis] = 1
  return vector
}

function snapToGrid({ x, y, z }: Vector3): MinePoint {
  const snap = (value: number): number => Math.sign(value) * Math.round(Math.abs(value)) || 0
  return { x: snap(x), y: snap(y), z: snap(z) }
}

type ExtrusionGuide = { center: Vector3; normal?: Vector3 }

export function extrusionGuide(
  surface: ViewportMeshSurface,
  element: ViewportElement
): ExtrusionGuide {
  const ids = elementVertices(surface.mesh, element)
  const vertices = ids.map((index) => gridToWorld(surface.mesh.vertices[index]))
  const center = vertices
    .reduce((sum, point) => sum.add(point), new Vector3())
    .divideScalar(vertices.length)
  const triangle = element.kind === 'face' ? surface.faces[element.index]?.[0] : undefined
  const normal = triangle?.map((index) => gridToWorld(surface.mesh.vertices[index]))
  return {
    center,
    normal: normal
      ? normal[1].sub(normal[0]).cross(normal[2].sub(normal[0])).normalize()
      : undefined
  }
}

export function snappedExtrusion(
  projection: MiningProjection,
  guide: ExtrusionGuide,
  drag: Pointer,
  axis?: ViewportAxis
): MinePoint {
  const center = projection.clip(guide.center)
  const from = projection.screen(center)
  const onScreen = (vector: Vector3): Vector2 => {
    const end = projection.clip(guide.center.clone().add(vector))
    if (Math.abs(center.w) < 1e-8) return new Vector2()
    // Screen derivative at the selected element: perspective scale stays
    // stable, even when a full one-block step would cross the near plane.
    const perspective = (end.w - center.w) / center.w
    const to = projection.screen(
      new Vector4(end.x - center.x * perspective, end.y - center.y * perspective, end.z, center.w)
    )
    return new Vector2(to.x - from.x, to.y - from.y)
  }
  const delta = new Vector2(drag.x, drag.y)
  const preferred = axis ? axisVector(axis) : guide.normal
  let direction = preferred
  let projected = preferred ? onScreen(preferred) : new Vector2()
  if (projected.lengthSq() < 1e-6) {
    // A head-on direction still moves on its authored axis. Borrow the
    // strongest projected axis as the drag guide in that case.
    let score = 0
    for (const candidate of viewportAxes) {
      const unit = axisVector(candidate)
      const screen = onScreen(unit)
      const weight = preferred ? screen.lengthSq() : Math.abs(delta.dot(screen))
      if (weight <= score) continue
      score = weight
      direction = preferred ?? unit
      projected = screen
    }
  }
  const scale = projected.lengthSq() < 1e-6 ? 0 : delta.dot(projected) / projected.lengthSq()
  const result = direction ? direction.clone().multiplyScalar(scale) : new Vector3()
  return snapToGrid(result)
}

/** Grab in the plane of the screen at the selected shape's depth. */
export function snappedShapeMove(
  projection: MiningProjection,
  camera: Camera,
  center: Vector3,
  start: Pointer,
  cursor: Pointer
): MinePoint {
  const plane = new Plane().setFromNormalAndCoplanarPoint(
    camera.getWorldDirection(new Vector3()),
    center
  )
  const from = projection.ray(start).intersectPlane(plane, new Vector3())
  const to = projection.ray(cursor).intersectPlane(plane, new Vector3())
  return snapToGrid(from && to ? to.sub(from) : new Vector3())
}

type MaskLineBuffer = { origin: MinePoint; positions: number[] }

function compactMaskLines(runs: readonly ViewportRun[]): MaskLineBuffer[] {
  const boxes = miningRunBoxes(runs)
  const origin = boxes[0].lower
  const positions: number[] = []
  for (const box of boxes) {
    const mesh = boxToMesh(box)
    for (const edge of miningMeshEdges(mesh)) {
      for (const id of edge) {
        const { x, y, z } = mesh.vertices[id]
        positions.push(x - origin.x - 0.5, y - origin.y - 0.5, z - origin.z - 0.5)
      }
    }
  }
  return [{ origin, positions }]
}

/** Draw exact occupancy transitions, with compact box outlines for large Pathfinding regions. */
export function miningMaskLines(
  runs: readonly ViewportRun[],
  allowLarge = false
): MaskLineBuffer[] {
  const { areaCells } = MINING_GEOMETRY_LIMITS
  if (runs.length > areaCells) return []
  let volume = 0
  for (const { y, z, min_x, max_x } of runs) {
    const width = max_x - min_x + 1
    if (
      !validMinePoint({ x: min_x, y, z }) ||
      !validMinePoint({ x: max_x, y, z }) ||
      width < 1
    )
      return []
    volume += width
  }
  // Large Pathfinding masks have bounded run counts, but must not expand to one entry per block.
  if (volume > areaCells) return allowLarge ? compactMaskLines(runs) : []
  const key = (x: number, y: number, z: number): string => `${x},${y},${z}`
  const occupied = new Set<string>()
  for (const { y, z, min_x, max_x } of runs)
    for (let x = min_x; x <= max_x; x++) occupied.add(key(x, y, z))
  const chunks = new Map<string, MaskLineBuffer>()
  for (const { y, z, min_x, max_x } of runs) {
    for (let x = min_x; x <= max_x; x++) {
      const cell = { x, y, z }
      const origin = {
        x: Math.floor(x / 32) * 32,
        y: Math.floor(y / 32) * 32,
        z: Math.floor(z / 32) * 32
      }
      const chunk = key(origin.x, origin.y, origin.z)
      for (let index = 0; index < viewportAxes.length; index++) {
        const u = viewportAxes[(index + 1) % 3]
        const v = viewportAxes[(index + 2) % 3]
        for (const a of [0, 1]) {
          for (const b of [0, 1]) {
            const du = a ? 1 : -1
            const dv = b ? 1 : -1
            const has = (offsetU: number, offsetV: number): boolean => {
              const neighbor = { ...cell, [u]: cell[u] + offsetU, [v]: cell[v] + offsetV }
              return occupied.has(key(neighbor.x, neighbor.y, neighbor.z))
            }
            const sideU = has(du, 0)
            const sideV = has(0, dv)
            const diagonal = has(du, dv)
            if (sideU && sideV && diagonal) continue
            if (Number(sideU) + Number(sideV) + Number(diagonal) === 1 && !diagonal) continue
            // Emit once, from the lexicographically first occupied quadrant.
            if ((sideU && !a) || (sideV && !b) || (diagonal && !a)) continue
            let buffer = chunks.get(chunk)
            if (!buffer) {
              buffer = { origin, positions: [] }
              chunks.set(chunk, buffer)
            }
            const start = { ...cell, [u]: cell[u] + a, [v]: cell[v] + b }
            const local = viewportAxes.map((dim) => start[dim] - origin[dim] - 0.5)
            buffer.positions.push(...local)
            local[index]++
            buffer.positions.push(...local)
          }
        }
      }
    }
  }
  return [...chunks.values()]
}
