/* eslint react/no-unknown-property: off -- React Three Fiber scene properties. */
import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import { Color, DoubleSide } from 'three'
import { AXIS_COLORS } from '../lib/compass'
import { useThemeColors } from '../hooks/useTheme'
import { TERRAIN_CHUNK_SIZE } from '../lib/terrainMeshing'
import { selectWebGPUMaterials } from '../lib/viewportRenderer'

export const SEA_LEVEL = 63
export const CHUNK_SIZE = TERRAIN_CHUNK_SIZE
export const VIEW_DISTANCE = CHUNK_SIZE * 48
export function WorldEnvironment({
  backgroundColor,
  fog = 'distance'
}: {
  backgroundColor?: string | null
  fog?: 'distance' | 'haze' | 'none'
}): React.JSX.Element {
  const theme = useThemeColors()
  const background = backgroundColor ?? theme.background
  return (
    <>
      <color attach="background" args={[background]} />
      {fog === 'distance' && (
        <fog attach="fog" args={[background, VIEW_DISTANCE / 3, VIEW_DISTANCE]} />
      )}
      {fog === 'haze' && <fogExp2 attach="fog" args={[background, 1.85 / VIEW_DISTANCE]} />}
    </>
  )
}

const vertexShader = /* glsl */ `
  uniform float fadeDistance;
  varying vec2 gridPosition;
  varying vec2 cameraOffset;

  void main() {
    // Move only the plane's coverage with the camera. Grid coordinates remain
    // relative to the fixed mesh origin (-0.5, sea level, -0.5).
    vec3 localPosition = position.xzy * fadeDistance;
    localPosition.xz += cameraPosition.xz - modelMatrix[3].xz;
    vec4 worldPosition = modelMatrix * vec4(localPosition, 1.0);
    gridPosition = localPosition.xz;
    cameraOffset = worldPosition.xz - cameraPosition.xz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`

const fragmentShader = /* glsl */ `
  uniform float cellSize;
  uniform float sectionSize;
  uniform float fadeDistance;
  uniform float axisWidth;
  uniform vec3 cellColor;
  uniform vec3 sectionColor;
  uniform vec3 xAxisColor;
  uniform vec3 zAxisColor;
  varying vec2 gridPosition;
  varying vec2 cameraOffset;

  float gridLine(float size, float thickness) {
    vec2 coordinates = gridPosition / size;
    vec2 pixelSize = max(fwidth(coordinates), vec2(0.000001));
    vec2 distanceToLine = abs(fract(coordinates - 0.5) - 0.5) / pixelSize;
    return 1.0 - clamp(min(distanceToLine.x, distanceToLine.y) + 1.0 - thickness, 0.0, 1.0);
  }

  void main() {
    float cell = gridLine(cellSize, 0.75);
    float section = gridLine(sectionSize, 1.0);
    vec3 color = mix(cellColor, sectionColor, section);
    float opacity = max(cell * 0.75, section);

    // Axes are masks in this very same plane, not overlaid geometry. Use
    // the same derivative-based width and anti-aliasing as the grid lines.
    vec2 pixelSize = max(fwidth(gridPosition), vec2(0.000001));
    vec2 axisDistance = abs(gridPosition) / pixelSize;
    vec2 axes = 1.0 - clamp(axisDistance + 1.0 - axisWidth, 0.0, 1.0);
    color = mix(color, xAxisColor, axes.y);
    color = mix(color, zAxisColor, axes.x);
    opacity = max(opacity, max(axes.x, axes.y));

    float fade = pow(1.0 - min(length(cameraOffset) / fadeDistance, 1.0), 1.5);
    gl_FragColor = vec4(color, opacity * fade);
    if (gl_FragColor.a <= 0.0) discard;
    #include <colorspace_fragment>
  }
`

export function WorldGrid(): React.JSX.Element {
  const { grid, gridSection } = useThemeColors()
  const webGPU = useThree(selectWebGPUMaterials)
  const uniforms = useMemo(
    () => ({
      cellSize: { value: CHUNK_SIZE },
      sectionSize: { value: CHUNK_SIZE * 4 },
      fadeDistance: { value: VIEW_DISTANCE },
      axisWidth: { value: 1 },
      cellColor: { value: new Color(grid) },
      sectionColor: { value: new Color(gridSection) },
      xAxisColor: { value: new Color(AXIS_COLORS.x) },
      zAxisColor: { value: new Color(AXIS_COLORS.z) }
    }),
    [grid, gridSection]
  )
  const material = useMemo(
    () =>
      webGPU?.gridMaterial(
        uniforms.cellSize.value,
        uniforms.sectionSize.value,
        uniforms.fadeDistance.value,
        uniforms.cellColor.value,
        uniforms.sectionColor.value,
        uniforms.xAxisColor.value,
        uniforms.zAxisColor.value
      ),
    [webGPU, uniforms]
  )
  useEffect(() => () => material?.dispose(), [material])

  return (
    // Integer-centered blocks have chunk edges at 16n - 0.5 on X and Z.
    <mesh position={[-0.5, SEA_LEVEL, -0.5]} frustumCulled={false}>
      <planeGeometry args={[2, 2]} />
      {material ? (
        <primitive attach="material" object={material} />
      ) : (
        <shaderMaterial
          vertexShader={vertexShader}
          fragmentShader={fragmentShader}
          uniforms={uniforms}
          transparent
          depthWrite={false}
          side={DoubleSide}
          toneMapped={false}
        />
      )}
    </mesh>
  )
}
