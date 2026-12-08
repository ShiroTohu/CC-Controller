/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { BufferGeometry, Color, Float32BufferAttribute, MathUtils, ShaderMaterial } from 'three'
import type { Group } from 'three'
import { selectWebGPUMaterials } from '../lib/viewportRenderer'
import { VIEW_DISTANCE } from './WorldGrid'

const cellSize = 16
const tileCells = 64
const tileSize = tileCells * cellSize
const cloudHeight = 192.33
const cloudThickness = 4
const driftSpeed = 0.6 // Blocks per second, toward negative X (west).
const driftPeriod = (tileSize / driftSpeed) * 1000
const tileOffsets = [-tileSize, 0, tileSize]
const daylightColor = new Color('#f8fbff')
const nightColor = new Color('#515b75')
const ignoreRaycast = (): void => {}

const vertexShader = /* glsl */ `
  attribute float cloudShade;
  varying float shade;
  varying vec3 cameraOffset;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    cameraOffset = worldPosition.xyz - cameraPosition;
    shade = cloudShade;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`

const fragmentShader = /* glsl */ `
  uniform vec3 cloudColor;
  uniform float opacity;
  uniform float distanceLimit;
  varying float shade;
  varying vec3 cameraOffset;

  void main() {
    float fade = 1.0 - smoothstep(distanceLimit * 0.5, distanceLimit, length(cameraOffset));
    if (fade <= 0.0) discard;
    gl_FragColor = vec4(cloudColor * shade, opacity * fade);
    #include <colorspace_fragment>
  }
`

/** Periodic value noise gives the grid an original, repeatable pattern. */
function cloudNoise(spacing: number, seed: number): (x: number, z: number) => number {
  const side = tileCells / spacing
  const values = Float32Array.from({ length: side * side }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 0x100000000
  })
  const at = (x: number, z: number): number => values[(z % side) * side + (x % side)]
  return (x: number, z: number): number => {
    const column = Math.floor(x / spacing)
    const row = Math.floor(z / spacing)
    const u = MathUtils.smoothstep(x / spacing - column, 0, 1)
    const v = MathUtils.smoothstep(z / spacing - row, 0, 1)
    return MathUtils.lerp(
      MathUtils.lerp(at(column, row), at(column + 1, row), u),
      MathUtils.lerp(at(column, row + 1), at(column + 1, row + 1), u),
      v
    )
  }
}

function cloudTile(): BufferGeometry {
  const broad = cloudNoise(8, 5013)
  const detail = cloudNoise(4, 9071)
  const occupied = new Uint8Array(tileCells * tileCells)
  for (let z = 0; z < tileCells; z++) {
    for (let x = 0; x < tileCells; x++) {
      occupied[z * tileCells + x] = Number(broad(x, z) * 0.72 + detail(x, z) * 0.28 > 0.54)
    }
  }
  const contains = (x: number, z: number): boolean =>
    occupied[MathUtils.euclideanModulo(z, tileCells) * tileCells + MathUtils.euclideanModulo(x, tileCells)] === 1
  const positions: number[] = []
  const shades: number[] = []
  const indices: number[] = []
  const face = (shade: number, corners: number[]): void => {
    const first = shades.length
    positions.push(...corners)
    shades.push(shade, shade, shade, shade)
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3)
  }
  const h = cloudThickness
  for (let z = 0; z < tileCells; z++) {
    for (let x = 0; x < tileCells; x++) {
      if (!contains(x, z)) continue
      const west = x * cellSize
      const east = west + cellSize
      const north = z * cellSize
      const south = north + cellSize
      face(1, [west, h, north, west, h, south, east, h, south, east, h, north])
      face(0.77, [west, 0, north, east, 0, north, east, 0, south, west, 0, south])
      // Only exposed walls; neighbors at tile seams belong to the periodic pattern.
      if (!contains(x - 1, z)) face(0.84, [west, 0, north, west, 0, south, west, h, south, west, h, north])
      if (!contains(x + 1, z)) face(0.84, [east, 0, south, east, 0, north, east, h, north, east, h, south])
      if (!contains(x, z - 1)) face(0.9, [east, 0, north, west, 0, north, west, h, north, east, h, north])
      if (!contains(x, z + 1)) face(0.9, [west, 0, south, east, 0, south, east, h, south, west, h, south])
    }
  }
  return new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(positions, 3))
    .setAttribute('cloudShade', new Float32BufferAttribute(shades, 1))
    .setIndex(indices)
}

export function ViewportClouds({ daylight }: { daylight: number }): React.JSX.Element {
  const field = useRef<Group>(null)
  const webGPU = useThree(selectWebGPUMaterials)
  const geometry = useMemo(cloudTile, [])
  const clouds = useMemo(() => {
    const color = new Color()
    if (webGPU) return webGPU.cloudMaterial(color, VIEW_DISTANCE)
    const opacity = { value: 0 }
    const material = new ShaderMaterial({
      uniforms: {
        cloudColor: { value: color },
        opacity,
        distanceLimit: { value: VIEW_DISTANCE }
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      toneMapped: false
    })
    return { material, color, opacity }
  }, [webGPU])
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => clouds.material.dispose(), [clouds])
  useLayoutEffect(() => {
    clouds.color.copy(nightColor).lerp(daylightColor, daylight)
    clouds.opacity.value = MathUtils.lerp(0.38, 0.8, daylight)
  }, [clouds, daylight])

  useFrame(({ camera }) => {
    const drift = -((Date.now() % driftPeriod) / 1000) * driftSpeed
    // Recenter only the set of tiles: every tile is an identical world-space
    // repeat, so a wrap or a camera jump preserves the field at the boundary.
    field.current?.position.set(
      Math.floor((camera.position.x - drift) / tileSize) * tileSize + drift,
      cloudHeight,
      Math.floor(camera.position.z / tileSize) * tileSize
    )
  })
  return (
    <group ref={field} name="Viewport clouds" position-y={cloudHeight}>
      {tileOffsets.flatMap((x) =>
        tileOffsets.map((z) => (
          <mesh
            key={`${x}:${z}`}
            position={[x, 0, z]}
            geometry={geometry}
            material={clouds.material}
            raycast={ignoreRaycast}
            dispose={null}
          />
        ))
      )}
    </group>
  )
}
