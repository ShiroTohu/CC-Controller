import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Box3, OrthographicCamera, Vector3 } from 'three'
import type { PerspectiveCamera } from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, useProgress } from '@react-three/drei'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { TerrainBlocks } from './Block'
import { BlockHover } from './BlockHover'
import { DeviceRectangleSelection } from './DeviceRectangleSelection'
import { ManualCamera } from './ManualCamera'
import { RouteTool } from './RouteTool'
import type { RouteToolHandle } from './RouteTool'
import { ApplicationNotice, useApplicationNotices } from './ApplicationNotice'
import { GpsHosts } from './GpsHosts'
import { ViewportVisibilityContext, toggleViewportHidden } from '../lib/viewportVisibility'
import { useManualControl } from '../hooks/useManualControl'
import { manualOcclusionCells } from '../lib/manualView'
import type { BlockData } from './BlockData'
import { WorldGrid, SEA_LEVEL, VIEW_DISTANCE } from './WorldGrid'
import { ViewportLighting } from './ViewportLighting'
import { ViewportAppearanceContext, useViewportAppearance } from '../hooks/useViewportAppearance'
import {
  daylightAt,
  hasTimeOfDayLighting,
  skyPreviewHours,
  usesViewportShadows,
  viewportLightTime
} from '../lib/viewportAppearance'
import { controllerOrigin } from '../lib/apiServer'
import { Turtle } from './Turtle'
import { DeviceExplorer } from './DeviceExplorer'
import { TurtleLogPanel } from './TurtleLogPanel'
import { LogManager } from './LogManager'
import { ResizableWorldLayout } from './ResizableWorldLayout'
import {
  ViewportFpsSampler,
  ViewportStatisticsFooter,
  ViewportStatisticsSampler
} from './ViewportStatistics'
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
import { ChunkSelection } from './ChunkSelection'
import { ChunkContextMenu } from './ChunkContextMenu'
import { applyChunkBrush, MAX_SELECTED_CHUNKS } from '../lib/chunkSelection'
import type { ChunkCoordinate, ViewportTool, ChunkBrushMode } from '../lib/chunkSelection'
import { useViewportToolShortcuts } from '../hooks/useViewportToolShortcuts'

const NO_MOUSE_ACTIONS = {}

export function WorldCamera({
  world,
  focus,
  view,
  navigation,
  onProjectionChange,
  selectedIds = [],
  active = true,
  navigationActive = active,
  onTerrainSection
}: {
  world: WorldState & { terrainAnchor?: Section | null }
  focus: { x: number; y: number; z: number; request: number } | null
  view: { direction: CompassDirection; toggleOpposite?: boolean } | null
  navigation?: RefObject<((request: CameraNavigationRequest) => void) | null>
  onProjectionChange?: (orthographic: boolean) => void
  selectedIds?: number[]
  active?: boolean
  navigationActive?: boolean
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
    if (!navigationActive) return
    return blenderMouseNavigation(
      canvas,
      () => ({ camera: get().camera as NavigationCamera, controls: controls.current }),
      (request) => execute.current(request)
    )
  }, [navigationActive, canvas, get])

  useEffect(() => {
    if (camera instanceof OrthographicCamera && size.width > 0 && size.height > 0) {
      const half = (camera.top - camera.bottom) / 2
      camera.left = (-half * size.width) / Math.max(size.height, 1)
      camera.right = -camera.left
      camera.updateProjectionMatrix()
    }
  }, [camera, size.width, size.height])

  useEffect(() => {
    if (
      !active ||
      !world.ready ||
      !controls.current ||
      (framed.current && lastFocus.current === focus)
    )
      return
    const currentCamera = get().camera
    const target = focus ||
      world.computers.find((row) => row.type === 'turtle') ||
      world.computers[0] ||
      world.blocks[0] || world.terrainAnchor || { x: 0, y: SEA_LEVEL, z: 0 }
    if (focus) {
      transition.current = {
        advance: createTurtleFocus(currentCamera, controls.current, focus),
        elapsed: 0,
        duration: TURTLE_FOCUS_SECONDS
      }
    } else {
      transition.current = null
      controls.current.target.set(target.x, target.y, target.z)
      currentCamera.position.set(target.x + 50, target.y + 50, target.z + 50)
      controls.current.update()
    }
    framed.current = true
    lastFocus.current = focus
    // Frame once per initial snapshot or explicit Focus request, never on movement.
  }, [world.ready, world.computers, world.blocks, world.terrainAnchor, focus, camera, active, get])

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
      enabled={navigationActive}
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
  onCreateWorld,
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
  onCreateWorld?: (name: string, serverAddress?: string) => Promise<void>
} & WorkspaceProps): React.JSX.Element {
  const compass = useRef<SVGSVGElement>(null)
  const blockTooltip = useRef<HTMLDivElement>(null)
  const fpsLabel = useRef<HTMLSpanElement>(null)
  const [statistics, setStatistics] = useState({ blocks: 0, turtles: 0, vertices: 0 })
  const [editorLoading, setEditorLoading] = useState(false)
  const [orthographic, setOrthographic] = useState(false)
  const [tool, setTool] = useState<ViewportTool>('cursor')
  const [backgroundColor, setBackgroundColor] = useState<string | null>(null)
  const tickSpeed = worlds.find((world) => world.id === worldId)?.tick_speed ?? 20
  const renderedTurtles = useMemo(() => new globalThis.Map<number, Vector3>(), [worldId, dimension])
  const [selectedBlockTypes, setSelectedBlockTypes] = useState<string[]>([])
  useEffect(() => setSelectedBlockTypes([]), [controlUserId, worldId, dimension])
  useEffect(() => setBackgroundColor(null), [controlUserId, worldId, dimension])
  const [chunks, setChunks] = useState<ChunkCoordinate[]>([])
  const deviceRectangle = useRef<HTMLDivElement>(null)
  const [chunkMessage, setChunkMessage] = useState('')
  const chooseChunk = useCallback((stroke: ChunkCoordinate[], mode: ChunkBrushMode): void => {
    if (!stroke.length) {
      setChunkMessage('Rectangle too large: select at most 4,096 chunks.')
      return
    }
    setChunkMessage('')
    setChunks((current) => applyChunkBrush(current, stroke, mode))
  }, [])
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
  const appearance = useViewportAppearance(controllerOrigin(), controlUserId, worldId)
  const [liveGameTime, setLiveGameTime] = useState<number | null>(null)
  const lightingTime = viewportLightTime(
    appearance.settings,
    world.status === 'live' ? liveGameTime : null
  )
  const previewTime = appearance.skyPreview ? skyPreviewHours[appearance.skyPreview.phase] : null
  const lightingMode = previewTime === null ? appearance.settings.mode : 'skybox'
  const lightingEffects = appearance.settings.lightingEffects
  const shadows = usesViewportShadows(lightingMode, lightingEffects)
  const lookAtSky = useCallback(() => {
    const { sun } = daylightAt(lightingTime)
    const side = sun[1] < 0 ? -1 : 1
    navigate({
      type: 'look',
      direction: [sun[0] * side, Math.max(0.04, sun[1] * side), sun[2] * side]
    })
  }, [lightingTime, navigate])
  const visibilityScope = `${controlUserId}:${worldId}:${dimension}`
  const [visibility, setVisibility] = useState<{ scope: string; ids: number[] }>({
    scope: visibilityScope,
    ids: []
  })
  const hiddenIds = visibility.scope === visibilityScope ? visibility.ids : []
  const visibleComputers = world.computers.filter((computer) => !hiddenIds.includes(computer.id))
  const viewportVisibility = {
    hiddenIds,
    toggle: (ids: number[]): void =>
      setVisibility((current) => ({
        scope: visibilityScope,
        ids: toggleViewportHidden(current.scope === visibilityScope ? current.ids : [], ids)
      }))
  }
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
  const focusBlock = useCallback((block: BlockData): void => {
    setFocus({ x: block.x, y: block.y, z: block.z, request: performance.now() })
  }, [])
  const manualTurtle = turtles.find((computer) => computer.id === selectedId)
  const [routeIds, setRouteIds] = useState<number[]>([])
  const routeHandles = useRef(new globalThis.Map<number, RouteToolHandle>())
  const selectedTurtleRef = useRef(manualTurtle?.id)
  selectedTurtleRef.current = manualTurtle?.id
  const [handoffError, setHandoffError] = useState('')
  const notifications = useApplicationNotices()
  const manualAvailable = Boolean(
    manualTurtle &&
      world.status === 'live' &&
      manualTurtle.online &&
      manualTurtle.manual_control &&
      manualTurtle.program_control &&
      (manualTurtle.owner_id === controlUserId || sharedControl)
  )
  const manual = useManualControl({
    contextKey: `${controlUserId}:${worldId}:${dimension}`,
    computer: manualTurtle,
    available: manualAvailable,
    enabled: workspaceView === 'viewport',
    scope: new URLSearchParams({ world_id: String(worldId), dimension }).toString()
  })
  const manualMode = manual.phase !== 'off'
  const viewportAppearance = useMemo(
    () => ({
      ...appearance,
      lookAtSky: workspaceView === 'viewport' && !manualMode ? lookAtSky : undefined
    }),
    [appearance, workspaceView, manualMode, lookAtSky]
  )
  useViewportToolShortcuts(workspaceView === 'viewport' && !manualMode && tool !== 'route', setTool)
  const controlledTurtle = world.computers.find((computer) => computer.id === manual.controlledId)
  useEffect(() => {
    if (!manualMode || !controlledTurtle) return
    const section = sectionAt(controlledTurtle)
    setTerrainSection((previous) =>
      previous && sectionKey(previous) === sectionKey(section) ? previous : section
    )
  }, [manualMode, controlledTurtle])
  useEffect(() => {
    if (manualMode) navigate({ type: 'begin' })
  }, [manualMode, navigate])
  const manualFaded = useMemo(
    () =>
      manualMode && controlledTurtle
        ? manualOcclusionCells(world.blocks, controlledTurtle)
        : undefined,
    [manualMode, controlledTurtle, world.blocks]
  )

  const showFps = appearance.settings.showFps && workspaceView === 'viewport'
  const content = (
    <ViewportVisibilityContext.Provider value={viewportVisibility}>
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
          <ApplicationNotice notices={notifications.notices} onDismiss={notifications.dismiss} />
          {handoffError && (
            <section className="manual-control-status" role="alert">
              {handoffError}
              <button type="button" onClick={() => setHandoffError('')}>
                Dismiss
              </button>
            </section>
          )}
          <ChunkContextMenu
            enabled={tool === 'chunk-select' && workspaceView === 'viewport' && !manualMode}
            className="viewport-scene"
            hidden={workspaceView !== 'viewport'}
          >
            <Canvas
              frameloop={workspaceView === 'viewport' ? 'always' : 'never'}
              shadows={shadows && 'percentage'}
              camera={{
                position: [50, SEA_LEVEL + 50, 50],
                fov: 75,
                near: 0.1,
                far: VIEW_DISTANCE * 2
              }}
            >
              <WorldGrid />
              <GpsHosts
                computers={visibleComputers}
                selectedIds={selection.ids}
                onSelect={(id) => {
                  if (tool === 'cursor' && !manualMode) setSelectedId(id)
                }}
              />
              {routeIds.map((id) => {
                const routeComputer = turtles.find((row) => row.id === id)
                return (
                  <RouteTool
                    key={`${controlUserId}:${worldId}:${dimension}:${id}`}
                    ref={(handle) => {
                      if (handle) routeHandles.current.set(id, handle)
                      else routeHandles.current.delete(id)
                    }}
                    editing={
                      tool === 'route' &&
                      selectedId === id &&
                      workspaceView === 'viewport' &&
                      !manualMode
                    }
                    computer={routeComputer}
                    available={Boolean(
                      routeComputer &&
                        world.status === 'live' &&
                        routeComputer.online &&
                        routeComputer.manual_control &&
                        routeComputer.program_control &&
                        (routeComputer.owner_id === controlUserId || sharedControl)
                    )}
                    scope={new URLSearchParams({ world_id: String(worldId), dimension }).toString()}
                    contextKey={`${controlUserId}:${worldId}:${dimension}`}
                    blocks={world.blocks}
                    computers={world.computers}
                    onClose={() => setTool('cursor')}
                    onConfirmed={() => notifications.notify(`Route confirmed · #${id}`)}
                  />
                )
              })}
              <TerrainBlocks
                key={`${controlUserId}:${worldId}:${dimension}`}
                blocks={world.blocks}
                selectedTypes={selectedBlockTypes}
                fadedCells={manualFaded}
                textured={appearance.settings.mode !== 'colors'}
                animateFluids={appearance.settings.animateFluids}
                caveShading={hasTimeOfDayLighting(lightingMode) && lightingEffects.caveShading}
                shadows={shadows}
              />
              <DeviceRectangleSelection
                key={`${controlUserId}:${worldId}:${dimension}`}
                enabled={tool === 'cursor' && workspaceView === 'viewport' && !manualMode}
                computers={visibleComputers}
                selectedIds={selection.ids}
                onSelect={selection.selectMany}
                rectangle={deviceRectangle}
              />
              <BlockHover
                key={JSON.stringify(selectedBlockTypes)}
                active={tool === 'cursor' && workspaceView === 'viewport' && !manualMode}
                blocks={world.blocks}
                computers={visibleComputers}
                tooltip={blockTooltip}
                onFocus={focusBlock}
              />
              <ChunkSelection
                enabled={tool === 'chunk-select' && workspaceView === 'viewport' && !manualMode}
                selected={chunks}
                onPaint={chooseChunk}
              />
              {turtles
                .filter((computer) => !hiddenIds.includes(computer.id))
                .map((computer) => (
                  <Turtle
                    key={computer.id}
                    computer={computer}
                    tickSpeed={tickSpeed}
                    renderedPositions={renderedTurtles}
                    live={world.status === 'live'}
                    selected={selection.ids.includes(computer.id)}
                    interactive={tool === 'cursor' && !manualMode}
                    shadows={shadows}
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
                active={workspaceView === 'viewport' && !manualMode}
                navigationActive={workspaceView === 'viewport'}
                onTerrainSection={setTerrainSection}
              />
              <ManualCamera
                tickSpeed={tickSpeed}
                renderedPositions={renderedTurtles}
                active={manualMode}
                computer={controlledTurtle}
                onProjectionChange={setOrthographic}
              />
              <ViewportLighting
                mode={lightingMode}
                hours={previewTime ?? lightingTime}
                skyColors={appearance.settings.skyColors}
                effects={lightingEffects}
                backgroundColor={backgroundColor}
              />
              <CompassCamera compass={compass} />
              <ViewportStatisticsSampler onChange={setStatistics} />
              {showFps && <ViewportFpsSampler label={fpsLabel} />}
            </Canvas>
            {showFps && (
              <span ref={fpsLabel} className="viewport-fps">
                — FPS
              </span>
            )}
            <div ref={blockTooltip} className="block-tooltip" role="tooltip" hidden />
            <div
              ref={deviceRectangle}
              className="viewport-selection-rectangle"
              aria-hidden="true"
              hidden
            />
            <ViewportOrientation
              onNavigate={navigate}
              tool={tool}
              onToolChange={(next) => {
                manual.exit()
                if (next === 'route' && manualTurtle)
                  setRouteIds((ids) =>
                    ids.includes(manualTurtle.id) ? ids : [...ids, manualTurtle.id]
                  )
                setTool(next)
              }}
              onManualControl={
                manualTurtle
                  ? async () => {
                      if (manualMode) manual.exit()
                      else {
                        const id = manualTurtle.id
                        setHandoffError('')
                        try {
                          await routeHandles.current.get(id)?.stop()
                          if (selectedTurtleRef.current !== id) return
                          setTool('cursor')
                          manual.enter()
                        } catch (error) {
                          setHandoffError(
                            error instanceof Error
                              ? error.message
                              : 'Cannot take manual control yet.'
                          )
                        }
                      }
                    }
                  : undefined
              }
              manualActive={manualMode}
              manualDisabled={!manualAvailable}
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
              onView={(direction, toggleOpposite) => {
                setView({ direction, toggleOpposite })
              }}
            />
            {(manualMode || manual.message) && (
              <section className="manual-control-status" aria-label="Manual turtle control">
                <strong>
                  {manual.phase === 'stopping'
                    ? 'Preparing manual control'
                    : manualMode
                      ? `Manual control · #${manual.controlledId}`
                      : 'Manual control stopped'}
                </strong>
                <p role="status">{manual.message}</p>
                <button type="button" onClick={manual.exit}>
                  {manualMode ? 'Exit manual control' : 'Dismiss'}
                </button>
              </section>
            )}
            {!manualMode && !manual.message && (tool === 'chunk-select' || chunks.length > 0) && (
              <div className="chunk-selection-status">
                <span role="status">
                  {chunks.length} chunk{chunks.length === 1 ? '' : 's'} selected
                </span>
                {tool === 'chunk-select' && (
                  <small>
                    {chunks.length === MAX_SELECTED_CHUNKS
                      ? 'Selection limit reached'
                      : 'Left-drag to toggle · Shift-click to fill · Right-click for options'}
                  </small>
                )}
                {tool === 'chunk-select' && chunkMessage && (
                  <small role="alert">{chunkMessage}</small>
                )}
                {!!chunks.length && (
                  <button
                    type="button"
                    onClick={() => {
                      setChunks([])
                      setChunkMessage('')
                    }}
                  >
                    Clear chunks
                  </button>
                )}
              </div>
            )}
          </ChunkContextMenu>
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
          <LogManager
            active={workspaceView === 'log-manager'}
            logs={world.logs}
            computers={world.computers}
            selectedId={selectedId}
            selectedIds={selection.ids}
            onSelect={setSelectedId}
          />
          <ViewportLoading
            loading={
              workspaceView === 'viewport'
                ? world.status !== 'live' || assetsLoading
                : workspaceView === 'code-editor' && (editorLoading || turtleFile.loading)
            }
          />
        </div>
        <DeviceExplorer
          ownerId={controlUserId}
          blocks={world.blocks}
          selectedBlockTypes={selectedBlockTypes}
          onBlockTypesChange={setSelectedBlockTypes}
          backgroundColor={backgroundColor}
          onBackgroundColorChange={setBackgroundColor}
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
          onCreateWorld={onCreateWorld}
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
    </ViewportVisibilityContext.Provider>
  )
  return (
    <ViewportAppearanceContext.Provider value={viewportAppearance}>
      {content}
    </ViewportAppearanceContext.Provider>
  )
}

export default Map
