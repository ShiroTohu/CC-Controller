/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  Vector3
} from 'three'
import type { Group } from 'three'
import { ViewportAppearanceContext } from '../hooks/useViewportAppearance'
import type { MinePoint } from '../lib/mineSelection'
import { miningMaskLines, viewportAxes } from '../lib/miningViewport'
import type { ViewportMeshSurface, ViewportRun } from '../lib/miningViewport'
import type { MiningAxisGuide } from './useMiningViewportGestures'
import { selectWebGPUMaterials } from '../lib/viewportRenderer'

export const MINING_OVERLAY_COLOR = '#ff525f'
export const DEPOSIT_MARKER_COLOR = '#339dff'
const previewColor = '#ffb780'
const ignoreRaycast = (): void => {}

export function DepositMarker({
  point: { x, y, z },
  selected,
  hovered
}: {
  point: MinePoint
  selected: boolean
  hovered: boolean
}): React.JSX.Element {
  const edges = useMemo(() => {
    const box = new BoxGeometry(1, 1, 1)
    const edges = new EdgesGeometry(box)
    box.dispose()
    return edges
  }, [])
  useEffect(() => () => edges.dispose(), [edges])
  return (
    <group position={[x, y, z]} name="Deposit point">
      <mesh renderOrder={15} raycast={ignoreRaycast}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial
          color={DEPOSIT_MARKER_COLOR}
          opacity={selected ? 0.48 : hovered ? 0.38 : 0.26}
          transparent
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <lineSegments geometry={edges} renderOrder={16} raycast={ignoreRaycast}>
        <lineBasicMaterial
          color={selected || hovered ? '#82c8ff' : DEPOSIT_MARKER_COLOR}
          transparent
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      </lineSegments>
    </group>
  )
}

type LineBuffer = { origin: MinePoint; positions: number[]; from?: number[] }

function usePositions({ positions, from }: LineBuffer): BufferGeometry {
  const staticPositions = from ? undefined : positions
  const geometry = useMemo(() => {
    const buffer = new BufferGeometry()
    if (staticPositions)
      buffer.setAttribute('position', new Float32BufferAttribute(staticPositions, 3))
    return buffer
  }, [staticPositions])
  useLayoutEffect(() => {
    if (!from) return
    const current = geometry.getAttribute('position')
    if (current?.count * 3 === positions.length) return
    if (current) geometry.dispose()
    geometry.setAttribute('position', new Float32BufferAttribute(from, 3))
  }, [geometry, from, positions])
  useFrame((_, delta) => {
    if (!from) return
    const attribute = geometry.getAttribute('position')
    if (!attribute) return
    const coordinates = attribute.array
    const blend = 1 - Math.exp(-20 * delta)
    let changed = false
    for (let i = 0; i < positions.length; i++) {
      const difference = positions[i] - coordinates[i]
      if (!difference) continue
      coordinates[i] =
        Math.abs(difference) < 0.001 ? positions[i] : coordinates[i] + blend * difference
      changed = true
    }
    if (changed) attribute.needsUpdate = true
  })
  useEffect(() => () => geometry.dispose(), [geometry])
  return geometry
}

function Lines({
  buffer,
  color,
  order = 12,
  opacity = 1,
  fog = true
}: {
  buffer: LineBuffer
  color: string
  order?: number
  opacity?: number
  fog?: boolean
}): React.JSX.Element {
  const geometry = usePositions(buffer)
  const { x, y, z } = buffer.origin
  return (
    <lineSegments
      geometry={geometry}
      position={[x, y, z]}
      renderOrder={order}
      raycast={ignoreRaycast}
      frustumCulled={!buffer.from}
    >
      <lineBasicMaterial
        color={color}
        opacity={opacity}
        transparent
        depthTest={false}
        depthWrite={false}
        fog={fog}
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
uniform float phase;
void main() {
  float stripe = abs(fract((gl_FragCoord.x + gl_FragCoord.y) / (dpr * 10.0) - phase) - 0.5);
  float hatch = 1.0 - smoothstep(0.04, 0.14, stripe);
  gl_FragColor = vec4(ink, 0.12 + hatch * 0.17);
  #include <colorspace_fragment>
}`

function HatchedFill({
  buffer,
  color,
  doubleSided
}: {
  buffer: LineBuffer
  color: string
  doubleSided?: boolean
}): React.JSX.Element {
  const geometry = usePositions(buffer)
  const dpr = useThree((state) => state.viewport.dpr)
  const webGPU = useThree(selectWebGPUMaterials)
  const animate = useContext(ViewportAppearanceContext)?.settings.animateMiningHatches !== false
  const uniforms = useMemo(
    () => ({ ink: { value: new Color(color) }, dpr: { value: dpr }, phase: { value: 0 } }),
    [color, dpr]
  )
  const reduceMotion = useRef(false)
  const hatch = useMemo(
    () => webGPU?.hatchMaterial(new Color(color), doubleSided),
    [webGPU, color, doubleSided]
  )
  useEffect(() => () => hatch?.material.dispose(), [hatch])
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = (): void => {
      reduceMotion.current = query.matches
    }
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])
  useFrame(({ clock }) => {
    uniforms.phase.value = animate && !reduceMotion.current ? (clock.elapsedTime * 0.65) % 1 : 0
    if (hatch) hatch.phase.value = uniforms.phase.value
  })
  const { x, y, z } = buffer.origin
  return (
    <mesh
      geometry={geometry}
      position={[x, y, z]}
      renderOrder={11}
      raycast={ignoreRaycast}
      frustumCulled={!buffer.from}
    >
      {hatch ? (
        <primitive attach="material" object={hatch.material} />
      ) : (
        <shaderMaterial
          uniforms={uniforms}
          vertexShader={hatchVertex}
          fragmentShader={hatchFragment}
          side={doubleSided ? DoubleSide : undefined}
          forceSinglePass
          transparent
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
        />
      )}
    </mesh>
  )
}

export function HatchedVolume({
  buffers,
  color,
  outlineColor = color,
  order,
  opacity,
  doubleSided
}: {
  buffers: { fill: LineBuffer; lines: LineBuffer }
  color: string
  outlineColor?: string
  order?: number
  opacity?: number
  doubleSided?: boolean
}): React.JSX.Element {
  return (
    <>
      {buffers.fill.positions.length > 0 && (
        <HatchedFill buffer={buffers.fill} color={color} doubleSided={doubleSided} />
      )}
      <Lines buffer={buffers.lines} color={outlineColor} order={order} opacity={opacity} />
    </>
  )
}

type Outline = Pick<ViewportMeshSurface, 'mesh' | 'edges'>
const localPoint = (vertex: MinePoint, origin: MinePoint): number[] =>
  viewportAxes.map((axis) => vertex[axis] - origin[axis] - 0.5)
const zero = { x: 0, y: 0, z: 0 }

export function AuthoredOverlay({
  surface,
  preview,
  active,
  hovered,
  boundary,
  from,
  color
}: {
  surface: Outline & Partial<Pick<ViewportMeshSurface, 'faces'>>
  preview?: boolean
  active?: boolean
  hovered?: boolean
  boundary?: boolean
  from?: ViewportMeshSurface
  color?: string
}): React.JSX.Element {
  const buffers = useMemo(() => {
    const original = from?.mesh.vertices
    const origin = original?.[0] ?? surface.mesh.vertices[0] ?? zero
    const buffer = (indices: number[]): LineBuffer => {
      return {
        origin,
        positions: indices.flatMap((id) => localPoint(surface.mesh.vertices[id], origin)),
        from: original && indices.flatMap((id) => localPoint(original[id], origin))
      }
    }
    return {
      lines: buffer(surface.edges.flat()),
      fill: buffer((surface.faces ?? []).flat(2))
    }
  }, [from, surface])
  const emphasized = preview || active || hovered
  const fill = color ?? MINING_OVERLAY_COLOR
  const highlight = color ?? previewColor
  return (
    <HatchedVolume
      buffers={buffers}
      color={hovered ? highlight : fill}
      outlineColor={boundary ? (color ?? '#ffe153') : emphasized ? highlight : fill}
      order={boundary ? 16 : emphasized ? 13 : 12}
      opacity={boundary || emphasized ? 1 : 0.7}
    />
  )
}

export function BlocksOverlay({
  runs,
  color = MINING_OVERLAY_COLOR,
  name = 'Exact mining cell boundary',
  allowLarge = false
}: {
  runs: readonly ViewportRun[]
  name?: string
  color?: string
  allowLarge?: boolean
}): React.JSX.Element {
  const buffers = useMemo(() => miningMaskLines(runs, allowLarge), [runs, allowLarge])
  return (
    <group name={name}>
      {buffers.map((buffer) => (
        <Lines
          key={`${buffer.origin.x},${buffer.origin.y},${buffer.origin.z}`}
          buffer={buffer}
          color={color}
        />
      ))}
    </group>
  )
}

export function SelectedFaces({
  surface,
  index,
  selected = false,
  from,
  color = previewColor
}: {
  surface: Pick<ViewportMeshSurface, 'mesh'> & Partial<Pick<ViewportMeshSurface, 'faces'>>
  index?: number
  selected?: boolean
  from?: ViewportMeshSurface
  color?: string
}): React.JSX.Element {
  const buffer = useMemo(() => {
    const original = from?.mesh.vertices
    const origin = original?.[0] ?? surface.mesh.vertices[0] ?? zero
    const triangles = index === undefined ? surface.faces?.flat() : surface.faces?.[index]
    const indices = (triangles ?? []).flat()
    return {
      origin,
      positions: indices.flatMap((id) => localPoint(surface.mesh.vertices[id], origin)),
      from: original && indices.flatMap((id) => localPoint(original[id], origin))
    }
  }, [from, index, surface])
  const geometry = usePositions(buffer)
  const { x, y, z } = buffer.origin
  return (
    <mesh
      geometry={geometry}
      position={[x, y, z]}
      renderOrder={selected ? 14 : 13}
      raycast={ignoreRaycast}
      frustumCulled={!buffer.from}
    >
      <meshBasicMaterial
        color={color}
        opacity={index === undefined ? 0.3 : selected ? 0.48 : 0.26}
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

const axisColors = { x: '#ff5265', y: '#94dd55', z: '#69a2ff' }

export function AxisGuide({
  guide,
  color = previewColor
}: { guide: MiningAxisGuide; color?: string }): React.JSX.Element {
  const axes = useRef<Group>(null)
  const planeMarker = useRef<Group>(null)
  const viewport = useThree((state) => state.viewport)
  const cameraPosition = useMemo(() => new Vector3(), [])
  const farCorner = useMemo(() => new Vector3(), [])
  const plane = useMemo(() => {
    const [a, b] = guide.directions.map(({ vector }) => vector.clone().multiplyScalar(0.35))
    if (!guide.plane || !a || !b) return { origin: zero, positions: [] }
    const corners = [
      a.clone().add(b),
      b.clone().sub(a),
      a.clone().negate().sub(b),
      a.clone().sub(b)
    ]
    return {
      origin: zero,
      positions: [0, 1, 2, 0, 2, 3].flatMap((index) => corners[index].toArray())
    }
  }, [guide])
  const geometry = usePositions(plane)
  useFrame(({ camera }) => {
    camera.getWorldPosition(cameraPosition)
    farCorner.set(1, 1, 1).unproject(camera)
    // Extend past the visible world in both directions and let the camera clip the lines.
    axes.current?.scale.setScalar(
      cameraPosition.distanceTo(guide.center) + cameraPosition.distanceTo(farCorner)
    )
    planeMarker.current?.scale.setScalar(
      viewport.getCurrentViewport(camera, guide.center).height * 0.28
    )
  })
  return (
    <group position={guide.center} name="Mining transform guide">
      {guide.plane && (
        <group ref={planeMarker}>
          <mesh geometry={geometry} renderOrder={16} raycast={ignoreRaycast}>
            <meshBasicMaterial
              color={color}
              opacity={0.15}
              transparent
              side={DoubleSide}
              forceSinglePass
              depthTest={false}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
        </group>
      )}
      <group ref={axes}>
        {guide.directions.map(({ axis, vector }) => (
          <Lines
            key={axis ?? 'normal'}
            buffer={{
              origin: zero,
              positions: [...vector.clone().negate().toArray(), ...vector.toArray()]
            }}
            color={axis ? axisColors[axis] : color}
            order={17}
            opacity={0.9}
            fog={false}
          />
        ))}
      </group>
    </group>
  )
}
