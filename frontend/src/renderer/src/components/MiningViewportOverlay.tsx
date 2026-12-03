/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import { BufferGeometry, Color, Float32BufferAttribute } from 'three'
import type { MinePoint } from '../lib/mineSelection'
import { elementVertices, miningMaskLines, viewportAxes } from '../lib/miningViewport'
import type {
  ViewportAxis,
  ViewportBox,
  ViewportElement,
  ViewportMeshSurface,
  ViewportRun
} from '../lib/miningViewport'

const red = '#ff525f'
const previewColor = '#ffb780'
const ignoreRaycast = (): void => {}

type LineBuffer = { origin: MinePoint; positions: number[] }

function usePositions(positions: number[]): BufferGeometry {
  const geometry = useMemo(() => {
    const buffer = new BufferGeometry()
    buffer.setAttribute('position', new Float32BufferAttribute(positions, 3))
    return buffer
  }, [positions])
  useEffect(() => () => geometry.dispose(), [geometry])
  return geometry
}

function Lines({
  buffer,
  color,
  order = 12,
  opacity = 1
}: {
  buffer: LineBuffer
  color: string
  order?: number
  opacity?: number
}): React.JSX.Element {
  const geometry = usePositions(buffer.positions)
  const { x, y, z } = buffer.origin
  return (
    <lineSegments
      geometry={geometry}
      position={[x, y, z]}
      renderOrder={order}
      raycast={ignoreRaycast}
    >
      <lineBasicMaterial
        color={color}
        opacity={opacity}
        transparent
        depthTest={false}
        depthWrite={false}
        toneMapped={false}
      />
    </lineSegments>
  )
}

const hatchVertex = `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`
const hatchFragment = `
uniform vec3 ink;
uniform float dpr;
void main() {
  float stripe = abs(fract((gl_FragCoord.x + gl_FragCoord.y) / (dpr * 10.0)) - 0.5);
  float hatch = 1.0 - smoothstep(0.04, 0.14, stripe);
  gl_FragColor = vec4(ink, 0.12 + hatch * 0.17);
  #include <colorspace_fragment>
}`

function HatchedFill({ buffer }: { buffer: LineBuffer }): React.JSX.Element {
  const geometry = usePositions(buffer.positions)
  const dpr = useThree((state) => state.viewport.dpr)
  const uniforms = useMemo(() => ({ ink: { value: new Color(red) }, dpr: { value: dpr } }), [dpr])
  const { x, y, z } = buffer.origin
  return (
    <mesh geometry={geometry} position={[x, y, z]} renderOrder={11} raycast={ignoreRaycast}>
      <shaderMaterial
        uniforms={uniforms}
        vertexShader={hatchVertex}
        fragmentShader={hatchFragment}
        transparent
        depthTest={false}
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  )
}

type Outline = Pick<ViewportMeshSurface, 'mesh' | 'edges'>

export function AuthoredOverlay({
  surface,
  preview,
  active
}: {
  surface: Outline & Partial<Pick<ViewportMeshSurface, 'faces'>>
  preview?: boolean
  active?: boolean
}): React.JSX.Element {
  const buffers = useMemo(() => {
    const origin = surface.mesh.vertices[0] ?? { x: 0, y: 0, z: 0 }
    const vertex = (index: number): number[] => {
      const { x, y, z } = surface.mesh.vertices[index]
      return [x - origin.x - 0.5, y - origin.y - 0.5, z - origin.z - 0.5]
    }
    return {
      lines: { origin, positions: surface.edges.flatMap(([a, b]) => [...vertex(a), ...vertex(b)]) },
      fill: { origin, positions: (surface.faces ?? []).flat(2).flatMap(vertex) }
    }
  }, [surface])
  return (
    <>
      {buffers.fill.positions.length > 0 && <HatchedFill buffer={buffers.fill} />}
      <Lines
        buffer={buffers.lines}
        color={preview ? previewColor : red}
        order={preview ? 13 : 12}
        opacity={active || preview ? 1 : 0.8}
      />
    </>
  )
}

export function BlocksOverlay({ runs }: { runs: readonly ViewportRun[] }): React.JSX.Element {
  const buffers = useMemo(() => miningMaskLines(runs), [runs])
  return (
    <group name="Exact mining cell boundary">
      {buffers.map((buffer) => (
        <Lines
          key={`${buffer.origin.x},${buffer.origin.y},${buffer.origin.z}`}
          buffer={buffer}
          color={red}
        />
      ))}
    </group>
  )
}

export function LoopCutOverlay({
  axis,
  slabs
}: {
  axis: ViewportAxis
  slabs: readonly ViewportBox[]
}): React.JSX.Element | null {
  const buffer = useMemo(() => {
    const origin = slabs[0]?.lower
    if (!origin) return undefined
    const [u, v] = viewportAxes.filter((dim) => dim !== axis)
    const positions: number[] = []
    for (const slab of slabs.slice(0, -1)) {
      const vertices = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1]
      ].map(([a, b]) => {
        const point = {
          [axis]: slab.upper[axis] + 1,
          [u]: a ? slab.upper[u] + 1 : slab.lower[u],
          [v]: b ? slab.upper[v] + 1 : slab.lower[v]
        }
        return viewportAxes.map((dim) => point[dim] - origin[dim] - 0.5)
      })
      for (const [index, points] of vertices.entries())
        positions.push(...points, ...vertices[(index + 1) % vertices.length])
    }
    return { origin, positions }
  }, [axis, slabs])
  return buffer ? <Lines buffer={buffer} color={previewColor} order={15} /> : null
}

export function SelectedElements({
  mesh,
  elements
}: {
  mesh: ViewportMeshSurface['mesh']
  elements: readonly ViewportElement[]
}): React.JSX.Element {
  const buffers = useMemo(() => {
    const origin = mesh.vertices[0] ?? { x: 0, y: 0, z: 0 }
    const vertices: number[] = []
    const lines: number[] = []
    for (const element of elements) {
      const points = elementVertices(mesh, element).map((id) =>
        viewportAxes.map((axis) => mesh.vertices[id][axis] - origin[axis] - 0.5)
      )
      if (element.kind === 'vertex') vertices.push(...points.flat())
      else if (element.kind === 'edge') lines.push(...points.flat())
      else
        for (const [index, point] of points.entries())
          lines.push(...point, ...points[(index + 1) % points.length])
    }
    return { origin, points: vertices, lines: { origin, positions: lines } }
  }, [elements, mesh])
  const points = usePositions(buffers.points)
  return (
    <>
      <points
        geometry={points}
        position={viewportAxes.map((axis) => buffers.origin[axis]) as [number, number, number]}
        renderOrder={15}
        raycast={ignoreRaycast}
      >
        <pointsMaterial
          size={7}
          sizeAttenuation={false}
          color={previewColor}
          transparent
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      </points>
      <Lines buffer={buffers.lines} color={previewColor} order={15} />
    </>
  )
}
