import { useContext, useMemo, useRef, useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { IconTerminal2 } from '@tabler/icons-react'
import { Html } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { Box3, Vector3, WebGPUCoordinateSystem } from 'three'
import type { Group } from 'three'
import type { OrbitControls } from 'three-stdlib'
import { TURTLE_LABEL_HEIGHT, Turtle } from './Turtle'
import { cameraViewHeight } from '../lib/cameraNavigation'
import type { NavigationCamera } from '../lib/cameraNavigation'
import type { SelectionModifiers } from '../lib/deviceSelection'
import { clusterTurtles } from '../lib/turtleClusters'
import type { TurtleCluster } from '../lib/turtleClusters'
import type { ComputerData } from '../lib/worldState'
import { FullscreenViewportContext } from '../hooks/useViewportFullscreen'
import '../assets/viewport-turtles.css'

function clusterPosition({ x, y }: TurtleCluster): string {
  return `translate(${Math.round(x)}px, ${Math.round(y)}px)`
}

function ClusterBadge({
  members,
  live,
  fullscreenViewport,
  onSelect,
  onFrame
}: {
  members: ComputerData[]
  live: boolean
  fullscreenViewport?: HTMLElement
  onSelect: (id: number) => void
  onFrame: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const online = members.filter((row) => live && row.online).length
  const label = `${members.length} turtles · ${online} online`
  const frame = (): void => {
    setOpen(false)
    onFrame()
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="viewport-turtle-cluster"
          title={label}
          aria-label={label}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => {
            event.stopPropagation()
            frame()
          }}
        >
          <IconTerminal2 size={18} stroke={1.5} aria-hidden="true" />
          {members.length}
        </button>
      </Popover.Trigger>
      <Popover.Portal container={fullscreenViewport}>
        <Popover.Content
          className="viewport-turtle-cluster-list"
          aria-label="Turtle group"
          sideOffset={6}
          collisionPadding={8}
        >
          <header>{label}</header>
          <div className="viewport-turtle-cluster-members">
            {members.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => {
                  setOpen(false)
                  onSelect(row.id)
                }}
              >
                <span>{row.label || `Turtle ${row.id}`}</span>
                <small>{live && row.online ? 'Online' : 'Offline'}</small>
              </button>
            ))}
          </div>
          <button type="button" onClick={frame}>
            Frame group
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function ViewportTurtles({
  turtles,
  live,
  selectedIds,
  onSelect,
  onFocus,
  onFrame,
  interactive,
  tickSpeed,
  renderedPositions,
  shadows,
  onShadowChange
}: {
  turtles: ComputerData[]
  live: boolean
  selectedIds: number[]
  onSelect: (id: number, modifiers?: SelectionModifiers) => void
  onFocus: (computer: ComputerData) => void
  onFrame: (bounds: Box3) => void
  interactive: boolean
  tickSpeed: number
  renderedPositions: Map<number, Vector3>
  shadows: boolean
  onShadowChange: () => void
}): React.JSX.Element {
  const fullscreenViewport = useContext(FullscreenViewportContext)
  const [clusters, setClusters] = useState<TurtleCluster[]>([])
  const previous = useRef<TurtleCluster[]>([])
  const badges = useRef(new Map<number, HTMLDivElement>())
  const overlay = useRef<Group>(null)
  const point = useRef(new Vector3())
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])
  const unselected = useMemo(
    () => turtles.filter(({ id }) => !selected.has(id)),
    [selected, turtles]
  )
  const unselectedById = useMemo(() => new Map(unselected.map((row) => [row.id, row])), [unselected])

  useFrame(({ camera, controls, size }) => {
    const orbit = controls as OrbitControls | null
    let next: TurtleCluster[] = []
    const minViewHeight = previous.current.length ? 160 : 180
    if (
      interactive &&
      unselected.length > 1 &&
      orbit &&
      size.width > 0 &&
      size.height > 0 &&
      cameraViewHeight(camera as NavigationCamera, orbit.target) >= minViewHeight
    ) {
      // Drei hides HTML anchored behind the camera, even for a fullscreen layer.
      overlay.current?.position.copy(orbit.target)
      camera.updateMatrixWorld()
      const nearDepth = camera.coordinateSystem === WebGPUCoordinateSystem ? 0 : -1
      const projected = unselected.flatMap(({ id }) => {
        const position = renderedPositions.get(id)
        if (!position) return []
        const { x, y, z } = point.current
          .copy(position)
          .setY(position.y + TURTLE_LABEL_HEIGHT)
          .project(camera)
        if (
          Math.abs(x) > 1 ||
          Math.abs(y) > 1 ||
          z < nearDepth ||
          z > 1 ||
          !Number.isFinite(x + y + z)
        )
          return []
        return [{ id, x: ((1 + x) * size.width) / 2, y: ((1 - y) * size.height) / 2 }]
      })
      next = clusterTurtles(projected, previous.current)
    }
    // Reposition badges imperatively while orbiting. React only needs to update
    // when the list of members changes.
    for (const cluster of next) {
      const badge = badges.current.get(cluster.ids[0])
      const transform = clusterPosition(cluster)
      if (badge && badge.style.transform !== transform) badge.style.transform = transform
    }
    const old = previous.current
    if (
      old.length !== next.length ||
      next.some(({ ids }, i) =>
        ids.length !== old[i].ids.length || ids.some((id, j) => id !== old[i].ids[j])
      )
    ) setClusters(next)
    previous.current = next
  })

  const groups = interactive
    ? clusters.flatMap((cluster) => {
        const members = cluster.ids.flatMap((id) => unselectedById.get(id) ?? [])
        return members.length > 1 ? [{ cluster, members }] : []
      })
    : []
  const groupedIds = new Set(groups.flatMap(({ members }) => members.map(({ id }) => id)))
  return (
    <>
      {turtles.map((computer) => (
        <Turtle
          key={computer.id}
          computer={computer}
          live={live}
          selected={selected.has(computer.id)}
          interactive={interactive}
          showLabel={!groupedIds.has(computer.id)}
          tickSpeed={tickSpeed}
          renderedPositions={renderedPositions}
          shadows={shadows}
          onShadowChange={onShadowChange}
          onSelect={(modifiers) => onSelect(computer.id, modifiers)}
          onFocus={() => onFocus(computer)}
        />
      ))}
      <group ref={overlay}>
        {groups.length > 0 && (
          <Html
            fullscreen
            calculatePosition={(_object, _camera, size) => [size.width / 2, size.height / 2]}
            zIndexRange={[3, 2]}
            style={{ pointerEvents: 'none' }}
          >
            {groups.map(({ cluster, members }) => (
              <div
                key={cluster.ids[0]}
                className="viewport-turtle-cluster-anchor"
                style={{ transform: clusterPosition(cluster) }}
                ref={(node) => {
                  if (node) badges.current.set(cluster.ids[0], node)
                  else badges.current.delete(cluster.ids[0])
                }}
              >
                <ClusterBadge
                  members={members}
                  live={live}
                  fullscreenViewport={fullscreenViewport}
                  onSelect={onSelect}
                  onFrame={() => {
                    const bounds = new Box3()
                    for (const { id } of members) {
                      const position = renderedPositions.get(id)
                      if (position) bounds.expandByPoint(position)
                    }
                    if (!bounds.isEmpty()) onFrame(bounds.expandByScalar(0.5))
                  }}
                />
              </div>
            ))}
          </Html>
        )}
      </group>
    </>
  )
}
