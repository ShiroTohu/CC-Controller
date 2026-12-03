import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Box3, OrthographicCamera, Vector3 } from 'three'
import type { PerspectiveCamera } from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, useProgress } from '@react-three/drei'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { TerrainBlocks } from './Block'
import { BlockHover } from './BlockHover'
import { WorldGrid, SEA_LEVEL, VIEW_DISTANCE } from './WorldGrid'
import { ViewportLighting } from './ViewportLighting'
import { ViewportAppearanceContext, useViewportAppearance } from '../hooks/useViewportAppearance'
import { daylightAt, skyPreviewHours, viewportLightTime } from '../lib/viewportAppearance'
import { Turtle } from './Turtle'
import { DeviceExplorer } from './DeviceExplorer'
import { TurtleLogPanel } from './TurtleLogPanel'
import { ResizableWorldLayout } from './ResizableWorldLayout'
import { ViewportStatisticsFooter, ViewportStatisticsSampler } from './ViewportStatistics'
import { CompassCamera } from './ViewportCompass'
import { ViewportToolbar } from './ViewportToolbar'
import { ViewportOrientation } from './ViewportOrientation'
import { useWorldStream } from '../hooks/useWorldStream'
import { sectionAt, sectionKey } from '../lib/terrainChunks'
import type { Section } from '../lib/terrainChunks'
import type { ComputerData, WorldState } from '../lib/worldState'
import type { Account } from '../lib/api'
import { createCompassTransition } from '../lib/compass'
import type { CompassDirection } from '../lib/compass'
import { createTurtleFocus, TURTLE_FOCUS_SECONDS } from '../lib/cameraFocus'
import { WorkspaceEditor } from './WorkspaceEditor'
import type { WorkspaceProps } from '../lib/workspace'
import { ViewportLoading } from './ViewportLoading'
import { TurtleFileTree } from './TurtleFileTree'
import { useTurtleFile } from '../hooks/useTurtleFile'
import { useDeviceSelection } from '../hooks/useDeviceSelection'
import {
  panCamera,
  dollyCamera,
  frameCamera,
  orbitCamera,
  restoreCameraPose,
  stopCameraInertia,
  toggleCameraProjection,
  zoomCamera
} from '../lib/cameraNavigation'
import type { CameraNavigationRequest, NavigationCamera } from '../lib/cameraNavigation'
import { blenderMouseNavigation } from '../lib/blenderMouseNavigation'

const NO_MOUSE_ACTIONS = {}

export function WorldCamera({
  world,
  focus,
  view,
  navigation,
  onProjectionChange,
  selectedIds = [],
  active = true,
  onTerrainSection
}: {
  world: WorldState & { terrainAnchor?: Section | null }
  focus: { x: number; y: number; z: number; request: number } | null
  view: { direction: CompassDirection; toggleOpposite?: boolean } | null
  navigation?: RefObject<((request: CameraNavigationRequest) => void) | null>
  onProjectionChange?: (orthographic: boolean) => void
  selectedIds?: number[]
  active?: boolean
  onTerrainSection?: (section: Section) => void
}): React.JSX.Element {
  const controls = useRef<OrbitControlsImpl>(null)
  const transition = useRef<{
    advance: (progress: number) => void
    elapsed: number
    duration: number
  } | null>(null)
  const framed = useRef(false)
  const lastTerrainSection = useRef<string | null>(null)
  const lastFocus = useRef(focus)
  const camera = useThree((state) => state.camera)
  const perspective = useRef(camera as PerspectiveCamera)
  const get = useThree((state) => state.get)
  const set = useThree((state) => state.set)
  const size = useThree((state) => state.size)
  const lastView = useRef<typeof view>(null)
  const canvas = useThree((state) => state.gl.domElement)
  const execute = useRef<(request: CameraNavigationRequest) => void>(() => {})

  useEffect(() => {
    const handle = (request: CameraNavigationRequest): void => {
      const orbit = controls.current
      if (!orbit) return
      let current = get().camera as NavigationCamera
      if (['begin', 'projection', 'axis', 'frame', 'restore', 'look'].includes(request.type)) {
        transition.current = null
        stopCameraInertia(current, orbit)
      }
      if (request.type === 'zoom') zoomCamera(current, orbit, request.dy)
      if (request.type === 'pan')
        panCamera(current, orbit, request.dx, request.dy, get().size.height)
      if (request.type === 'orbit') orbitCamera(current, orbit, request.yaw, request.pitch)
      if (request.type === 'look') {
        const distance = Math.max(1, current.position.distanceTo(orbit.target))
        const direction = new Vector3(...request.direction).normalize()
        orbit.target.copy(current.position).addScaledVector(direction, distance)
        current.up.set(0, 1, 0)
        orbit.update()
      }
      if (
        request.type === 'projection' ||
        (request.type === 'axis' && !(current instanceof OrthographicCamera)) ||
        (request.type === 'dolly' && current instanceof OrthographicCamera)
      ) {
        const { width, height } = get().size
        const next = toggleCameraProjection(
          current,
          perspective.current,
          orbit,
          width / Math.max(height, 1)
        )
        set({ camera: next })
        current = next
        onProjectionChange?.(next instanceof OrthographicCamera)
      }
      if (request.type === 'dolly') dollyCamera(current, orbit, request.dy)
      if (request.type === 'axis') {
        transition.current = {
          advance: createCompassTransition(current, orbit, request.direction, false),
          elapsed: 0,
          duration: 0.45
        }
      }
      if (request.type === 'frame') {
        const bounds = new Box3(),
          point = new Vector3()
        const rows = request.selected
          ? world.computers.filter((row) => selectedIds.includes(row.id))
          : [...world.computers, ...world.blocks]
        for (const row of rows) bounds.expandByPoint(point.set(row.x, row.y, row.z))
        if (!bounds.isEmpty()) frameCamera(current, orbit, bounds.expandByScalar(0.5))
      }
      if (request.type === 'restore') {
        restoreCameraPose(request.pose, orbit)
        set({ camera: request.pose.camera })
        onProjectionChange?.(request.pose.camera instanceof OrthographicCamera)
      }
      get().invalidate()
    }
    execute.current = handle
    if (navigation) navigation.current = handle
    return () => {
      if (navigation) navigation.current = null
    }
  }, [navigation, get, set, onProjectionChange, world.computers, world.blocks, selectedIds])

  useEffect(() => {
    if (!active) return
    return blenderMouseNavigation(
      canvas,
      () => ({ camera: get().camera as NavigationCamera, controls: controls.current }),
      (request) => execute.current(request)
    )
  }, [active, canvas, get])

  useEffect(() => {
    if (camera instanceof OrthographicCamera && size.width > 0 && size.height > 0) {
      const half = (camera.top - camera.bottom) / 2
      camera.left = (-half * size.width) / Math.max(size.height, 1)
      camera.right = -camera.left
      camera.updateProjectionMatrix()
    }
  }, [camera, size.width, size.height])

  useEffect(() => {
    if (!world.ready || !controls.current || (framed.current && lastFocus.current === focus)) return
    const target = focus ||
      world.computers.find((row) => row.type === 'turtle') ||
      world.blocks[0] || world.terrainAnchor || { x: 0, y: SEA_LEVEL, z: 0 }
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
  }, [world.ready, world.computers, world.blocks, world.terrainAnchor, focus, camera])

  useEffect(() => {
    if (view && view !== lastView.current && controls.current) {
      lastView.current = view
      transition.current = {
        advance: createCompassTransition(
          camera,
          controls.current,
          view.direction,
          view.toggleOpposite
        ),
        elapsed: 0,
        duration: 0.45
      }
    }
  }, [view, camera])

  useFrame((_, delta) => {
    const moving = transition.current
    if (moving) {
      moving.elapsed += delta
      moving.advance(moving.elapsed / moving.duration)
      if (moving.elapsed >= moving.duration) transition.current = null
    }
    if (!active) lastTerrainSection.current = null
    if (active && framed.current && controls.current && onTerrainSection) {
      const section = sectionAt(controls.current.target)
      const key = sectionKey(section)
      if (key !== lastTerrainSection.current) {
        lastTerrainSection.current = key
        onTerrainSection(section)
      }
    }
  })

  return (
    <OrbitControls
      makeDefault
      ref={controls}
      camera={perspective.current}
      mouseButtons={NO_MOUSE_ACTIONS}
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
  accountUsername,
  onLogout,
  onRestoreWorld,
  onCompassXYZChange,
  sharedControl,
  worlds,
  onWorldChange,
  workspaceView = 'viewport',
  onWorkspaceViewChange,
  codeDraft = '',
  onCodeDraftChange
}: {
  worldId: number
  dimension: string
  compassXYZ: boolean
  onAccount: () => void
  accountOpen: boolean
  controlUserId: number
  accountUsername?: string
  onLogout?: () => void
  onRestoreWorld?: (worldId: number, dimension: string) => Promise<void> | void
  onCompassXYZChange?: (value: boolean) => void
  sharedControl: boolean
  worlds: Account['worlds']
  onWorldChange: (id: number) => void
} & WorkspaceProps): React.JSX.Element {
  const compass = useRef<SVGSVGElement>(null)
  const blockTooltip = useRef<HTMLDivElement>(null)
  const [statistics, setStatistics] = useState({ blocks: 0, turtles: 0, vertices: 0 })
  const [editorLoading, setEditorLoading] = useState(false)
  const [orthographic, setOrthographic] = useState(false)
  const navigation = useRef<((request: CameraNavigationRequest) => void) | null>(null)
  const navigate = useCallback(
    (request: CameraNavigationRequest) => navigation.current?.(request),
    []
  )
  const assetsLoading = useProgress((state) => state.active)
  const [view, setView] = useState<{
    direction: CompassDirection
    toggleOpposite?: boolean
  } | null>(null)
  const [terrainSection, setTerrainSection] = useState<Section | null>(null)
  const world = useWorldStream(worldId, dimension, terrainSection)
  const appearance = useViewportAppearance(window.location.origin, controlUserId, worldId)
  const [liveGameTime, setLiveGameTime] = useState<number | null>(null)
  const lightingTime = viewportLightTime(
    appearance.settings,
    world.status === 'live' ? liveGameTime : null
  )
  const previewTime = appearance.skyPreview ? skyPreviewHours[appearance.skyPreview.phase] : null
  const lookAtSky = useCallback(() => {
    const { sun } = daylightAt(lightingTime)
    const side = sun[1] < 0 ? -1 : 1
    navigate({
      type: 'look',
      direction: [sun[0] * side, Math.max(0.04, sun[1] * side), sun[2] * side]
    })
  }, [lightingTime, navigate])
  const viewportAppearance = useMemo(
    () => ({ ...appearance, lookAtSky: workspaceView === 'viewport' ? lookAtSky : undefined }),
    [appearance, workspaceView, lookAtSky]
  )
  const selection = useDeviceSelection(world.computers)
  const selectedId = selection.singleId
  const setSelectedId = selection.selectOne
  const [focus, setFocus] = useState<{ x: number; y: number; z: number; request: number } | null>(
    null
  )
  const turtles = world.computers.filter((row) => row.type === 'turtle')
  const fileSource = {
    computer: world.computers.find((row) => row.id === selectedId),
    live: world.status === 'live',
    ownerId: controlUserId,
    worldId,
    dimension
  }
  const turtleFile = useTurtleFile(fileSource)
  const focusTurtle = (computer: ComputerData) => {
    setSelectedId(computer.id)
    setFocus({ x: computer.x, y: computer.y, z: computer.z, request: Date.now() })
  }

  const content = (
    <ResizableWorldLayout
      filesActive={workspaceView === 'code-editor'}
      filesPanel={
        <TurtleFileTree
          active={workspaceView === 'code-editor'}
          source={fileSource}
          onOpenFile={(path) => void turtleFile.open(path)}
          onRename={turtleFile.rename}
          onDelete={turtleFile.deleted}
          openedPath={turtleFile.file?.path}
          openingFile={turtleFile.loading}
          savingFile={turtleFile.saving}
          fileError={turtleFile.error}
        />
      }
    >
      <div className="world-viewport">
        <div className="viewport-scene" hidden={workspaceView !== 'viewport'}>
          <Canvas
            frameloop={workspaceView === 'viewport' ? 'always' : 'never'}
            camera={{
              position: [50, SEA_LEVEL + 50, 50],
              fov: 75,
              near: 0.1,
              far: VIEW_DISTANCE * 2
            }}
          >
            <ViewportLighting
              mode={previewTime === null ? appearance.settings.mode : 'skybox'}
              hours={previewTime ?? lightingTime}
              skyColors={appearance.settings.skyColors}
            />
            <WorldGrid />
            <TerrainBlocks
              blocks={world.blocks}
              textured={appearance.settings.mode !== 'colors'}
              animateFluids={appearance.settings.animateFluids}
            />
            <BlockHover blocks={world.blocks} computers={world.computers} tooltip={blockTooltip} />
            {turtles.map((computer) => (
              <Turtle
                key={computer.id}
                computer={computer}
                live={world.status === 'live'}
                selected={selection.ids.includes(computer.id)}
                onSelect={(modifiers) => selection.selectFromMap(computer.id, modifiers)}
                onFocus={() => focusTurtle(computer)}
              />
            ))}
            <WorldCamera
              world={world}
              focus={focus}
              view={view}
              navigation={navigation}
              onProjectionChange={setOrthographic}
              selectedIds={selection.ids}
              active={workspaceView === 'viewport'}
              onTerrainSection={setTerrainSection}
            />
            <CompassCamera compass={compass} />
            <ViewportStatisticsSampler onChange={setStatistics} />
          </Canvas>
          <div ref={blockTooltip} className="block-tooltip" role="tooltip" hidden />
          <ViewportOrientation
            onNavigate={navigate}
            orthographic={orthographic}
            active={workspaceView === 'viewport'}
            onSelectTurtle={(computer) => {
              setSelectedId(computer.id)
              focusTurtle(computer)
              document.getElementById('device-explorer')?.focus()
            }}
            computers={world.computers}
            status={world.status}
            onGameTimeChange={setLiveGameTime}
            compass={compass}
            xyz={compassXYZ}
            onView={(direction, toggleOpposite) => setView({ direction, toggleOpposite })}
          />
        </div>
        <ViewportToolbar
          accountId={controlUserId}
          accountUsername={accountUsername}
          onLogout={onLogout}
          worldId={worldId}
          dimension={dimension}
          onRestoreWorld={onRestoreWorld}
          onAccount={onAccount}
          accountOpen={accountOpen}
          compassXYZ={compassXYZ}
          onCompassXYZChange={onCompassXYZChange}
          onFocusExplorer={() => document.getElementById('device-explorer')?.focus()}
          workspaceView={workspaceView}
          onWorkspaceViewChange={onWorkspaceViewChange}
        />
        <WorkspaceEditor
          active={workspaceView === 'code-editor'}
          code={codeDraft}
          onChange={(value) => onCodeDraftChange?.(value)}
          onLoadingChange={setEditorLoading}
          file={turtleFile.file}
          onCloseFile={turtleFile.close}
          onChangeFile={turtleFile.change}
          onSaveFile={() => void turtleFile.save()}
          savingFile={turtleFile.saving}
          openingFile={turtleFile.loading}
          saveError={turtleFile.saveError}
        />
        <ViewportLoading
          loading={
            workspaceView === 'viewport'
              ? world.status !== 'live' || assetsLoading
              : editorLoading || turtleFile.loading
          }
        />
      </div>
      <DeviceExplorer
        computers={world.computers}
        status={world.status}
        selectedId={selectedId}
        selectedIds={selection.ids}
        onSelectionChange={selection.selectMany}
        onSelect={setSelectedId}
        onFocus={focusTurtle}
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
        selectedIds={selection.ids}
        onSelect={setSelectedId}
      />
      <ViewportStatisticsFooter
        statistics={
          workspaceView === 'viewport' ? statistics : { blocks: 0, turtles: 0, vertices: 0 }
        }
      />
    </ResizableWorldLayout>
  )
  return (
    <ViewportAppearanceContext.Provider value={viewportAppearance}>
      {content}
    </ViewportAppearanceContext.Provider>
  )
}

export default Map
