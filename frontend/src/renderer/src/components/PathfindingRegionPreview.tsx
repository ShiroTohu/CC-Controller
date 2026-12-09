import { useMemo } from 'react'
import type { CSSProperties } from 'react'
import { draftCubeBoundsError } from '../lib/mineSelection'
import { mergeMiningRuns, miningShapeBounds } from '../lib/miningGeometry'
import type { MiningRun, MiningShape } from '../lib/miningGeometry'
import { deviceName } from '../lib/devicePresentation'
import { PATHFINDING_COLOR } from '../lib/viewportMode'
import type { ComputerData } from '../lib/worldState'

const width = 240
const height = 150
const inset = 14

export function PathfindingRegionPreview({
  shapes,
  runs,
  selectedId,
  turtle,
  summary,
  onSelect
}: {
  shapes: readonly Pick<MiningShape, 'id' | 'geometry'>[]
  runs?: readonly MiningRun[]
  selectedId?: string | null
  turtle?: ComputerData
  summary: string
  onSelect?: (id: string) => void
}): React.JSX.Element {
  const footprints = useMemo(
    () =>
      shapes.flatMap(({ id, geometry }, index) => {
        if (geometry.kind === 'box' && draftCubeBoundsError(geometry)) return []
        const bounds = miningShapeBounds(geometry)
        if (!bounds || bounds.lower.x >= bounds.upper.x || bounds.lower.z >= bounds.upper.z)
          return []
        return [
          {
            id,
            bounds,
            kind: geometry.kind,
            number: index + 1,
            label: `${geometry.kind === 'box' ? 'Cube' : 'Shape'} ${index + 1}`
          }
        ]
      }),
    [shapes]
  )
  // Flatten runs onto X/Z without expanding large volumes into individual blocks.
  const mask = useMemo(
    () => mergeMiningRuns(runs?.map(({ min_x, max_x, z }) => ({ min_x, max_x, y: 0, z })) ?? []),
    [runs]
  )
  const map = useMemo(() => {
    let minX = Infinity
    let minZ = Infinity
    let maxX = -Infinity
    let maxZ = -Infinity
    for (const { bounds } of footprints) {
      const { lower, upper } = bounds
      minX = Math.min(minX, lower.x)
      minZ = Math.min(minZ, lower.z)
      maxX = Math.max(maxX, upper.x)
      maxZ = Math.max(maxZ, upper.z)
    }
    for (const { min_x, max_x, z } of mask) {
      minX = Math.min(minX, min_x)
      minZ = Math.min(minZ, z)
      maxX = Math.max(maxX, max_x + 1)
      maxZ = Math.max(maxZ, z + 1)
    }
    if (!Number.isFinite(minX)) return null
    const middleX = (minX + maxX) / 2
    const middleZ = (minZ + maxZ) / 2
    const scale = Math.min(
      (width - 2 * inset) / (maxX - minX),
      (height - 2 * inset) / (maxZ - minZ)
    )
    const x = (world: number): number => width / 2 + (world - middleX) * scale
    const z = (world: number): number => height / 2 + (world - middleZ) * scale
    const maskPath = mask
      .map(
        ({ min_x, max_x, z: row }) =>
          `M${x(min_x)} ${z(row)}h${(max_x - min_x + 1) * scale}v${scale}H${x(min_x)}Z`
      )
      .join('')
    return { x, z, maskPath }
  }, [footprints, mask])
  const turtleX = map && turtle?.online ? map.x(turtle.x + 0.5) : -1
  const turtleZ = map && turtle?.online ? map.z(turtle.z + 0.5) : -1

  return (
    <section className="mining-focus-progress" aria-label="Region preview">
      <div className="mining-focus-progress-label">
        <strong>Region preview</strong>
        {summary && <small>{summary}</small>}
      </div>
      {map ? (
        <div
          className="pathfinding-preview-map"
          role="group"
          aria-label="Top-down region preview"
          style={{ '--region-preview-color': PATHFINDING_COLOR } as CSSProperties}
        >
          <svg
            className="pathfinding-preview-mask"
            viewBox={`0 0 ${width} ${height}`}
            aria-hidden="true"
          >
            <path d={map.maskPath} />
          </svg>
          <small className="pathfinding-preview-north" aria-hidden="true">
            ↑ N · X/Z
          </small>
          {footprints.map(({ id, bounds: { lower, upper }, kind, label, number }) => {
            const style: CSSProperties = {
              left: `${(map.x(lower.x) / width) * 100}%`,
              top: `${(map.z(lower.z) / height) * 100}%`,
              width: `${((map.x(upper.x) - map.x(lower.x)) / width) * 100}%`,
              height: `${((map.z(upper.z) - map.z(lower.z)) / height) * 100}%`
            }
            return onSelect ? (
              <button
                type="button"
                className="pathfinding-preview-shape"
                style={style}
                key={id}
                data-geometry={kind}
                aria-pressed={id === selectedId}
                aria-label={`Select ${label.toLowerCase()}`}
                title={kind === 'box' ? label : `${label} bounds`}
                onClick={() => onSelect(id)}
              >
                {number}
              </button>
            ) : (
              <span
                className="pathfinding-preview-shape"
                key={id}
                data-geometry={kind}
                style={style}
                aria-hidden="true"
              />
            )
          })}
          {turtle && turtleX >= 0 && turtleX <= width && turtleZ >= 0 && turtleZ <= height && (
            <span
              className="pathfinding-preview-turtle"
              title={deviceName(turtle)}
              style={{ left: `${(turtleX / width) * 100}%`, top: `${(turtleZ / height) * 100}%` }}
            >
              #{turtle.id}
            </span>
          )}
        </div>
      ) : (
        <small>Add a cube or select an enclosed gap to preview the region.</small>
      )}
    </section>
  )
}
