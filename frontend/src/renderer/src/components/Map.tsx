import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Box3, OrthographicCamera, Vector3 } from 'three'
import type { PerspectiveCamera } from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, useProgress } from '@react-three/drei'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { TerrainBlocks } from './Block'
import { BlockHover } from './BlockHover'
import { ChunkContextMenu } from './ChunkContextMenu'
import { ChunkSelection } from './ChunkSelection'
import { ManualCamera } from './ManualCamera'
import { MiningViewport } from './MiningViewport'
import { MiningDraftPanel } from './MiningDraftPanel'
import { MiningJobsPanel } from './MiningJobsPanel'
import { MiningSearchPanel } from './MiningSearchPanel'
import { MiningAreaBounds, MiningAreaTypes } from './MiningAreaFields'
import { useMiningDraft } from '../hooks/useMiningDraft'
import { useMiningJobs } from '../hooks/useMiningJobs'
import { MINE_LIMITS } from '../lib/mineSelection'
import type { MinePoint } from '../lib/mineSelection'
import { footprintError, snapshotArea } from '../lib/miningArea'
import type { MiningAreaVolume, QuarryPlan } from '../lib/miningArea'
import { applyChunkBrush, MAX_SELECTED_CHUNKS } from '../lib/chunkSelection'
import type { ChunkBrushMode, ChunkCoordinate, ViewportTool } from '../lib/chunkSelection'
import { manualOcclusionCells } from '../lib/manualView'
import { useManualControl } from '../hooks/useManualControl'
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

type AreaDraft = { id: number; volume: MiningAreaVolume } & (
  | { kind: 'search' }
  | { kind: 'quarry'; policy: QuarryPlan['block_policy'] }
)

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
  }, [active, world.ready, world.computers, world.blocks, world.terrainAnchor, focus, camera])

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
  const [tool, setTool] = useState<ViewportTool>('cursor')
  const draft = useMiningDraft()
  const cubeAnchor = useRef<(() => MinePoint) | null>(null)
  const [selectedBlockTypes, setSelectedBlockTypes] = useState<string[]>([])
  const [chunks, setChunks] = useState<ChunkCoordinate[]>([])
  const [chunkMessage, setChunkMessage] = useState('')
  const [area, setArea] = useState<AreaDraft | null>(null)
  const nextAreaId = useRef(0)
  useEffect(() => {
    setTool('cursor')
    setSelectedBlockTypes([])
    setChunks([])
    setChunkMessage('')
    setArea(null)
  }, [controlUserId, worldId, dimension])
  const chooseChunk = useCallback((stroke: ChunkCoordinate[], mode: ChunkBrushMode): void => {
    if (!stroke.length) {
      setChunkMessage(
        `Rectangle too large: select at most ${MAX_SELECTED_CHUNKS.toLocaleString()} chunks.`
      )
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
  const selection = useDeviceSelection(world.computers)
  const selectedId = selection.singleId
  const setSelectedId = selection.selectOne
  const [focus, setFocus] = useState<{ x: number; y: number; z: number; request: number } | null>(
    null
  )
  const turtles = world.computers.filter((row) => row.type === 'turtle')
  const manualTurtle = turtles.find((computer) => computer.id === selectedId)
  const manualAvailable = Boolean(
    manualTurtle &&
      world.status === 'live' &&
      manualTurtle.online &&
      manualTurtle.manual_control &&
      manualTurtle.program_control &&
      (manualTurtle.owner_id === controlUserId || sharedControl)
  )
  const scope = new URLSearchParams({ world_id: String(worldId), dimension }).toString()
  const manual = useManualControl({
    computer: manualTurtle,
    available: manualAvailable,
    enabled: workspaceView === 'viewport',
    contextKey: `${controlUserId}:${worldId}:${dimension}`,
    scope
  })
  const manualMode = manual.phase !== 'off'
  const chunkActive = !manualMode && tool === 'chunk-select' && workspaceView === 'viewport'
  const miningOpen = !manualMode && tool === 'mine'
  const miningActive = miningOpen && workspaceView === 'viewport'
  const mining = useMiningJobs(scope, miningOpen)
  const openArea = (kind: AreaDraft['kind']): void => {
    if (footprintError(chunks, kind === 'quarry')) return
    const volume = snapshotArea(chunks, cubeAnchor.current?.().y ?? SEA_LEVEL)
    const id = ++nextAreaId.current
    setArea(
      kind === 'search'
        ? { kind, id, volume }
        : { kind, id, volume, policy: { include: [], exclude: [] } }
    )
    setTool('mine')
  }
  const quarryPlan = useMemo(
    () => (area?.kind === 'quarry' ? { ...area.volume, block_policy: area.policy } : undefined),
    [area]
  )
  const worldName = worlds.find((entry) => entry.id === worldId)?.name ?? `World #${worldId}`
  const addCubePreview = (): void => {
    draft.openCube(cubeAnchor.current?.() ?? { x: 0, y: SEA_LEVEL, z: 0 })
  }
  const controlledTurtle = turtles.find((computer) => computer.id === manual.controlledId)
  const manualFaded = useMemo(
    () =>
      manualMode && controlledTurtle
        ? manualOcclusionCells(world.blocks, controlledTurtle)
        : undefined,
    [manualMode, controlledTurtle, world.blocks]
  )
  const viewportAppearance = useMemo(
    () => ({
      ...appearance,
      lookAtSky: workspaceView === 'viewport' && !manualMode ? lookAtSky : undefined
    }),
    [appearance, workspaceView, manualMode, lookAtSky]
  )
  useEffect(() => {
    if (manualMode) navigate({ type: 'begin' })
  }, [manualMode, navigate])
  useEffect(() => {
    if (!manualMode || !controlledTurtle) return
    const section = sectionAt(controlledTurtle)
    setTerrainSection((previous) =>
      previous && sectionKey(previous) === sectionKey(section) ? previous : section
    )
  }, [manualMode, controlledTurtle])
  const fileSource = {
    computer: world.computers.find((row) => row.id === selectedId),
    live: world.status === 'live',
    ownerId: controlUserId,
    worldId,
    dimension
  }
  const turtleFile = useTurtleFile(fileSource)
  const focusTurtle = (computer: ComputerData): void => {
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
        <ChunkContextMenu
          className="viewport-scene"
          hidden={workspaceView !== 'viewport'}
          enabled={chunkActive}
          onSearch={chunkActive && !footprintError(chunks) ? () => openArea('search') : undefined}
          onQuarry={
            chunkActive && !footprintError(chunks, true) ? () => openArea('quarry') : undefined
          }
        >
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
              selectedTypes={selectedBlockTypes}
              fadedCells={manualFaded}
              textured={appearance.settings.mode !== 'colors'}
              animateFluids={appearance.settings.animateFluids}
            />
            <BlockHover
              active={tool === 'cursor' && workspaceView === 'viewport' && !manualMode}
              blocks={world.blocks}
              computers={world.computers}
              tooltip={blockTooltip}
            />
            <ChunkSelection
              enabled={chunkActive}
              selected={miningOpen ? [] : chunks}
              onPaint={chooseChunk}
            />
            <MiningViewport
              enabled={miningActive}
              area={area?.volume}
              selection={draft.selection}
              editor={draft.editor}
              brush={draft.brush}
              onPick={draft.pick}
              anchor={cubeAnchor}
            />
            {turtles.map((computer) => (
              <Turtle
                key={computer.id}
                computer={computer}
                live={world.status === 'live'}
                selected={selection.ids.includes(computer.id)}
                interactive={tool === 'cursor' && !manualMode}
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
              active={manualMode}
              computer={controlledTurtle}
              onProjectionChange={setOrthographic}
            />
            <CompassCamera compass={compass} />
            <ViewportStatisticsSampler onChange={setStatistics} />
          </Canvas>
          <div ref={blockTooltip} className="block-tooltip" role="tooltip" hidden />
          <ViewportOrientation
            onNavigate={navigate}
            tool={tool}
            onToolChange={(next) => {
              manual.exit()
              setTool(next)
            }}
            onAddCube={
              miningActive &&
              !area &&
              !draft.editor &&
              draft.selection.cuboids.length < MINE_LIMITS.cubes
                ? addCubePreview
                : undefined
            }
            onManualControl={
              manualTurtle
                ? () => {
                    if (manualMode) manual.exit()
                    else {
                      setTool('cursor')
                      manual.enter()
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
            onView={(direction, toggleOpposite) => setView({ direction, toggleOpposite })}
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
          {!manualMode && !manual.message && !miningOpen && (chunkActive || chunks.length > 0) && (
            <div className="chunk-selection-status">
              <span role="status">
                {chunks.length} chunk{chunks.length === 1 ? '' : 's'} selected
              </span>
              {chunkActive && (
                <small>
                  {chunks.length === MAX_SELECTED_CHUNKS
                    ? 'Selection limit reached'
                    : 'Left-drag to toggle · Shift-click to fill · Right-click for options'}
                </small>
              )}
              {chunkActive && chunkMessage && <small role="alert">{chunkMessage}</small>}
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
        <ViewportLoading
          loading={
            workspaceView === 'viewport'
              ? world.status !== 'live' || assetsLoading
              : editorLoading || turtleFile.loading
          }
        />
      </div>
      <DeviceExplorer
        miningOpen={miningOpen}
        onMiningChange={(open) => {
          manual.exit()
          setTool(open ? 'mine' : 'cursor')
        }}
        miningPanel={
          (miningOpen || area) && (
            <>
              {area ? (
                <section
                  key={area.id}
                  className="mining-draft"
                  aria-label={`${area.kind === 'search' ? 'Search' : 'Quarry'} draft`}
                >
                  <header>
                    <strong>{area.kind === 'search' ? 'Search' : 'Quarry'}</strong>
                  </header>
                  <p>
                    {worldName} · {dimension}
                  </p>
                  <div className="mining-actions">
                    <button type="button" onClick={() => setArea(null)}>
                      Back to Mine
                    </button>
                    <button type="button" onClick={() => setTool('chunk-select')}>
                      Return to chunk select
                    </button>
                  </div>
                  <MiningAreaBounds
                    volume={area.volume}
                    onYChange={(min_y, max_y) =>
                      setArea({ ...area, volume: { ...area.volume, min_y, max_y } })
                    }
                  />
                  <small>
                    {area.kind === 'search'
                      ? 'Optional access corridors are reviewed separately after adding exact targets to Mine.'
                      : 'Access tunnels are off for Quarry.'}
                  </small>
                  {area.kind === 'search' ? (
                    <MiningSearchPanel
                      volume={area.volume}
                      scope={scope}
                      blocks={world.blocks}
                      turtles={turtles}
                      live={world.status === 'live'}
                      draftTargets={draft.selection.painted}
                      onTransfer={(painted) => {
                        draft.setSelection({ ...draft.selection, painted })
                        setArea(null)
                      }}
                    />
                  ) : (
                    <>
                      <p>
                        Quarry sweeps top-down. Natural and player-placed blocks of the same type
                        are indistinguishable.
                      </p>
                      {(['include', 'exclude'] as const).map((rule) => (
                        <MiningAreaTypes
                          key={rule}
                          label={rule === 'include' ? 'Additional allowed types' : 'Excluded types'}
                          blocks={world.blocks}
                          types={area.policy[rule]}
                          onChange={(types) =>
                            setArea({ ...area, policy: { ...area.policy, [rule]: types } })
                          }
                        />
                      ))}
                    </>
                  )}
                </section>
              ) : (
                <MiningDraftPanel
                  draft={draft}
                  blocks={world.blocks}
                  viewportTypes={selectedBlockTypes}
                  viewportActive={miningActive}
                  onAddCube={addCubePreview}
                />
              )}
              {miningOpen && (
                <MiningJobsPanel
                  key={area?.id ?? 'mine'}
                  service={mining}
                  draft={
                    !area
                      ? { kind: 'mine', selection: draft.selection, previewOpen: !!draft.editor }
                      : quarryPlan && { kind: 'quarry', plan: quarryPlan }
                  }
                  blocks={world.blocks}
                  turtles={turtles}
                  live={world.status === 'live'}
                  selectedId={selectedId}
                  world={worldName}
                  dimension={dimension}
                  scope={scope}
                />
              )}
            </>
          )
        }
        ownerId={controlUserId}
        blocks={world.blocks}
        selectedBlockTypes={selectedBlockTypes}
        onBlockTypesChange={setSelectedBlockTypes}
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
