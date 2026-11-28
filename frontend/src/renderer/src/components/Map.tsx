import { useEffect, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { TerrainBlocks } from './Block'
import { BlockHover } from './BlockHover'
import { WorldGrid, SEA_LEVEL, VIEW_DISTANCE, SCENE_BACKGROUND } from './WorldGrid'
import { Turtle } from './Turtle'
import { DeviceExplorer } from './DeviceExplorer'
import { TurtleLogPanel } from './TurtleLogPanel'
import { ResizableWorldLayout } from './ResizableWorldLayout'
import { ViewportStatisticsFooter, ViewportStatisticsSampler } from './ViewportStatistics'
import { CompassCamera } from './ViewportCompass'
import { ViewportToolbar } from './ViewportToolbar'
import { ViewportOrientation } from './ViewportOrientation'
import { useWorldStream } from '../hooks/useWorldStream'
import type { ComputerData, WorldState } from '../lib/worldState'
import type { Account } from '../lib/api'
import { createCompassTransition } from '../lib/compass'
import type { CompassDirection } from '../lib/compass'
import { createTurtleFocus, TURTLE_FOCUS_SECONDS } from '../lib/cameraFocus'

export function WorldCamera({
  world,
  focus,
  view
}: {
  world: WorldState
  focus: { x: number; y: number; z: number; request: number } | null
  view: { direction: CompassDirection } | null
}): React.JSX.Element {
  const controls = useRef<OrbitControlsImpl>(null)
  const transition = useRef<{
    advance: (progress: number) => void
    elapsed: number
    duration: number
  } | null>(null)
  const framed = useRef(false)
  const lastFocus = useRef(focus)
  const camera = useThree((state) => state.camera)

  useEffect(() => {
    if (!world.ready || !controls.current || (framed.current && lastFocus.current === focus)) return
    const target = focus ||
      world.computers.find((row) => row.type === 'turtle') ||
      world.blocks[0] || { x: 0, y: SEA_LEVEL, z: 0 }
    if (focus) {
      transition.current = {
        advance: createTurtleFocus(camera, controls.current, focus),
        elapsed: 0,
        duration: TURTLE_FOCUS_SECONDS
      }
    } else {
      transition.current = null
      controls.current.target.set(target.x, target.y, target.z)
      camera.position.set(target.x + 50, target.y + 50, target.z + 50)
      controls.current.update()
    }
    framed.current = true
    lastFocus.current = focus
    // Frame once per initial snapshot or explicit Focus request, never on movement.
  }, [world.ready, world.computers, world.blocks, focus, camera])

  useEffect(() => {
    if (view && controls.current) {
      transition.current = {
        advance: createCompassTransition(camera, controls.current, view.direction),
        elapsed: 0,
        duration: 0.45
      }
    }
  }, [view, camera])

  useFrame((_, delta) => {
    const active = transition.current
    if (!active) return
    active.elapsed += delta
    active.advance(active.elapsed / active.duration)
    if (active.elapsed >= active.duration) transition.current = null
  })

  return (
    <OrbitControls
      ref={controls}
      onStart={() => {
        transition.current = null
      }}
      enablePan
      enableZoom
      enableRotate
      maxDistance={VIEW_DISTANCE * 0.75}
    />
  )
}

function Map({
  worldId,
  dimension,
  compassXYZ,
  onAccount,
  accountOpen,
  controlUserId,
  sharedControl,
  worlds,
  onWorldChange
}: {
  worldId: number
  dimension: string
  compassXYZ: boolean
  onAccount: () => void
  accountOpen: boolean
  controlUserId: number
  sharedControl: boolean
  worlds: Account['worlds']
  onWorldChange: (id: number) => void
}): React.JSX.Element {
  const compass = useRef<SVGSVGElement>(null)
  const blockTooltip = useRef<HTMLDivElement>(null)
  const [statistics, setStatistics] = useState({ blocks: 0, turtles: 0, vertices: 0 })
  const [view, setView] = useState<{ direction: CompassDirection } | null>(null)
  const world = useWorldStream(worldId, dimension)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [focus, setFocus] = useState<{ x: number; y: number; z: number; request: number } | null>(
    null
  )
  const turtles = world.computers.filter((row) => row.type === 'turtle')
  const focusTurtle = (computer: ComputerData) => {
    setSelectedId(computer.id)
    setFocus({ x: computer.x, y: computer.y, z: computer.z, request: Date.now() })
  }

  return (
    <ResizableWorldLayout>
      <div className="world-viewport">
        <Canvas
          camera={{
            position: [50, SEA_LEVEL + 50, 50],
            fov: 75,
            near: 0.1,
            far: VIEW_DISTANCE * 2
          }}
        >
          <color attach="background" args={[SCENE_BACKGROUND]} />
          <fog attach="fog" args={[SCENE_BACKGROUND, VIEW_DISTANCE / 3, VIEW_DISTANCE]} />
          <ambientLight intensity={0.7} />
          <directionalLight position={[10, 100, 5]} intensity={1} />
          <WorldGrid />
          <TerrainBlocks blocks={world.blocks} />
          <BlockHover blocks={world.blocks} computers={world.computers} tooltip={blockTooltip} />
          {turtles.map((computer) => (
            <Turtle
              key={computer.id}
              computer={computer}
              live={world.status === 'live'}
              selected={selectedId === computer.id}
              onSelect={() => setSelectedId(computer.id)}
              onFocus={() => focusTurtle(computer)}
            />
          ))}
          <WorldCamera world={world} focus={focus} view={view} />
          <CompassCamera compass={compass} />
          <ViewportStatisticsSampler onChange={setStatistics} />
        </Canvas>
        <div ref={blockTooltip} className="block-tooltip" role="tooltip" hidden />
        <ViewportToolbar />
        <ViewportOrientation
          onSelectTurtle={(computer) => {
            setSelectedId(computer.id)
            focusTurtle(computer)
            document.getElementById('device-explorer')?.focus()
          }}
          computers={world.computers}
          status={world.status}
          compass={compass}
          xyz={compassXYZ}
          onView={(direction) => setView({ direction })}
        />
      </div>
      <DeviceExplorer
        computers={world.computers}
        status={world.status}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onFocus={focusTurtle}
        onAccount={onAccount}
        accountOpen={accountOpen}
        canControl={(computer) => computer.owner_id === controlUserId || sharedControl}
        worldId={worldId}
        dimension={dimension}
        worlds={worlds}
        onWorldChange={onWorldChange}
      />
      <TurtleLogPanel
        logs={world.logs}
        computers={world.computers}
        selectedId={selectedId}
        onSelect={setSelectedId}
      />
      <ViewportStatisticsFooter statistics={statistics} />
    </ResizableWorldLayout>
  )
}

export default Map
