import { useState } from 'react'
import { IconRotateClockwise } from '@tabler/icons-react'
import { Canvas } from '@react-three/fiber'
import { OrbitControls, Html, Line } from '@react-three/drei'
import { GpsHosts } from './GpsHosts'
import { gpsHostPoint, gpsOffsets } from '../lib/gpsLayout'
import type { GPSRole, GPSRotation, GPSPoint } from '../lib/gpsLayout'
import type { ComputerData } from '../lib/worldState'

const center = { x: 0, y: 0, z: 0 }
/** Same placeholder hosts and constellation links as the world viewport. */
export function GpsLayoutPreview({
  rotation = 0,
  center: origin,
  role: activeRole,
  connectedRoles = [],
  onRotate,
  rotationDisabled = false
}: {
  rotation?: GPSRotation
  center?: GPSPoint
  role?: GPSRole
  connectedRoles?: GPSRole[]
  onRotate?: () => void
  rotationDisabled?: boolean
}): React.JSX.Element {
  const hosts: ComputerData[] = (Object.keys(gpsOffsets) as GPSRole[]).map((role, index) => {
    const position = gpsHostPoint(origin || center, role, rotation)
    return {
      id: index + 1,
      owner_id: 0,
      type: 'gps',
      label: `${position.x}, ${position.y}, ${position.z}`,
      gps_center: center,
      gps_role: role,
      gps_rotation: rotation,
      ...gpsHostPoint(center, role, rotation),
      direction: null,
      online: true,
      last_online: ''
    }
  })
  const [selected, setSelected] = useState(1)
  return (
    <>
      <div
        className="gps-layout-preview"
        role="img"
        aria-label={`Interactive 3D GPS layout rotated ${rotation} degrees, with fixed N, S, E, W ground-plane compass references.`}
      >
        <Canvas
          frameloop="demand"
          dpr={[1, 1.5]}
          camera={{ position: [19, 16, 22], fov: 45, near: 0.1, far: 100 }}
          fallback={<p>Center (0,0,0) · East (+8,0,0) · South (0,0,+8) · Above (0,+8,0)</p>}
        >
          <ambientLight intensity={1} />
          <directionalLight position={[10, 18, 8]} intensity={1} />
          <gridHelper args={[24, 24, '#625e5a', '#393836']} position={[0, -0.55, 0]} />
          {/* Intersect on the ground's block boundary, like the main viewport grid. */}
          <Line
            points={[
              [-12, -0.53, -0.5],
              [12, -0.53, -0.5]
            ]}
            color="#e57878"
            raycast={() => {}}
          />
          <Line
            points={[
              [-0.5, -0.53, -12],
              [-0.5, -0.53, 12]
            ]}
            color="#7899e5"
            raycast={() => {}}
          />
          {(
            [
              ['N', -0.5, -13.5],
              ['S', -0.5, 13.5],
              ['E', 13.5, -0.5],
              ['W', -13.5, -0.5]
            ] as const
          ).map(([direction, x, z]) => (
            <Html key={direction} position={[x, -0.53, z]} center style={{ pointerEvents: 'none' }}>
              <span data-gps-compass={direction} style={{ color: 'var(--fg)', fontWeight: 700 }}>
                {direction}
              </span>
            </Html>
          ))}
          <GpsHosts
            computers={hosts}
            selectedIds={[
              activeRole ? (Object.keys(gpsOffsets) as GPSRole[]).indexOf(activeRole) + 1 : selected
            ]}
            connectedIds={hosts
              .filter((h) => connectedRoles.includes(h.gps_role!))
              .map((h) => h.id)}
            onSelect={setSelected}
            showHostLabels
            showLinks={false}
          />
          <OrbitControls
            makeDefault
            target={[3, 3, 3]}
            enablePan={false}
            minDistance={12}
            maxDistance={45}
            maxPolarAngle={Math.PI / 2.05}
          />
        </Canvas>
        {onRotate && (
          <button
            type="button"
            className="gps-layout-rotate"
            aria-label="Rotate layout"
            title={`Rotate layout · ${rotation}°`}
            disabled={rotationDisabled}
            onClick={onRotate}
          >
            <IconRotateClockwise size={18} aria-hidden="true" />
          </button>
        )}
      </div>
    </>
  )
}
