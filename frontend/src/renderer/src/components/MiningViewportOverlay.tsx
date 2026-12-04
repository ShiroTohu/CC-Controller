/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute } from 'three'
import type { MinePoint } from '../lib/mineSelection'
import { miningMaskLines, viewportAxes } from '../lib/miningViewport'
import type { ViewportMeshSurface, ViewportRun } from '../lib/miningViewport'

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

function HatchedFill({ buffer, color }: { buffer: LineBuffer; color: string }): React.JSX.Element {
  const geometry = usePositions(buffer.positions)
  const dpr = useThree((state) => state.viewport.dpr)
  const uniforms = useMemo(
    () => ({ ink: { value: new Color(color) }, dpr: { value: dpr } }),
    [color, dpr]
  )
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
  active,
  hovered,
  boundary
}: {
  surface: Outline & Partial<Pick<ViewportMeshSurface, 'faces'>>
  preview?: boolean
  active?: boolean
  hovered?: boolean
  boundary?: boolean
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
  const emphasized = preview || active || hovered
  return (
    <>
      {buffers.fill.positions.length > 0 && (
        <HatchedFill buffer={buffers.fill} color={hovered ? previewColor : red} />
      )}
      <Lines
        buffer={buffers.lines}
        color={boundary ? '#ffe153' : emphasized ? previewColor : red}
        order={boundary ? 16 : emphasized ? 13 : 12}
        opacity={boundary || emphasized ? 1 : 0.7}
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

export function SelectedFace({
  surface,
  index,
  selected = false
}: {
  surface: ViewportMeshSurface
  index: number
  selected?: boolean
}): React.JSX.Element {
  const buffer = useMemo(() => {
    const origin = surface.mesh.vertices[0] ?? { x: 0, y: 0, z: 0 }
    const positions = (surface.faces[index] ?? [])
      .flat()
      .flatMap((id) =>
        viewportAxes.map((axis) => surface.mesh.vertices[id][axis] - origin[axis] - 0.5)
      )
    return { origin, positions }
  }, [index, surface])
  const geometry = usePositions(buffer.positions)
  const { x, y, z } = buffer.origin
  return (
    <mesh
      geometry={geometry}
      position={[x, y, z]}
      renderOrder={selected ? 14 : 13}
      raycast={ignoreRaycast}
    >
      <meshBasicMaterial
        color={previewColor}
        opacity={selected ? 0.48 : 0.26}
        transparent
        depthTest={false}
        depthWrite={false}
        side={DoubleSide}
        forceSinglePass
        toneMapped={false}
      />
    </mesh>
  )
}
