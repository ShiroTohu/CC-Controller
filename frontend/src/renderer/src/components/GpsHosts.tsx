import { useMemo } from 'react'
import { Edges, Html, Line } from '@react-three/drei'
import type { ComputerData } from '../lib/worldState'
import { deviceName, GPS_GROUP_NAME } from '../lib/devicePresentation'
import { gpsPreviewLinks } from '../lib/gpsPreview'

export function GpsHosts({
  computers,
  selectedIds,
  onSelect,
  showHostLabels = false,
  connectedIds,
  showLinks = true
}: {
  computers: ComputerData[]
  selectedIds: number[]
  onSelect: (id: number) => void
  showHostLabels?: boolean
  connectedIds?: number[]
  showLinks?: boolean
}): React.JSX.Element {
  const links = useMemo(() => gpsPreviewLinks(computers), [computers])
  return (
    <group name="gps-host-preview">
      {showLinks && links.map(([a, b]) => (
        <Line
          key={`${a.id}:${b.id}`}
          userData={{ gpsGroupLink: true }}
          points={[
            [a.x, a.y, a.z],
            [b.x, b.y, b.z]
          ]}
          color="#d35f5f"
          lineWidth={2}
          raycast={() => {}}
        />
      ))}
      {computers
        .filter((row) => row.type === 'gps')
        .map((row) => (
          <mesh
            key={row.id}
            position={[row.x, row.y, row.z]}
            userData={{ gpsHostId: row.id }}
            onClick={(event) => {
              event.stopPropagation()
              onSelect(row.id)
            }}
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial
              color={connectedIds?.includes(row.id) ? '#87a987' : '#d35f5f'}
              transparent
              opacity={row.online ? 0.5 : 0.22}
            />
            <Edges
              color={
                selectedIds.includes(row.id)
                  ? '#fff'
                  : connectedIds?.includes(row.id)
                    ? '#87a987'
                    : '#d35f5f'
              }
            />
            {(showHostLabels || row.gps_role === 'center') && (
              <Html
                position={[0, 0.85, 0]}
                center
                style={{
                  pointerEvents: 'none',
                  color: '#fff',
                  fontSize: 11,
                  whiteSpace: 'nowrap',
                  textShadow: '0 1px 3px #000'
                }}
              >
                <span data-gps-host-label={row.id}>
                  {showHostLabels ? deviceName(row) : GPS_GROUP_NAME}
                </span>
              </Html>
            )}
          </mesh>
        ))}
    </group>
  )
}
