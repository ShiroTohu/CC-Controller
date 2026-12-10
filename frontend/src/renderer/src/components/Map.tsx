import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Box3, Fog, FogExp2, MathUtils, OrthographicCamera, Vector3 } from 'three'
import type { DirectionalLight, Mesh, PerspectiveCamera } from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, useProgress } from '@react-three/drei'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { TerrainBlocks } from './Block'
import { BlockHover } from './BlockHover'
import { ViewportHoverFocus } from './ViewportHoverFocus'
import { DeviceRectangleSelection } from './DeviceRectangleSelection'
import { ManualCamera } from './ManualCamera'
import { RouteTool } from './RouteTool'
import type { RouteToolHandle } from './RouteTool'
import { ApplicationNotice, useApplicationNotices } from './ApplicationNotice'
import { GpsHosts } from './GpsHosts'
import { ViewportVisibilityContext } from '../lib/viewportVisibility'
import {
  hiddenComputerIds,
  parseVisibilityPreferences,
  serializeVisibilityPreferences,
  setComputerVisibility,
  setFolderVisibility,
  visibilityStorageKey
} from '../lib/visibilityPreferences'
import { useStoredPreference } from '../hooks/useStoredPreference'
import { folderItemKey, useExplorerFolders } from '../hooks/useExplorerFolders'
import type { ExplorerDraftItem, ExplorerJobItem } from '../hooks/useExplorerFolders'
import type { InteractionMode, JobMode } from '../lib/viewportMode'
import { ViewportModeDropdown, ViewportModeMenu } from './ViewportModeMenu'
import { ViewportDimensionDropdown } from './ViewportDimensionDropdown'
import { JobMenuItems } from './JobMenuItems'
import { MiningViewport } from './MiningViewport'
import { ExplorationWorkflow, SharedPathfindingOverlays } from './ExplorationWorkflow'
import { pathfindingExplorerKey, usePathfindingExplorerRows } from '../hooks/usePathfindingExplorerRows'
import type { PathfindingExplorerRow } from '../hooks/usePathfindingExplorerRows'
import { pathfindingJobName, useSharedPathfindingJobs } from '../hooks/useSharedPathfindingJobs'
import { BuildJobOverlay, BuildViewport } from './BuildViewport'
import { BuildJobDetails, BuildPanel } from './BuildPanel'
import type { BuildBlock } from '../lib/buildPlan'
import { buildJobFinished, buildJobName, useBuildWorkflow } from '../hooks/useBuildWorkflow'
import type { MiningTransform, MiningViewportDraft, MiningViewportEdit } from './MiningViewport'
import { BlocksOverlay } from './MiningViewportOverlay'
import { MiningChunkSelection } from './MiningChunkSelection'
import type { MiningElementMode, MiningTool, MiningViewportDisplay } from './MiningViewportControls'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconCopy, IconCubePlus, IconTrash } from '@tabler/icons-react'
import { MiningDraftPanel } from './MiningDraftPanel'
import type { MiningBoxEditor } from './MiningDraftPanel'
import { MiningBlockMenu, MiningBlockPicker, MiningDepositFields } from './TurtleMiningWorkflow'
import { ObjectBlockActions, ObjectBlockTools } from './ObjectBlockActions'
import { TurtleGeoScanButton } from './TurtleGeoScanButton'
import { useQuickBuild } from '../hooks/useQuickBuild'
import type { QuickBlockTool } from '../hooks/useQuickBuild'
import { useTurtleMiningWorkflow } from '../hooks/useTurtleMiningWorkflow'
import { MiningJobsPanel } from './MiningJobsPanel'
import { MiningSearchPanel } from './MiningSearchPanel'
import { MiningProspectingPanel } from './MiningProspectingPanel'
import { MiningAreaTypes, MiningExactArea } from './MiningAreaFields'
import { newMiningId, useScopedMiningDraft } from '../hooks/useMiningDraft'
import type {
  MiningDraftReference,
  MiningEditorSelection,
  MiningViewportMode
} from '../hooks/useMiningDraft'
import { miningJobName, useMiningJobs } from '../hooks/useMiningJobs'
import type { MiningDraftForReview } from '../hooks/useMiningJobs'
import { useHiddenMiningJobs } from '../hooks/useHiddenMiningJobs'
import { canRemoveMiningJob } from '../lib/miningJobActions'
import {
  draftCubeBoundsError,
  MINE_AXES,
  MINE_LIMITS,
  newMineCuboid,
  validBlockId,
  validMinePoint
} from '../lib/mineSelection'
import type { MineBrush, MineCuboid, MinePoint } from '../lib/mineSelection'
import type { ExactQuarryPlan, PinnedMiningArea } from '../lib/miningArea'
import {
  boxToMesh,
  closeMiningBoundary,
  extrudeMiningElement,
  loopCutLimit,
  mergeMiningRuns,
  miningMeshEdges,
  moveMiningFace,
  moveMiningShape,
  previewMiningExtrusion,
  removeLooseMiningWires,
  scaleMiningShape,
  subdivideMiningCuboid,
  triangulateMiningFaces
} from '../lib/miningGeometry'
import type { MiningGeometry, MiningShape } from '../lib/miningGeometry'
import type { ViewportMeshSurface } from '../lib/miningViewport'
import { geometryFromChunks } from '../lib/miningChunks'
import { useManualControl } from '../hooks/useManualControl'
import { manualOcclusionCells } from '../lib/manualView'
import type { BlockData } from './BlockData'
import { blockIndex, firstBlock, indexedBlock, observedNeighbor } from '../lib/blockStore'
import type { BlockSource, Cells } from '../lib/blockStore'
import { PackedSection } from '../lib/packedTerrain'
import { blockForRendering } from '../lib/blockState'
import { inferAttachmentState } from '../lib/terrainAttachments'
import { WorldGrid, CHUNK_SIZE, SEA_LEVEL, VIEW_DISTANCE } from './WorldGrid'
import { ViewportLighting } from './ViewportLighting'
import { ViewportWaterTint } from './ViewportWaterTint'
import { ViewportAppearanceContext, useViewportAppearance } from '../hooks/useViewportAppearance'
import { FullscreenViewportContext, useViewportFullscreen } from '../hooks/useViewportFullscreen'
import { ViewportCanvas } from './ViewportCanvas'
import {
  atmosphericHazeDensity,
  daylightAt,
  hasTimeOfDayLighting,
  skyPreviewHours,
  usesViewportShadows,
  viewportLightTime
} from '../lib/viewportAppearance'
import { controllerOrigin } from '../lib/apiServer'
import { ViewportTurtles } from './ViewportTurtles'
import { DeviceExplorer } from './DeviceExplorer'
import { ExplorerRenameDialog } from './ExplorerRenameDialog'
import type { ExplorerRenameTarget } from './ExplorerRenameDialog'
import { ExplorerJobDeleteDialog } from './ExplorerJobDeleteDialog'
import type { ExplorerJobDeleteAction, ExplorerJobDeleteTarget } from './ExplorerJobDeleteDialog'
import type { TurtleAssignmentJob } from './TurtleJobAssignment'
import { deviceName, matchesExplorerName } from '../lib/devicePresentation'
import type { BuildExplorerRow, ExplorerRunningJob, MiningExplorerRow } from './DeviceTree'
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
import { api } from '../lib/api'
import { createCompassTransition } from '../lib/compass'
import type { CompassDirection } from '../lib/compass'
import { createBoundsFocus, createTurtleFocus, TURTLE_FOCUS_SECONDS } from '../lib/cameraFocus'
import { jobBlockBounds, miningDraftBounds, pathfindingJobBounds } from '../lib/jobFocus'
import { WorkspaceEditor } from './WorkspaceEditor'
import type { WorkspaceProps } from '../lib/workspace'
import { ViewportLoading } from './ViewportLoading'
import { TurtleFileTree } from './TurtleFileTree'
import { useTurtleFile } from '../hooks/useTurtleFile'
import { useDeviceSelection } from '../hooks/useDeviceSelection'
import {
  panCamera,
  dollyCamera,
  cameraViewHeight,
  distanceToFitRadius,
  frameCamera,
  orbitCamera,
  restoreCameraPose,
  stopCameraInertia,
  toggleCameraProjection,
  zoomCamera
} from '../lib/cameraNavigation'
import type { CameraNavigationRequest, NavigationCamera } from '../lib/cameraNavigation'
import { blenderMouseNavigation } from '../lib/blenderMouseNavigation'
import { applyChunkBrush } from '../lib/chunkSelection'
import type { ChunkCoordinate, ViewportTool, ChunkBrushMode } from '../lib/chunkSelection'
import { useViewportToolShortcuts } from '../hooks/useViewportToolShortcuts'
import { bindFlyCamera, lookFromCamera, moveFlyCamera } from '../lib/flyCamera'

const NO_MOUSE_ACTIONS = {}

type AreaDraft = { id: number; pin: PinnedMiningArea; reference: MiningDraftReference } & (
  | { kind: 'search' }
  | { kind: 'quarry'; policy: ExactQuarryPlan['block_policy'] }
)

type MiningViewportMenu = { x: number; y: number; canvas: HTMLCanvasElement } & (
  | { kind: 'add-job' }
  | { kind: 'add-cube'; draftId: string }
  | { kind: 'shape'; draftId: string; shapeId: string }
)

function transformMiningGeometry(
  geometry: MiningGeometry,
  edit: MiningTransform
): MiningGeometry | undefined {
  switch (edit.kind) {
    case 'move-shape':
      return moveMiningShape(geometry, edit.displacement)
    case 'scale-shape':
      return scaleMiningShape(geometry, edit.factor, edit.axis, edit.excludeAxis)
    case 'move': {
      const moved = moveMiningFace(geometry, edit.face, edit.displacement)
      return moved.ok ? moved.geometry : undefined
    }
    case 'extrude':
      return undefined
  }
}

function miningSurface(geometry: MiningGeometry): ViewportMeshSurface {
  const mesh = geometry.kind === 'box' ? boxToMesh(geometry) : geometry
  return { mesh, edges: miningMeshEdges(mesh), faces: triangulateMiningFaces(mesh) }
}

const EMPTY_MINING_SURFACE: ViewportMeshSurface = {
  mesh: { kind: 'mesh', vertices: [], faces: [] },
  edges: [],
  faces: []
}

export function WorldCamera({
  world,
  focus,
  view,
  navigation,
  onProjectionChange,
  selectedIds = [],
  active = true,
  navigationActive = active,
  flying = false,
  onFlyExit,
  onTerrainSection
}: {
  world: Omit<WorldState, 'blocks'> & { blocks: BlockSource; terrainAnchor?: Section | null }
  focus: { x: number; y: number; z: number; request: number } | null
  view: { direction: CompassDirection; toggleOpposite?: boolean } | null
  navigation?: RefObject<((request: CameraNavigationRequest) => void) | null>
  onProjectionChange?: (orthographic: boolean) => void
  selectedIds?: number[]
  active?: boolean
  navigationActive?: boolean
  flying?: boolean
  onFlyExit?: () => void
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
  // Keep the axis-view policy with the camera so a cancelled drag restores it.
  const axisCameras = useRef(new WeakSet<OrthographicCamera>())
  const get = useThree((state) => state.get)
  const set = useThree((state) => state.set)
  const size = useThree((state) => state.size)
  const lastView = useRef<typeof view>(null)
  const canvas = useThree((state) => state.gl.domElement)
  const execute = useRef<(request: CameraNavigationRequest) => void>(() => {})
  const flyInput = useRef<ReturnType<typeof bindFlyCamera> | null>(null)
  const localOrbitLimit = VIEW_DISTANCE * 0.75
  const sectionBounds = useRef(new WeakMap<Cells, Box3>())
  const worldBounds = useMemo(() => {
    const bounds = new Box3()
    const point = new Vector3()
    for (const cells of blockIndex(world.blocks).chunks.values()) {
      let section = sectionBounds.current.get(cells)
      if (!section) {
        section = new Box3()
        const positions = cells instanceof PackedSection ? cells.positions() : cells.values()
        for (const { x, y, z } of positions) section.expandByPoint(point.set(x, y, z))
        section.expandByScalar(0.5)
        sectionBounds.current.set(cells, section)
      }
      bounds.union(section)
    }
    return bounds
  }, [world.blocks])
  const worldCenter = useMemo(() => worldBounds.getCenter(new Vector3()), [worldBounds])
  const worldRadius = useMemo(() => worldBounds.getSize(new Vector3()).length() / 2, [worldBounds])
  const [framedExtent, setFramedExtent] = useState<{ center: Vector3; radius: number } | null>(null)
  const aspect = size.width / Math.max(size.height, 1)
  const fov = perspective.current.getEffectiveFOV()
  // Allow zooming out around a focus at the edge of the explored map.
  const worldOrbitLimit = Math.max(
    localOrbitLimit,
    distanceToFitRadius(worldRadius * 2.2, fov, aspect)
  )
  const orbitLimit = Math.max(worldOrbitLimit, distanceToFitRadius((framedExtent?.radius ?? 0) * 1.1, fov, aspect))

  useLayoutEffect(() => {
    const orbit = controls.current
    if (!orbit || !(camera instanceof OrthographicCamera)) return
    const halfFov = MathUtils.degToRad(fov) / 2
    orbit.minZoom = Math.min(camera.zoom, (camera.top - camera.bottom) / (2 * orbitLimit * Math.tan(halfFov)))
  }, [camera, fov, orbitLimit])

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
      if (request.type === 'look') {
        const distance = Math.max(1, current.position.distanceTo(orbit.target))
        const direction = new Vector3(...request.direction).normalize()
        orbit.target.copy(current.position).addScaledVector(direction, distance)
        current.up.set(0, 1, 0)
        orbit.update()
      }
      const orbitFromAxis =
        request.type === 'orbit' &&
        request.fromDrag &&
        current instanceof OrthographicCamera &&
        axisCameras.current.has(current)
      if (
        request.type === 'projection' ||
        (request.type === 'axis' && !(current instanceof OrthographicCamera)) ||
        (request.type === 'dolly' && current instanceof OrthographicCamera) ||
        orbitFromAxis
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
      if (request.type === 'orbit') orbitCamera(current, orbit, request.yaw, request.pitch)
      if (request.type === 'dolly') dollyCamera(current, orbit, request.dy)
      if (request.type === 'axis') {
        if (current instanceof OrthographicCamera) axisCameras.current.add(current)
        transition.current = {
          advance: createCompassTransition(
            current,
            orbit,
            request.direction,
            request.toggleOpposite ?? false
          ),
          elapsed: 0,
          duration: 0.45
        }
      }
      if (request.type === 'frame') {
        setFramedExtent(null)
        const bounds = new Box3(),
          point = new Vector3()
        const rows = request.selected
          ? world.computers.filter((row) => selectedIds.includes(row.id))
          : world.computers
        for (const row of rows) bounds.expandByPoint(point.set(row.x, row.y, row.z))
        if (!bounds.isEmpty()) bounds.expandByScalar(0.5)
        if (!request.selected) {
          bounds.union(worldBounds)
          const scene = get().scene
          const meshBounds = new Box3()
          scene.updateMatrixWorld()
          scene.traverseVisible((object) => {
            if (object.userData.terrainChunk && 'geometry' in object) {
              const geometry = (object as Mesh).geometry
              if (geometry.boundingBox) {
                bounds.union(meshBounds.copy(geometry.boundingBox).applyMatrix4(object.matrixWorld))
              }
            }
          })
        }
        if (!bounds.isEmpty()) {
          frameCamera(current, orbit, bounds, !request.selected && worldOrbitLimit > localOrbitLimit)
        }
      }
      if (request.type === 'frameBounds' && !request.bounds.isEmpty()) {
        const bounds = request.bounds
        const radius = Math.max(bounds.getSize(new Vector3()).length() / 2, 0.5)
        const extent = { center: bounds.getCenter(new Vector3()), radius }
        setFramedExtent((previous) => previous && previous.radius > radius ? previous : extent)
        // Planned work can extend far beyond the mapped terrain's orbit range.
        const limit = Math.max(worldOrbitLimit, distanceToFitRadius(radius * 1.1, fov, aspect))
        orbit.maxDistance = Math.max(orbit.maxDistance, limit)
        if (current instanceof OrthographicCamera) {
          const vertical = Math.tan(MathUtils.degToRad(fov) / 2)
          orbit.minZoom = Math.min(orbit.minZoom, (current.top - current.bottom) / (2 * limit * vertical))
        }
        const advance = createBoundsFocus(current, orbit, bounds)
        if (advance) transition.current = { advance, elapsed: 0, duration: TURTLE_FOCUS_SECONDS }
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
  }, [navigation, get, set, onProjectionChange, world.computers, selectedIds, localOrbitLimit, worldBounds, worldOrbitLimit, fov, aspect])

  useEffect(() => {
    if (!navigationActive || flying) return
    return blenderMouseNavigation(
      canvas,
      () => ({ camera: get().camera as NavigationCamera, controls: controls.current }),
      (request) => execute.current(request)
    )
  }, [navigationActive, flying, canvas, get])

  useEffect(() => {
    const orbit = controls.current
    if (!flying || !orbit || !onFlyExit) return
    const current = get().camera
    execute.current({ type: current instanceof OrthographicCamera ? 'projection' : 'begin' })
    lookFromCamera(get().camera as NavigationCamera, orbit.target, 0, 0)
    const input = bindFlyCamera(
      canvas,
      (dx, dy) => {
        lookFromCamera(get().camera as NavigationCamera, orbit.target, dx, dy)
        get().invalidate()
      },
      onFlyExit
    )
    flyInput.current = input
    return () => {
      input.dispose()
      flyInput.current = null
    }
  }, [flying, canvas, get, onFlyExit])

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
      flying ||
      !controls.current ||
      (framed.current && lastFocus.current === focus)
    )
      return
    const currentCamera = get().camera
    const target = focus ||
      world.computers.find((row) => row.type === 'turtle') ||
      world.computers[0] ||
      firstBlock(world.blocks) ||
      world.terrainAnchor || { x: 0, y: SEA_LEVEL, z: 0 }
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
  }, [world.ready, world.computers, world.blocks, world.terrainAnchor, focus, camera, active, flying, get])

  useEffect(() => {
    if (view && view !== lastView.current && controls.current) {
      lastView.current = view
      execute.current({
        type: 'axis',
        direction: view.direction,
        toggleOpposite: view.toggleOpposite ?? true
      })
    }
  }, [view, camera])

  useFrame(({ camera: current, scene }, delta) => {
    const moving = transition.current
    if (moving) {
      moving.elapsed += delta
      moving.advance(moving.elapsed / moving.duration)
      if (moving.elapsed >= moving.duration) transition.current = null
    }
    if (!active) lastTerrainSection.current = null
    const orbit = controls.current
    if (flying && orbit && flyInput.current) {
      if (
        moveFlyCamera(get().camera as NavigationCamera, orbit.target, flyInput.current.keys, delta)
      )
        get().invalidate()
    }
    if (orbit) {
      const distance = current.position.distanceTo(orbit.target)
      const normalHeight =
        2 * localOrbitLimit * Math.tan(MathUtils.degToRad(perspective.current.getEffectiveFOV()) / 2)
      const viewDepth = Math.max(
        distance,
        cameraViewHeight(current as NavigationCamera, orbit.target) * (localOrbitLimit / normalHeight)
      )
      const overview = viewDepth > localOrbitLimit
      // Fit can put the orbit target in an empty part of the map. Keep the
      // last local watch responsive until the user returns to a local view.
      if (active && framed.current && onTerrainSection && (!overview || flying || !lastTerrainSection.current)) {
        const section = sectionAt(flying ? current.position : orbit.target)
        const key = sectionKey(section)
        if (key !== lastTerrainSection.current) {
          lastTerrainSection.current = key
          onTerrainSection(section)
        }
      }
      const extentDepth = distance + Math.max(
        worldRadius ? orbit.target.distanceTo(worldCenter) + worldRadius : 0,
        framedExtent ? orbit.target.distanceTo(framedExtent.center) + framedExtent.radius : 0
      )
      const far = overview
        ? Math.max(VIEW_DISTANCE * 2, Math.ceil((extentDepth + 2) / CHUNK_SIZE) * CHUNK_SIZE)
        : VIEW_DISTANCE * 2
      const near = current instanceof OrthographicCamera ? -far : 0.1
      if (current.far !== far || current.near !== near) {
        current.far = far
        current.near = near
        current.updateProjectionMatrix()
      }
      if (scene.fog instanceof Fog) {
        const fogRange = overview ? Math.max(VIEW_DISTANCE, 3 * extentDepth) : VIEW_DISTANCE
        scene.fog.near = fogRange / 3
        scene.fog.far = fogRange
      } else if (scene.fog instanceof FogExp2) {
        scene.fog.density = atmosphericHazeDensity(VIEW_DISTANCE, viewDepth)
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
      enabled={navigationActive && !flying}
      maxDistance={orbitLimit}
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
  organisationId,
  accountUsername,
  onLogout,
  onRestoreWorld,
  onCompassXYZChange,
  sharedControl,
  canManageAllDevices = false,
  worlds,
  onWorldChange,
  onDimensionChange,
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
  organisationId: number
  accountUsername?: string
  onLogout?: () => void
  onRestoreWorld?: (worldId: number, dimension: string) => Promise<void> | void
  onCompassXYZChange?: (value: boolean) => void
  sharedControl: boolean
  canManageAllDevices?: boolean
  worlds: Account['worlds']
  onWorldChange: (id: number) => void
  onDimensionChange?: (dimension: string) => void
  onCreateWorld?: (name: string, serverAddress?: string) => Promise<void>
} & WorkspaceProps): React.JSX.Element {
  const compass = useRef<SVGSVGElement>(null)
  const viewportScene = useRef<HTMLDivElement>(null)
  const blockTooltip = useRef<HTMLDivElement>(null)
  const fpsLabel = useRef<HTMLSpanElement>(null)
  const [statistics, setStatistics] = useState({ blocks: 0, turtles: 0, vertices: 0 })
  const [editorLoading, setEditorLoading] = useState(false)
  const [orthographic, setOrthographic] = useState(false)
  const [flyCamera, setFlyCamera] = useState(false)
  const stopFlying = useCallback(() => setFlyCamera(false), [])
  const [tool, setTool] = useState<ViewportTool>('cursor')
  const [workflowMode, setWorkflowMode] = useState<'build' | 'pathfinding' | null>(null)
  const [selectedGeometryMode, setSelectedGeometryMode] = useState<JobMode | null>(null)
  const [explorationElements, setExplorationElements] = useState<HTMLDivElement | null>(null)
  const [explorationTools, setExplorationTools] = useState<HTMLDivElement | null>(null)
  const [pathfindingPanel, setPathfindingPanel] = useState<HTMLDivElement | null>(null)
  const [pathfindingPanelRequest, setPathfindingPanelRequest] = useState(0)
  const [pathfindingSelection, setPathfindingSelection] =
    useState<{ id: number; shapeId?: string } | null>(null)
  const [buildMaterial, setBuildMaterial] = useState('')
  const [buildErase, setBuildErase] = useState(false)
  const [backgroundColor, setBackgroundColor] = useState<string | null>(null)
  const tickSpeed = worlds.find((world) => world.id === worldId)?.tick_speed ?? 20
  const renderedTurtles = useMemo(() => new globalThis.Map<number, Vector3>(), [worldId, dimension])
  const [selectedBlockTypes, setSelectedBlockTypes] = useState<string[]>([])
  const [terrainSection, setTerrainSection] = useState<Section | null>(null)
  const terrainCacheScope = JSON.stringify([
    controllerOrigin(), organisationId, controlUserId, worldId, dimension
  ])
  const world = useWorldStream(worldId, dimension, terrainSection, terrainCacheScope)
  const blockScope = `${controlUserId}:${worldId}:${dimension}:${world.visibilityEpoch}`
  const [blockSelection, setBlockSelection] = useState<{
    scope: string
    block: BlockData
    request: number
  } | null>(null)
  useEffect(() => setBlockSelection(null), [blockScope])
  useEffect(() => setSelectedBlockTypes([]), [blockScope])
  useLayoutEffect(() => {
    setStatistics({ blocks: 0, turtles: 0, vertices: 0 })
    setTerrainSection(null)
    setOrthographic(false)
    setFlyCamera(false)
    if (blockTooltip.current) {
      blockTooltip.current.hidden = true
      blockTooltip.current.textContent = ''
      delete blockTooltip.current.dataset.block
    }
  }, [blockScope])
  useEffect(() => setBackgroundColor(null), [controlUserId, worldId, dimension])
  const [explorerSearch, setExplorerSearch] = useState('')
  const [miningPanelDismissed, setMiningPanelDismissed] = useState(false)
  const [miningAction, setMiningAction] = useState<HTMLDivElement | null>(null)
  // Null follows the viewport's active draft, including a new draft before its first cube.
  const [miningSelection, setMiningSelection] = useState<string[] | null>(null)
  const cubeAnchor = useRef<(() => MinePoint) | null>(null)
  const [boxId, setBoxId] = useState<string>()
  const [brushActive, setBrushActive] = useState(false)
  const [elementMode, setElementMode] = useState<MiningElementMode>('face')
  const [display, setDisplay] = useState<MiningViewportDisplay>('shape')
  const [loopCutActive, setLoopCutActive] = useState(false)
  const [requestedTool, setRequestedTool] = useState<{ tool: MiningTool } | null>(null)
  const [quickToolSelection, setQuickToolSelection] = useState<{ scope: string; tool: QuickBlockTool }>()
  const [chunkActive, setChunkActive] = useState(false)
  const [chunks, setChunks] = useState<ChunkCoordinate[]>([])
  const deviceRectangle = useRef<HTMLDivElement>(null)
  const [chunkError, setChunkError] = useState('')
  const [chunkCommit, setChunkCommit] = useState<{ draftId: string; shapeId: string } | null>(null)
  const [chunkAnchorRevision, resetChunkAnchor] = useState(0)
  const paintChunks = useCallback((chunks: ChunkCoordinate[], mode: ChunkBrushMode) => {
    setChunks((current) => applyChunkBrush(current, chunks, mode))
    setChunkError('')
  }, [])
  const clearChunks = useCallback(() => {
    setChunks([])
    setChunkError('')
    resetChunkAnchor((revision) => revision + 1)
  }, [])
  const [viewportMenu, setViewportMenu] = useState<MiningViewportMenu | null>(null)
  const viewportMenuLabel =
    viewportMenu?.kind === 'shape' ? 'Selected cube actions' : 'Viewport add menu'
  const [gestureStatus, setGestureStatus] = useState('')
  const gesturePreview = useRef(false)
  const previewOpening = useRef(false)
  const [area, setArea] = useState<AreaDraft | null>(null)
  const nextAreaId = useRef(0)
  useEffect(() => {
    setTool('cursor')
    setWorkflowMode(null)
    setSelectedGeometryMode(null)
    setPathfindingSelection(null)
    setSelectedBlockTypes([])
    setArea(null)
  }, [controlUserId, worldId, dimension])
  const navigation = useRef<((request: CameraNavigationRequest) => void) | null>(null)
  const jobFocusRequest = useRef<AbortController>(null)
  const frameHovered = useRef<(() => boolean) | null>(null)
  const navigate = useCallback(
    (request: CameraNavigationRequest) => {
      jobFocusRequest.current?.abort()
      stopFlying()
      navigation.current?.(request)
    },
    [stopFlying]
  )
  const assetsLoading = useProgress((state) => state.active)
  const [view, setView] = useState<{
    direction: CompassDirection
    toggleOpposite?: boolean
  } | null>(null)
  const terrainIndex = blockSelection?.scope === blockScope ? blockIndex(world.blocks) : null
  const selectedBlock =
    terrainIndex && blockSelection ? indexedBlock(terrainIndex, blockSelection.block) : undefined
  const inferredBlockState =
    terrainIndex && selectedBlock
      ? inferAttachmentState(blockForRendering(selectedBlock), (x, y, z) => {
          const neighbor = observedNeighbor(terrainIndex, { x, y, z })
          return neighbor ? blockForRendering(neighbor) : neighbor
        })
      : undefined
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
  const shadowLight = useRef<DirectionalLight>(null)
  const invalidateShadows = useCallback(() => {
    const light = shadowLight.current
    if (light?.castShadow) light.shadow.needsUpdate = true
  }, [])
  const lookAtSky = useCallback(() => {
    const { sun } = daylightAt(lightingTime)
    const side = sun[1] < 0 ? -1 : 1
    navigate({
      type: 'look',
      direction: [sun[0] * side, Math.max(0.04, sun[1] * side), sun[2] * side]
    })
  }, [lightingTime, navigate])
  // Deliberately exclude visibilityEpoch: stream reconnects must not forget user choices.
  const [visibility, updateVisibility] = useStoredPreference(
    visibilityStorageKey(controllerOrigin(), controlUserId, worldId, dimension),
    parseVisibilityPreferences,
    serializeVisibilityPreferences
  )
  const toggleJobVisibility = (key: string, defaultVisible = true): void => {
    updateVisibility((current) => {
      const jobs = { ...current.jobs }
      const visible = !(jobs[key] ?? defaultVisible)
      if (visible === defaultVisible) delete jobs[key]
      else jobs[key] = visible
      return { ...current, jobs }
    })
  }
  const buildDraftVisible = (id: string): boolean => visibility.jobs[`build-draft:${id}`] ?? true
  // Submitted plans are opt-in overlays so existing builds do not cover the map.
  const buildJobVisible = (id: number): boolean => visibility.jobs[`build-job:${id}`] ?? false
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
  const focusTurtle = (computer: ComputerData): void => {
    jobFocusRequest.current?.abort()
    stopFlying()
    setSelectedId(computer.id)
    const { x, y, z } = renderedTurtles.get(computer.id) ?? computer
    setFocus({ x, y, z, request: Date.now() })
  }
  const focusBlock = useCallback(
    (block: BlockData): void => {
      jobFocusRequest.current?.abort()
      stopFlying()
      setFocus({ x: block.x, y: block.y, z: block.z, request: performance.now() })
    },
    [stopFlying]
  )
  const manualTurtle = turtles.find((computer) => computer.id === selectedId)
  const [routeIds, setRouteIds] = useState<number[]>([])
  const routeHandles = useRef(new globalThis.Map<number, RouteToolHandle>())
  const selectedTurtleRef = useRef(manualTurtle?.id)
  selectedTurtleRef.current = manualTurtle?.id
  const [handoffError, setHandoffError] = useState('')
  const notifications = useApplicationNotices()
  const fullscreen = useViewportFullscreen(
    viewportScene,
    workspaceView === 'viewport' && !accountOpen,
    notifications.notify
  )
  const manualAvailable = Boolean(
    manualTurtle &&
      world.status === 'live' &&
      manualTurtle.online &&
      manualTurtle.manual_control &&
      manualTurtle.program_control &&
      (manualTurtle.owner_id === controlUserId || sharedControl)
  )
  const scope = new URLSearchParams({ world_id: String(worldId), dimension }).toString()
  const viewportScope = `${controllerOrigin()}:${controlUserId}:${scope}`
  const [renaming, setRenaming] = useState<ExplorerRenameTarget | null>(null)
  const [deletingJob, setDeletingJob] = useState<ExplorerJobDeleteTarget | null>(null)
  useLayoutEffect(() => {
    setRenaming(null)
    setDeletingJob(null)
  }, [viewportScope])
  const canManageDevice = useCallback((computerId: number): boolean =>
    canManageAllDevices || world.computers.some(({ id, owner_id }) =>
      id === computerId && owner_id === controlUserId
    ), [canManageAllDevices, world.computers, controlUserId])
  const explorationDraftScope = { controller: controllerOrigin(), accountId: controlUserId, worldId, dimension }
  const pathfinding = useSharedPathfindingJobs(viewportScope, worldId > 0 ? scope : '')
  const pathfindingJob = pathfinding.jobs.find(({ id }) => id === pathfindingSelection?.id)
  const hiddenDrafts = visibility.drafts
  const manual = useManualControl({
    contextKey: `${controlUserId}:${worldId}:${dimension}`,
    computer: manualTurtle,
    available: manualAvailable,
    enabled: workspaceView === 'viewport',
    scope
  })
  const manualMode = manual.phase !== 'off'
  const miningTool = !manualMode && !workflowMode && tool === 'mine'
  const miningActive = miningTool && workspaceView === 'viewport'
  const draftViewportActive =
    !manualMode && !workflowMode && workspaceView === 'viewport' && tool !== 'route'
  const building = useBuildWorkflow(viewportScope, worldId > 0 ? scope : '', turtles)
  const buildTurtle = building.assignedTurtle
  const currentBuildMaterial =
    building.materials.includes(buildMaterial) &&
    (!buildTurtle || Object.values(buildTurtle.inventory ?? {}).some((item) => item.name === buildMaterial))
      ? buildMaterial
      : ''
  useEffect(() => {
    setBuildMaterial('')
    setBuildErase(false)
  }, [blockScope, building.selectedId, buildTurtle?.id])
  const draft = useScopedMiningDraft(
    worldId
      ? { controller: controllerOrigin(), accountId: controlUserId, worldId, dimension }
      : null,
    !manualMode && workspaceView === 'viewport'
  )
  const draftFolderKeys = useMemo(() => new Set([
    ...draft.drafts.map(({ id }) => folderItemKey({ kind: 'mining-draft', id })),
    ...building.drafts.map(({ id }) => folderItemKey({ kind: 'build-draft', id }))
  ]), [draft.drafts, building.drafts])
  const folders = useExplorerFolders(worldId, dimension, { ownerId: controlUserId, draftKeys: draftFolderKeys })
  const hiddenIds = hiddenComputerIds(visibility, folders.folders)
  const visibleComputers = world.computers.filter((computer) => !hiddenIds.includes(computer.id))
  const viewportVisibility = {
    hiddenIds,
    hiddenFolderIds: visibility.hiddenFolders,
    toggle: (ids: number[]): void =>
      updateVisibility((current) =>
        setComputerVisibility(
          current,
          ids,
          ids.some((id) => hiddenComputerIds(current, folders.folders).includes(id))
        )
      ),
    toggleFolder: (id: number, ids: number[]): void =>
      updateVisibility((current) => {
        // Search may filter the Explorer row's descendants; a folder toggle still
        // applies to its complete device membership.
        const members = folders.folders.find((folder) => folder.id === id)?.computer_ids ?? ids
        const hidden = new Set(hiddenComputerIds(current, folders.folders))
        return setFolderVisibility(
          current,
          id,
          members,
          members.length
            ? members.some((device) => hidden.has(device))
            : current.hiddenFolders.includes(id)
        )
      })
  }
  const fileSavedDraft = useRef<(
    item: ExplorerDraftItem, job: { kind: 'build' | 'mining'; id: number }
  ) => void>(() => {})
  fileSavedDraft.current = (item, job) => {
    const folderId = folders.draftFolderIds[folderItemKey(item)]
    if (folderId === undefined) return
    void folders.move([job], folderId).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : 'Please try moving it again.'
      notifications.notify(`The job was saved, but could not be moved to its Explorer folder. ${reason}`)
    })
  }
  const inMiningMode = draft.mode === 'mining'
  const interactionMode: InteractionMode = workflowMode ?? (inMiningMode ? 'mining' : 'object')
  const pathfindingActive = interactionMode === 'pathfinding' && !manualMode && workspaceView === 'viewport'
  const pathfindingRows = usePathfindingExplorerRows(world.computers, pathfinding.jobs)
  const selectedPathfindingRow = pathfindingRows.find(({ id }) => id === pathfindingSelection?.id)
  const displayedPathfindingJobs = useMemo(() => pathfinding.jobs.map((job) => {
    const region = pathfinding.regionUpdates.get(job.id)?.change.region
    return !job.active && job.can_edit && region !== undefined ? { ...job, region } : job
  }), [pathfinding.jobs, pathfinding.regionUpdates])
  const visiblePathfindingJobs = useMemo(() =>
    displayedPathfindingJobs.filter(({ id }) => visibility.jobs[pathfindingExplorerKey(id)] !== false),
    [displayedPathfindingJobs, visibility.jobs])
  const sharedExploration = pathfindingActive && pathfindingJob
  const showPathfindingTools = !!sharedExploration
  const buildingActive = interactionMode === 'build' && !manualMode && workspaceView === 'viewport'
  const activeDraft = draft.activeDraft
  const activeVisibility = activeDraft && hiddenDrafts?.get(activeDraft.id)
  const showActiveDraft = !!activeDraft && activeVisibility !== 'all'
  const hiddenActiveShapes = activeVisibility === 'all' ? undefined : activeVisibility
  const draftReference = draft.reference
  const activeDraftKey = activeDraft && `mining-draft:${activeDraft.id}`
  const unpublishedDraft = !!activeDraft && !activeDraft.listed && !activeDraft.shapes.length
  const visibleDraft =
    !!activeDraft && (unpublishedDraft || matchesExplorerName(activeDraft.name, explorerSearch))
  const { hidden: hiddenMiningJobs, hide: hideMiningJobs } = useHiddenMiningJobs(
    controlUserId,
    scope
  )
  const canProspect = miningActive && inMiningMode && !!manualTurtle && !draft.previewOpen && !area
  const mining = useMiningJobs(
    worldId > 0 ? scope : '',
    (miningActive && visibleDraft) || (!miningPanelDismissed && canProspect),
    controlUserId,
    { showOverlays: draftViewportActive, removedJobs: hiddenMiningJobs }
  )
  const runningJobs = useMemo(() => {
    const jobs = new globalThis.Map<number, ExplorerRunningJob>()
    for (const job of building.jobs) {
      if (job.status === 'running')
        jobs.set(job.computer_id, {
          mode: 'build',
          id: job.id,
          name: buildJobName(job),
          progress: job
        })
    }
    for (const job of mining.jobs ?? []) {
      if (job.status === 'running')
        jobs.set(job.computer_id, {
          mode: 'mining',
          id: job.id,
          name: miningJobName(job),
          progress: job
        })
    }
    for (const job of pathfinding.jobs) {
      if (job.active && job.active_computer_id != null)
        jobs.set(job.active_computer_id, {
          mode: 'pathfinding',
          id: job.id,
          name: pathfindingJobName(job)
        })
    }
    return jobs
  }, [building.jobs, mining.jobs, pathfinding.jobs])
  const turtleMining = useTurtleMiningWorkflow(viewportScope, manualTurtle, mining, (id) => {
    setMiningSelection([`mining-job:${id}`])
  })
  const depositSelected = !!turtleMining.depositMarker?.selected
  const miningDeposit = activeDraft?.computerId === undefined
    ? undefined : turtleMining.getPoint(activeDraft.computerId)
  const draftRowsSelectable = !manualMode && workspaceView === 'viewport' &&
    tool !== 'route' && !draft.previewOpen && !area
  const draftRowsEditable = draftRowsSelectable && !workflowMode
  const draftRows = useMemo<Extract<MiningExplorerRow, { kind: 'draft' }>[]>(
    () =>
      draft.drafts.flatMap((job) => {
        if (!job.listed && !job.shapes.length) return []
        const visibility = hiddenDrafts?.get(job.id)
        const hiddenShapeCount =
          visibility && visibility !== 'all'
            ? job.shapes.filter(({ id }) => visibility.has(id)).length
            : 0
        return [
          {
            key: `mining-draft:${job.id}`,
            name: job.name,
            id: job.id,
            kind: 'draft',
            visible:
              visibility !== 'all' && (!hiddenShapeCount || hiddenShapeCount < job.shapes.length),
            hiddenShapeCount,
            visibilityDisabled: job.id === draft.selectedId && draft.previewOpen,
            disabled: !draftRowsSelectable,
            canRename: !manualMode && workspaceView === 'viewport' && !mining.pending &&
              !(draft.previewOpen && draft.selectedId === job.id),
            removable: draftRowsEditable
          }
        ]
      }),
    [draft.drafts, draft.previewOpen, draft.selectedId, draftRowsEditable, draftRowsSelectable, hiddenDrafts,
      manualMode, mining.pending, workspaceView]
  )
  const jobRows = useMemo<Extract<MiningExplorerRow, { kind: 'job' }>[]>(
    () =>
      (mining.jobs ?? [])
        .filter((job) => !canRemoveMiningJob(job.status) || !hiddenMiningJobs.has(job.id))
        .sort((a, b) => a.id - b.id)
        .map((job) => {
          const region = mining.regions.get(job.id)
          return {
            key: `mining-job:${job.id}`,
            name: miningJobName(job),
            id: job.id,
            kind: 'job',
            visible: !mining.hiddenRegions.has(job.id),
            visibilityError: region && 'error' in region ? region.error : undefined,
            removable: canRemoveMiningJob(job.status),
            canRename: canManageDevice(job.computer_id)
          }
        }),
    [mining.jobs, mining.regions, mining.hiddenRegions, hiddenMiningJobs, canManageDevice]
  )
  const visibleJobRegions = jobRows.flatMap(({ key, id, name, visible }) => {
    const region = visible ? mining.regions.get(id) : undefined
    return region && 'runs' in region ? [{ key, name, runs: region.runs }] : []
  })
  const miningRows = useMemo(() => [...jobRows, ...draftRows], [jobRows, draftRows])
  const selectedMining = miningRows.filter(({ key }) =>
    miningSelection ? miningSelection.includes(key) : key === activeDraftKey
  )
  const miningIcon = selectedMining.some(({ name }) => matchesExplorerName(name, explorerSearch))
  const miningOpen =
    miningTool &&
    (draft.previewOpen ||
      (!miningPanelDismissed && (miningIcon || unpublishedDraft || canProspect)))
  const selectedJobs = (mining.jobs ?? [])
    .filter(({ id }) => selectedMining.some((row) => row.kind === 'job' && row.id === id))
    .sort((a, b) => a.id - b.id)
  const selectedDraftCount = selectedMining.filter(({ kind }) => kind === 'draft').length
  const assignmentJobs: TurtleAssignmentJob[] = [
    ...draft.drafts.filter(({ listed, shapes }) => listed || shapes.length).map((job) => ({
      id: job.id,
      kind: 'mining' as const,
      name: job.name,
      assignedTurtleIds: job.computerId === undefined ? [] : [job.computerId]
    })),
    ...building.drafts.map((job) => ({
      id: job.id,
      kind: 'build' as const,
      name: job.name,
      assignedTurtleIds: job.computerId === undefined ? [] : [job.computerId]
    })),
    ...pathfinding.jobs.map((job) => ({
      id: job.id,
      kind: 'pathfinding' as const,
      name: pathfindingJobName(job),
      assignedTurtleIds: job.computer_ids
    })),
    ...(mining.jobs ?? []).filter((job) => !canRemoveMiningJob(job.status)).map((job) => ({
      id: job.id,
      kind: 'mining' as const,
      name: miningJobName(job),
      assignedTurtleIds: [job.computer_id],
      unavailable: 'Submitted jobs stay with their assigned turtle.'
    })),
    ...building.jobs.filter((job) => !['completed', 'cancelled', 'failed'].includes(job.status))
      .map((job) => ({
        id: job.id,
        kind: 'build' as const,
        name: buildJobName(job),
        assignedTurtleIds: [job.computer_id],
        unavailable: 'Submitted jobs stay with their assigned turtle.'
      }))
  ]
  const assignMiningDraft = (id: string, computerId?: number): void => {
    if (mining.pending || draft.previewOpen || gesturePreview.current || previewOpening.current)
      throw new Error('Finish the current Mining action or preview before changing assignments.')
    draft.assignDraft(id, computerId)
  }
  const updateAssignment = (
    job: TurtleAssignmentJob, turtleId: number, assign: boolean
  ): void | Promise<void> => {
    const turtle = turtles.find(({ id }) => id === turtleId)
    if (!turtle || (turtle.owner_id !== controlUserId && !sharedControl))
      throw new Error('You do not have permission to assign this turtle.')
    if (!canEditJobs || job.unavailable)
      throw new Error(job.unavailable ?? 'This job is no longer available to assign.')
    if (job.kind === 'pathfinding' && typeof job.id === 'number')
      return pathfinding.assign(turtleId, assign ? job.id : null)
    if (typeof job.id !== 'string') throw new Error('This job is no longer available to assign.')
    const nextId = assign ? turtleId : undefined
    if (job.kind === 'build') {
      if (!building.assignDraft(job.id, nextId)) throw new Error('The Build draft is unavailable.')
    } else if (job.kind === 'mining') assignMiningDraft(job.id, nextId)
  }
  useLayoutEffect(() => {
    previewOpening.current = false
  }, [draftReference, draft.previewOpen])
  const draftVersion = draftReference && { id: draftReference.draft.id, revision: draftReference }
  const currentArea = !area || (area.reference === draftReference && !draft.previewOpen)
  const openExactArea = (kind: AreaDraft['kind'], pin: PinnedMiningArea): void => {
    if (
      !draftReference ||
      pin.draft.revision !== draftReference ||
      !draft.isCurrent(draftReference) ||
      previewOpening.current ||
      gesturePreview.current
    )
      return
    const base = { id: ++nextAreaId.current, pin, reference: draftReference }
    setBrushActive(false)
    setArea(
      kind === 'search'
        ? { ...base, kind }
        : { ...base, kind, policy: { include: [], exclude: [] } }
    )
  }
  const quarryPlan = useMemo(() => {
    if (area?.kind !== 'quarry') return undefined
    return { ...area.pin.region, block_policy: area.policy }
  }, [area])
  const pinnedArea: PinnedMiningArea | undefined =
    draftVersion && activeDraft && draft.areaRuns
      ? { draft: draftVersion, region: { runs: draft.areaRuns }, name: activeDraft.name }
      : undefined
  const reviewDraft: MiningDraftForReview | undefined = !area
    ? draft.mineSelection && draftVersion && activeDraft
      ? {
          kind: 'mine',
          selection: draft.mineSelection,
          draft: draftVersion,
          name: activeDraft.name,
          previewOpen: draft.previewOpen
        }
      : undefined
    : quarryPlan && currentArea
      ? {
          kind: 'quarry',
          plan: quarryPlan,
          draft: area.pin.draft,
          name: area.pin.name,
          previewOpen: draft.previewOpen
        }
      : undefined
  const reviewReference = area?.reference ?? draftReference
  const isReviewCurrent = (): boolean =>
    miningActive &&
    visibleDraft &&
    !previewOpening.current &&
    !gesturePreview.current &&
    (!reviewReference || draft.isCurrent(reviewReference))
  const worldName = worlds.find((entry) => entry.id === worldId)?.name ?? `World #${worldId}`
  const activeShape =
    activeDraft?.shapes.find(
      ({ id }) => id === draft.editorSelection.shapeId && !hiddenActiveShapes?.has(id)
    ) ??
    (draft.mode === 'object'
      ? activeDraft?.shapes.find(({ id }) => !hiddenActiveShapes?.has(id))
      : undefined)
  const selectedElement = draft.editorSelection.element
  const selectedFace = selectedElement?.kind === 'face' ? selectedElement.index : undefined
  const canEditJobs = !manualMode && workspaceView === 'viewport' && worldId > 0 && !accountOpen
  useLayoutEffect(() => () => jobFocusRequest.current?.abort(), [viewportScope, canEditJobs])
  const frameJob = async (item: ExplorerJobItem, name: string): Promise<void> => {
    if (!canEditJobs) return
    jobFocusRequest.current?.abort()
    const request = new AbortController()
    jobFocusRequest.current = request
    const { signal } = request
    try {
      let bounds = new Box3()
      let turtleId: number | undefined
      switch (item.kind) {
        case 'pathfinding': {
          const job = displayedPathfindingJobs.find(({ id }) => id === item.id)
          if (job) {
            bounds = pathfindingJobBounds(job.region)
            turtleId = job.active_computer_id ?? job.computer_ids[0]
          }
          break
        }
        case 'mining-draft': {
          const plan = draft.drafts.find(({ id }) => id === item.id)
          if (plan) {
            bounds = miningDraftBounds(plan)
            turtleId = plan.computerId
          }
          break
        }
        case 'build-draft': {
          const plan = building.drafts.find(({ id }) => id === item.id)
          if (plan) {
            bounds = jobBlockBounds(plan.blocks)
            turtleId = plan.computerId
          }
          break
        }
        case 'mining': {
          const { lower, upper } = await api<{ lower: MinePoint; upper: MinePoint }>(
            `/mining/jobs/${item.id}/bounds?${scope}`, 'GET', undefined, undefined, signal
          )
          bounds = jobBlockBounds([lower, upper])
          break
        }
        case 'build': {
          const { blocks } = await api<{ blocks: BuildBlock[] }>(
            `/building/jobs/${item.id}/plan?${scope}`, 'GET', undefined, undefined, signal
          )
          bounds = jobBlockBounds(blocks)
          break
        }
      }
      if (signal.aborted) return
      if (bounds.isEmpty() && turtleId !== undefined) {
        const turtle = renderedTurtles.get(turtleId) ?? turtles.find(({ id }) => id === turtleId)
        if (turtle) bounds = jobBlockBounds([turtle])
      }
      if (bounds.isEmpty()) notifications.notify(`${name} has no work area to frame yet.`)
      else navigate({ type: 'frameBounds', bounds })
    } catch (error) {
      if (!signal.aborted) {
        const reason = error instanceof Error ? error.message : 'Job geometry unavailable'
        notifications.notify(`Could not frame ${name}: ${reason}`)
      }
    } finally {
      if (jobFocusRequest.current === request) jobFocusRequest.current = null
    }
  }
  const canEnterMining =
    canEditJobs && !area && !depositSelected && selectedGeometryMode === 'mining' && showActiveDraft &&
    !!draft.editorSelection.shapeId && !!activeShape
  const canEditGeometry = miningActive && !area && inMiningMode && !!activeDraft
  const canTransformGeometry = draftViewportActive && !area && showActiveDraft && !!activeShape
  const faceTools = inMiningMode && elementMode === 'face'
  const canUseTransform =
    canTransformGeometry &&
    !depositSelected &&
    !draft.previewOpen &&
    !brushActive &&
    !chunkActive &&
    (!faceTools || selectedFace !== undefined)
  const canDuplicate =
    canTransformGeometry &&
    !depositSelected &&
    !!activeDraft &&
    !draft.previewOpen &&
    activeDraft.shapes.length < MINE_LIMITS.cubes
  const changeDraftVisibility = (id: string, hide?: 'all' | { shapeId: string }): boolean => {
    if (
      id === draft.selectedId &&
      (draft.previewOpen || previewOpening.current || gesturePreview.current)
    )
      return false
    const shapes = draft.drafts.find((job) => job.id === id)?.shapes
    updateVisibility((current) => {
      const hidden = new globalThis.Map(current.drafts)
      const visibility = hidden.get(id)
      if (hide === 'all') hidden.set(id, 'all')
      else if (hide) {
        if (visibility !== 'all') hidden.set(id, new Set([...(visibility ?? []), hide.shapeId]))
      } else if (visibility === 'all' || shapes?.some((shape) => visibility?.has(shape.id))) {
        hidden.delete(id)
      } else hidden.set(id, 'all')
      return { ...current, drafts: hidden }
    })
    return true
  }
  const defaultCubeAnchor = (): MinePoint => cubeAnchor.current?.() ?? { x: 0, y: SEA_LEVEL, z: 0 }
  const boxCandidate = draft.preview?.shapes?.find(({ id }) => id === boxId)
  const stageBox = (shape: MiningShape): void => {
    if (
      !canEditGeometry ||
      !activeDraft ||
      draft.previewOpen ||
      previewOpening.current ||
      gesturePreview.current
    )
      return
    const exists = activeDraft.shapes.some(({ id }) => id === shape.id)
    const shapes = exists
      ? activeDraft.shapes.map((old) => (old.id === shape.id ? shape : old))
      : [...activeDraft.shapes, shape]
    setBrushActive(false)
    setChunkActive(false)
    setBoxId(shape.id)
    previewOpening.current = true
    draft.stageGeometry(shapes, shape.id)
  }
  const addCubePreview = (): void => {
    if (!activeDraft || activeDraft.shapes.length >= MINE_LIMITS.cubes) return
    const { lower, upper, block_types } = newMineCuboid(defaultCubeAnchor())
    stageBox({ id: newMiningId(), geometry: { kind: 'box', lower, upper }, block_types })
  }
  const canAddCube =
    canEditGeometry && !draft.previewOpen && activeDraft.shapes.length < MINE_LIMITS.cubes
  const addCube = (): void => {
    if (!canAddCube || previewOpening.current || gesturePreview.current) return
    setBrushActive(false)
    setChunkActive(false)
    draft.addBox(defaultCubeAnchor())
    setSelectedGeometryMode('mining')
  }
  const changeBox = (cube: MineCuboid): void => {
    if (!draft.preview?.shapes || !boxCandidate) return
    const { lower, upper, block_types } = cube
    draft.stageGeometry(
      draft.preview.shapes.map((shape) =>
        shape.id === boxCandidate.id
          ? { ...shape, geometry: { kind: 'box', lower, upper }, block_types }
          : shape
      ),
      boxCandidate.id
    )
  }
  const boxEditor: MiningBoxEditor | undefined =
    boxCandidate?.geometry.kind === 'box'
      ? {
          id: boxCandidate.id,
          cube: { ...boxCandidate.geometry, block_types: boxCandidate.block_types },
          editing: activeDraft?.shapes.some(({ id }) => id === boxCandidate.id) ?? false,
          change: changeBox,
          save: () => {
            setBrushActive(false)
            draft.commitPreview()
            setSelectedGeometryMode('mining')
          },
          close: () => {
            setBrushActive(false)
            draft.cancelPreview()
          }
        }
      : undefined
  const chooseBrush = (brush: MineBrush): void => {
    const active = !brushActive || draft.brush !== brush
    setBrushActive(active)
    if (active) {
      setLoopCutActive(false)
      setChunkActive(false)
    }
    draft.setBrush(active ? brush : 'paint')
  }
  const blockPick = useRef<(block: BlockData) => void>(() => {})
  useLayoutEffect(() => {
    blockPick.current = (block) => {
      if (draft.brush !== 'eyedropper') {
        draft.pick(block)
        return
      }
      if (boxEditor && validBlockId(block.name)) {
        const types = [...new Set([...(boxEditor.cube.block_types ?? []), block.name])]
        if (types.length <= MINE_LIMITS.points)
          boxEditor.change({ ...boxEditor.cube, block_types: types })
      } else draft.pick(block)
      setBrushActive(false)
      draft.setBrush('paint')
    }
  })
  const pickMiningBlock = useCallback((block: BlockData) => blockPick.current(block), [])
  const canLeaveMining = (): boolean => {
    if (
      draft.previewOpen ||
      previewOpening.current ||
      gesturePreview.current ||
      draft.hasOpenBoundaries
    ) {
      draft.setMode('object')
      return false
    }
    return true
  }
  const changeMode = (mode: MiningViewportMode): boolean => {
    if (mode === 'mining' && !canEnterMining) return false
    if (mode === 'object' && !canLeaveMining()) return false
    setWorkflowMode(null)
    setBrushActive(false)
    setLoopCutActive(false)
    setChunkActive(false)
    if (mode === 'mining') {
      setMiningPanelDismissed(false)
      setTool('mine')
    }
    draft.setMode(mode)
    return true
  }
  const changeTool = (next: ViewportTool): boolean => {
    const keepExploration = next === 'route' && workflowMode === 'pathfinding'
    if (next !== 'mine') {
      if (!changeMode('object')) return false
      setArea(null)
    }
    setWorkflowMode(keepExploration ? 'pathfinding' : null)
    setQuickToolSelection(undefined)
    setTool(next)
    return true
  }
  const changeInteractionMode = (next: InteractionMode): boolean => {
    if (manualMode || workspaceView !== 'viewport' || accountOpen) return false
    if (next === 'mining') return changeMode('mining')
    if (!changeTool('cursor')) return false
    if (next === 'build' || next === 'pathfinding') setWorkflowMode(next)
    stopFlying()
    return true
  }
  const activateExploration = (): void => {
    setTool('cursor')
  }
  const routeTurtleId = tool === 'route' ? manualTurtle?.id : undefined
  useEffect(() => {
    if (routeTurtleId !== undefined)
      setRouteIds((ids) => (ids.includes(routeTurtleId) ? ids : [...ids, routeTurtleId]))
  }, [routeTurtleId])
  const selectBlock = (block: BlockData): void => {
    if (!changeTool('cursor')) return
    manual.exit()
    setSelectedGeometryMode(null)
    setBlockSelection({ scope: blockScope, block, request: performance.now() })
  }
  const canAddJob = (mode: JobMode): boolean =>
    canEditJobs && !flying && !draft.previewOpen && !gesturePreview.current &&
    !previewOpening.current && !draft.hasOpenBoundaries &&
    (mode !== 'build' || !building.pending) && (mode !== 'pathfinding' || !pathfinding.pending)
  const createMiningDraft = (): boolean => {
    if (!canAddJob('mining')) return false
    stopFlying()
    setArea(null)
    setBlockSelection(null)
    setSelectedGeometryMode(null)
    setElementMode('face')
    turtleMining.depositMarker?.select(false)
    draft.createDraft(undefined, true)
    setMiningSelection(null)
    setMiningPanelDismissed(false)
    setWorkflowMode(null)
    setTool('mine')
    return true
  }
  const startMiningDraft = (): void => {
    createMiningDraft()
  }
  const openPathfindingJob = (id: number): boolean => {
    if (!changeInteractionMode('pathfinding')) return false
    setPathfindingSelection((selection) => selection?.id === id ? selection : { id })
    setBlockSelection(null)
    setSelectedGeometryMode(null)
    setPathfindingPanelRequest((request) => request + 1)
    return true
  }
  const openCurrentPathfindingJob = useRef(openPathfindingJob)
  openCurrentPathfindingJob.current = openPathfindingJob
  const deletePathfindingJob = (row: PathfindingExplorerRow): ExplorerJobDeleteAction | undefined => {
    if (!row.canEdit) return
    const unavailable = row.active ? 'Pause exploration before deleting this job.'
      : pathfinding.pending ? 'Wait for the current Pathfinding request.' : undefined
    return {
      unavailable,
      open: (returnFocus) => {
        if (unavailable) {
          notifications.notify(unavailable)
          return
        }
        setDeletingJob({
          name: row.name,
          description: 'This clears the job’s bounds and unassigns its turtles. Mapped blocks stay.',
          returnFocus,
          remove: async () => {
            await pathfinding.deleteJob(row.id)
            setPathfindingSelection((selection) => selection?.id === row.id ? null : selection)
            folders.reload()
          }
        })
      }
    }
  }
  const buildRows: BuildExplorerRow[] = [
    ...building.drafts.map((row): BuildExplorerRow => {
      const computer = turtles.find(({ id }) => id === row.computerId)
      const detail = row.computerId === undefined ? 'Unassigned'
        : `${computer?.label || 'Turtle'} #${row.computerId}`
      return {
        kind: 'draft',
        id: row.id,
        name: row.name,
        detail,
        searchText: `${row.name} Build draft job ${detail}`,
        visible: buildDraftVisible(row.id),
        onToggleVisibility: () => toggleJobVisibility(`build-draft:${row.id}`),
        active: building.selectedId === row.id,
        onOpen: () => {
          if (!changeInteractionMode('build')) return
          building.selectDraft(row.id)
          setBlockSelection(null)
          setSelectedGeometryMode(null)
        },
        rename: building.pending ? undefined : () => setRenaming({
          kind: 'job', name: row.name, maxLength: 120,
          save: (name) => building.renameDraft(row.id, name)
        }),
        deleteJob: {
          unavailable: building.pending ? 'Wait for the current Build request.' : undefined,
          open: () => setDeletingJob({
            name: row.name,
            description: 'The planned holograms will be removed.',
            remove: () => building.deleteDraft(row.id)
          })
        }
      }
    }),
    ...building.jobs.map((job): BuildExplorerRow => {
      const name = buildJobName(job)
      const detail = `Turtle #${job.computer_id} · ${job.placed}/${job.total} · ${job.status}`
      const manageable = canManageDevice(job.computer_id)
      return {
        kind: 'job',
        id: job.id,
        name,
        detail,
        searchText: `${name} Build #${job.id} ${detail}`,
        visible: buildJobVisible(job.id),
        onToggleVisibility: () => toggleJobVisibility(`build-job:${job.id}`, false),
        rename: manageable ? () => setRenaming({
          kind: 'job', name, maxLength: 120,
          save: (nextName) => building.renameJob(job.id, nextName)
        }) : undefined,
        deleteJob: manageable ? {
          unavailable: !buildJobFinished(job) ? 'Finish or cancel Build before deleting this job.'
            : building.pending ? 'Wait for the current Build request.' : undefined,
          open: () => setDeletingJob({
            name,
            description: 'Blocks the turtle placed will stay.',
            remove: async () => {
              await building.deleteJob(job.id)
              folders.reload()
            }
          })
        } : undefined,
        details: <BuildJobDetails job={job} service={building} onFocus={() => {
          const turtle = turtles.find(({ id }) => id === job.computer_id)
          if (turtle) focusTurtle(turtle)
        }} />
      }
    })
  ]
  const addJob = (mode: JobMode): void => {
    if (!canAddJob(mode)) return
    if (mode === 'mining') {
      if (!createMiningDraft()) return
    } else if (mode === 'pathfinding') {
      void pathfinding.create().then((job) => {
        openCurrentPathfindingJob.current(job.id)
      }, (error: unknown) => {
        if (!(error instanceof Error && error.name === 'AbortError'))
          notifications.notify(error instanceof Error ? error.message : 'Could not create Pathfinding job.')
      })
    } else {
      if (!changeInteractionMode('build')) return
      building.createDraft()
      setSelectedGeometryMode(null)
    }
    setExplorerSearch('')
  }
  const editableDraftId = (keys: string[]): string | null => {
    const selectedDrafts = draftRows.filter((row) => keys.includes(row.key))
    return selectedDrafts.length === 1 ? selectedDrafts[0].id : null
  }
  const selectMiningRows = (keys: string[], enterMining = false): void => {
    const nextDraft = editableDraftId(keys)
    const nextMode = enterMining && nextDraft ? 'mining' : draft.mode
    if (nextDraft !== draft.selectedId || nextMode !== draft.mode) {
      draft.selectDraft(nextDraft, undefined, nextMode)
      setArea(null)
    }
    setMiningSelection(keys)
  }
  const changeMiningSelection = (
    pickedKeys: string[],
    deviceIds: number[],
    otherJobCount: number
  ): boolean => {
    const keys =
      !otherJobCount && !pickedKeys.length && deviceIds.length === 1 && inMiningMode && activeDraftKey
        ? [activeDraftKey]
        : pickedKeys
    const nextDraft = editableDraftId(keys)
    const enterMining = !!nextDraft && keys.length === 1 && !otherJobCount && canEditJobs
    const devicesChanged =
      deviceIds.length !== selection.ids.length ||
      deviceIds.some((id) => !selection.ids.includes(id))
    if (
      (nextDraft !== draft.selectedId || devicesChanged) &&
      (draft.previewOpen ||
        previewOpening.current ||
        gesturePreview.current ||
        (!nextDraft && inMiningMode && !canLeaveMining()))
    )
      return false
    selection.selectMany(
      nextDraft && manualTurtle && !deviceIds.length ? [manualTurtle.id] : deviceIds
    )
    setBlockSelection(null)
    turtleMining.depositMarker?.select(false)
    selectMiningRows(keys, enterMining)
    if (keys.length && !otherJobCount) {
      manual.exit()
      setMiningPanelDismissed(false)
      setWorkflowMode(null)
      setTool('mine')
      setSelectedGeometryMode(null)
    } else if (!inMiningMode && miningTool) setTool('cursor')
    return true
  }
  const openRunningJob = ({ mode, id, name }: ExplorerRunningJob): boolean => {
    if (!canEditJobs) return false
    if (mode === 'pathfinding') return openPathfindingJob(id)
    if (
      mode !== 'mining' ||
      !canLeaveMining() ||
      !changeMiningSelection([`mining-job:${id}`], selection.ids, 0)
    )
      return false
    if (!matchesExplorerName(name, explorerSearch)) setExplorerSearch('')
    return true
  }
  const applyMiningRemoval = useRef<(rows: readonly MiningExplorerRow[]) => void>(() => {})
  applyMiningRemoval.current = (rows) => {
    const removedKeys = new Set(rows.map(({ key }) => key))
    const remaining = selectedMining
      .filter(({ key }) => !removedKeys.has(key))
      .map(({ key }) => key)
    if (remaining.length !== selectedMining.length) {
      selectMiningRows(remaining)
      if (!remaining.length && !inMiningMode && miningTool) setTool('cursor')
    }
    const draftIds = rows.flatMap((row) => (row.kind === 'draft' ? [row.id] : []))
    const jobIds = rows.flatMap((row) => (row.kind === 'job' ? [row.id] : []))
    if (draftIds.length) draft.deleteDrafts(draftIds)
    if (jobIds.length) hideMiningJobs(jobIds)
  }
  const removeMiningRows = async (keys: readonly string[]): Promise<void> => {
    const requested = new Set(keys)
    const rows = miningRows.filter(
      ({ key, name, removable }) =>
        removable && requested.has(key) && matchesExplorerName(name, explorerSearch)
    )
    if (!rows.length) return
    const jobIds = new Set(rows.flatMap((row) => row.kind === 'job' ? [row.id] : []))
    const filedJobs = folders.folders.flatMap(({ jobs = [] }) =>
      jobs.filter(({ kind, id }) => kind === 'mining' && jobIds.has(id))
    )
    if (filedJobs.length) {
      try {
        if (!await folders.move(filedJobs, null)) return
      } catch (error) {
        notifications.notify(error instanceof Error ? error.message : 'Could not remove jobs from the folder.')
        return
      }
    }
    applyMiningRemoval.current(rows)
  }
  const elementHint =
    canEditGeometry && !draft.previewOpen && !brushActive && !chunkActive
      ? draft.showOpenBoundaries
        ? 'Close the yellow boundaries before leaving Mining Mode.'
        : selectedFace !== undefined && elementMode === 'face'
          ? 'Face selected · E to extrude · G to move'
          : elementMode === 'cube' && activeShape
            ? 'Cube selected · G to move · S to scale'
            : activeDraft.shapes.length
              ? `Click a ${elementMode} to select it.`
              : 'Add a cube to begin.'
      : inMiningMode && !activeDraft
        ? 'Select a mining area or press Shift+A to add one.'
        : undefined
  useLayoutEffect(() => {
    setBrushActive(false)
    setLoopCutActive(false)
    setChunkActive(false)
    setViewportMenu(null)
  }, [draft.selectedId, draft.mode, miningActive])
  useLayoutEffect(() => {
    clearChunks()
  }, [viewportScope, draft.selectedId, clearChunks])
  const canAddChunks = canEditGeometry && showActiveDraft && !draft.previewOpen && chunks.length > 0
  const addChunkShapes = (): void => {
    if (
      !canAddChunks ||
      !activeDraft ||
      previewOpening.current ||
      gesturePreview.current ||
      chunkCommit
    )
      return
    const selection = geometryFromChunks(
      chunks,
      dimension,
      MINE_LIMITS.cubes - activeDraft.shapes.length
    )
    if (!selection.ok) {
      setChunkError(selection.error)
      return
    }
    setChunkError('')
    const shapes = selection.geometries.map((geometry) => ({
      id: newMiningId(),
      geometry,
      block_types: null
    }))
    setChunkCommit({ draftId: activeDraft.id, shapeId: shapes[0].id })
    draft.addShapes(shapes)
    setSelectedGeometryMode('mining')
  }
  useLayoutEffect(() => {
    if (!chunkCommit) return
    setChunkCommit(null)
    if (
      chunkCommit.draftId !== activeDraft?.id ||
      !activeDraft.shapes.some(({ id }) => id === chunkCommit.shapeId)
    )
      return
    setChunkActive(false)
    setBrushActive(false)
    setElementMode('cube')
    clearChunks()
  }, [activeDraft, chunkCommit, clearChunks])
  const onGesturePreviewChange = (open: boolean): void => {
    gesturePreview.current = open
    if (open) {
      previewOpening.current = true
      draft.stageGeometry()
    } else if (!boxEditor) draft.cancelPreview()
  }
  const changeElementMode = (next: MiningElementMode): void => {
    if (!inMiningMode || area || draft.previewOpen || gesturePreview.current) return
    setBrushActive(false)
    setChunkActive(false)
    if (next === 'cube') draft.setEditorSelection({ shapeId: activeShape?.id ?? null })
    setElementMode(next)
  }
  const applyViewportEdit = (edit: MiningViewportEdit): string | void => {
    const target = activeDraft?.shapes.find(({ id }) => id === edit.shapeId)
    if (!canTransformGeometry || !target || boxEditor) return 'Select an editable shape first.'
    if (!canEditGeometry && edit.kind !== 'move-shape' && edit.kind !== 'scale-shape')
      return 'Enter Mining Mode to edit faces.'
    const geometry = target.geometry
    if (edit.kind === 'loop-cut') {
      const cut = subdivideMiningCuboid(geometry, edit.axis, edit.cuts)
      if (!cut) return 'No new grid cut on this cuboid.'
      draft.commitGeometry(edit.shapeId, cut)
      return
    }
    if (edit.kind !== 'extrude') {
      const transformed = transformMiningGeometry(geometry, edit)
      if (!transformed) return 'The selected shape cannot be transformed there.'
      if (transformed !== geometry) draft.commitGeometry(edit.shapeId, transformed)
      return
    }
    const result = extrudeMiningElement(
      geometry,
      { kind: 'face', index: edit.face },
      edit.displacement
    )
    if (!result.ok) return result.error
    draft.commitGeometry(edit.shapeId, result.geometry)
  }
  const authoredShapes = useMemo(
    () =>
      draft.drafts.flatMap((job) => {
        const visibility = hiddenDrafts?.get(job.id)
        if (visibility === 'all') return []
        return job.shapes.flatMap(({ id, geometry }) =>
          visibility?.has(id)
            ? []
            : [{ id, draftId: job.id, geometry, surface: miningSurface(geometry) }]
        )
      }),
    [draft.drafts, hiddenDrafts]
  )
  const displayRuns = useMemo(() => {
    if (display !== 'blocks' || !showActiveDraft || area || draft.previewOpen) return undefined
    const result = draft.result
    if (result?.status !== 'valid') return undefined
    if (!hiddenActiveShapes?.size) return result.unionRuns
    return mergeMiningRuns(
      [...result.byShapeId].flatMap(([id, runs]) => (hiddenActiveShapes.has(id) ? [] : runs))
    )
  }, [display, showActiveDraft, area, draft.previewOpen, draft.result, hiddenActiveShapes])
  const boxPreview = useMemo(() => {
    if (boxCandidate?.geometry.kind !== 'box') return undefined
    return {
      replacesShapeId: boxCandidate.id,
      surface: draftCubeBoundsError(boxCandidate.geometry)
        ? EMPTY_MINING_SURFACE
        : miningSurface(boxCandidate.geometry)
    }
  }, [boxCandidate])
  const miningViewport: MiningViewportDraft = {
    scopeKey: `${viewportScope}:${manualTurtle?.id ?? ''}`,
    draftId: draft.selectedId,
    mode: draft.mode,
    canEnterMining,
    onModeChange: changeMode,
    display,
    shapes: area ? [] : authoredShapes,
    activeShapeId: area || !showActiveDraft ? null : (activeShape?.id ?? null),
    selectedFace,
    requestedTool,
    depositMarker: turtleMining.depositMarker,
    showOpenBoundaries: draft.showOpenBoundaries,
    onSelect: (draftId, shapeId, face) => {
      if (!canEditJobs || draft.previewOpen || previewOpening.current || gesturePreview.current)
        return
      const picked: MiningEditorSelection = {
        shapeId,
        element: face === undefined ? undefined : { kind: 'face', index: face }
      }
      turtleMining.depositMarker?.select(false)
      draft.selectDraft(draftId, picked, draft.mode)
      setSelectedGeometryMode('mining')
      setMiningSelection(null)
      setMiningPanelDismissed(false)
      if (inMiningMode) setTool('mine')
    },
    onClearSelection: () => {
      if (draft.previewOpen || previewOpening.current || gesturePreview.current) return
      if (inMiningMode && !canLeaveMining()) return
      if (!inMiningMode && selection.ids.length) selection.selectMany([])
      setBlockSelection(null)
      setSelectedGeometryMode((mode) => mode === 'mining' ? null : mode)
      if (activeDraft || selectedMining.length) {
        selectMiningRows([])
        if (!inMiningMode && miningTool) setTool('cursor')
      }
    },
    onClearFace: () => draft.setEditorSelection({ shapeId: activeShape?.id ?? null }),
    onHideSelection: () => {
      if (!inMiningMode || !activeDraft || !showActiveDraft) return
      if (elementMode === 'face') changeDraftVisibility(activeDraft.id, 'all')
      else if (
        !area &&
        activeShape &&
        changeDraftVisibility(activeDraft.id, { shapeId: activeShape.id })
      ) {
        draft.setEditorSelection({ shapeId: null })
      }
    },
    onAddMenu: (point, canvas) => {
      if (accountOpen || flyCamera || draft.previewOpen || previewOpening.current || gesturePreview.current)
        return
      if (!inMiningMode || (!activeDraft && canEnterMining))
        setViewportMenu({ ...point, kind: 'add-job', canvas })
      else if (canEditGeometry && draft.selectedId)
        setViewportMenu({ ...point, kind: 'add-cube', draftId: draft.selectedId, canvas })
    },
    onShapeMenu: (point, shape, canvas) =>
      setViewportMenu({
        ...point,
        kind: 'shape',
        draftId: shape.draftId,
        shapeId: shape.id,
        canvas
      }),
    onHistory: (direction) => {
      if (direction === 'undo') draft.undoGeometry()
      else draft.redoGeometry()
    },
    runs: displayRuns,
    boxPreview,
    brushActive:
      (showActiveDraft || !!boxEditor) &&
      canEditGeometry &&
      brushActive &&
      (!boxEditor || draft.brush === 'eyedropper'),
    chunkActive: showActiveDraft && chunkActive,
    onAddChunks: addChunkShapes,
    elementMode,
    onElementModeChange: changeElementMode,
    loopCutActive,
    onLoopCutChange: setLoopCutActive,
    cutLimit: loopCutLimit,
    previewCut: (geometry, axis, cuts) => {
      const cut = subdivideMiningCuboid(geometry, axis, cuts)
      return cut && { mesh: cut, edges: miningMeshEdges(cut) }
    },
    previewTransform: (geometry, edit) => {
      if (edit.kind !== 'extrude') {
        const transformed = transformMiningGeometry(geometry, edit)
        return transformed && transformed !== geometry ? miningSurface(transformed) : undefined
      }
      const preview = previewMiningExtrusion(
        geometry,
        { kind: 'face', index: edit.face },
        edit.displacement
      )
      return preview && { mesh: preview, edges: miningMeshEdges(preview) }
    },
    onEdit: applyViewportEdit,
    onStatusChange: setGestureStatus,
    onPreviewOpenChange: onGesturePreviewChange
  }
  const loopAvailable =
    activeShape && MINE_AXES.some((axis) => loopCutLimit(activeShape.geometry, axis) > 0)
  const repairShape = (shape: MiningShape, repair: 'fill' | 'remove-wires'): void => {
    if (shape.geometry.kind !== 'mesh' || !canEditGeometry || draft.previewOpen) return
    if (repair === 'remove-wires' && !shape.geometry.faces.length) {
      draft.deleteShape(shape.id)
      return
    }
    const result =
      repair === 'fill'
        ? closeMiningBoundary(shape.geometry)
        : removeLooseMiningWires(shape.geometry)
    if (result.ok) draft.commitGeometry(shape.id, result.geometry)
    else setGestureStatus(result.error)
  }
  const viewportAppearance = useMemo(
    () => ({
      ...appearance,
      lookAtSky: workspaceView === 'viewport' && !manualMode ? lookAtSky : undefined
    }),
    [appearance, workspaceView, manualMode, lookAtSky]
  )
  useViewportToolShortcuts(
    workspaceView === 'viewport' && !manualMode && tool !== 'route',
    changeTool
  )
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
  const { x: manualX, y: manualY, z: manualZ } = controlledTurtle ?? {}
  const manualFaded = useMemo(
    () =>
      manualMode && manualX !== undefined && manualY !== undefined && manualZ !== undefined
        ? manualOcclusionCells(world.blocks, { x: manualX, y: manualY, z: manualZ })
        : undefined,
    [manualMode, manualX, manualY, manualZ, world.blocks]
  )

  const showFps = appearance.settings.showFps && workspaceView === 'viewport'
  const canFly =
    workspaceView === 'viewport' && !manualMode && interactionMode === 'object' && tool === 'cursor'
  const flying = canFly && flyCamera
  useEffect(() => {
    if (!canFly) stopFlying()
  }, [canFly, stopFlying])
  useEffect(stopFlying, [blockScope, stopFlying])
  const objectCursor =
    !flying && !manualMode && interactionMode === 'object' && (tool === 'cursor' || tool === 'mine')
  const canControlSelectedTurtle = !!manualTurtle &&
    (manualTurtle.owner_id === controlUserId || sharedControl)
  const quickActionsVisible = objectCursor && workspaceView === 'viewport' && !accountOpen && !!manualTurtle
  const turtleBlockUnavailable = world.status !== 'live' || !manualTurtle?.online
    ? 'The selected turtle must be online.'
    : !canControlSelectedTurtle
      ? 'You do not have permission to control this turtle.'
      : draft.previewOpen || turtleMining.picking
        ? 'Finish the current viewport action first.'
        : ''
  const quickToolUnavailable: Record<QuickBlockTool, string> = {
    mine: turtleBlockUnavailable ||
      (mining.pending ? 'Wait for the current mining request.' : turtleMining.mineUnavailable),
    build: turtleBlockUnavailable ||
      (!manualTurtle?.build_control ? 'Update this turtle’s controller to enable Build.' : '')
  }
  const quickToolScope = `${viewportScope}:${manualTurtle?.id ?? ''}`
  const activeQuickTool = quickActionsVisible && quickToolSelection?.scope === quickToolScope &&
    !quickToolUnavailable[quickToolSelection.tool] ? quickToolSelection.tool : undefined
  useLayoutEffect(() => {
    if (!activeQuickTool) setQuickToolSelection(undefined)
  }, [activeQuickTool, quickToolScope])
  const quickBuild = useQuickBuild({
    enabled: quickActionsVisible,
    context: viewportScope,
    scope,
    turtle: manualTurtle,
    live: world.status === 'live',
    canControl: canControlSelectedTurtle,
    blocks: world.blocks,
    building
  })
  const modeSwitchEnabled = workspaceView === 'viewport' && !manualMode && !accountOpen && !flying
  const handoffAlert = handoffError && (
    <section className="manual-control-status" role="alert">
      {handoffError}
      <button type="button" onClick={() => setHandoffError('')}>
        Dismiss
      </button>
    </section>
  )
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
          {fullscreen.element ? createPortal(handoffAlert, fullscreen.element) : handoffAlert}
          <div
            ref={viewportScene}
            className="viewport-scene"
            hidden={workspaceView !== 'viewport'}
            data-interaction-mode={interactionMode}
            data-quick-block-tool={activeQuickTool}
            tabIndex={0}
            aria-label="World viewport"
            aria-keyshortcuts="Control+Tab"
            onPointerDownCapture={(event) => {
              if (event.target instanceof HTMLCanvasElement) {
                event.target.tabIndex = 0
                event.target.focus({ preventScroll: true })
              }
            }}
          >
            <ViewportModeMenu
              viewport={viewportScene}
              interactionMode={interactionMode}
              onModeChange={changeInteractionMode}
              onAddJob={addJob}
              canAddJob={canAddJob}
              enabled={modeSwitchEnabled}
              showPathfindingTools={showPathfindingTools}
            />
            <ViewportCanvas
              key={blockScope}
              useWebGPU={appearance.settings.useWebGPU}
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
              <MiningBlockPicker
                enabled={
                  !!manualTurtle &&
                  !manualMode &&
                  !flying &&
                  draftViewportActive &&
                  !draft.previewOpen
                }
                workflow={turtleMining}
                onQuickTarget={objectCursor ? quickBuild.open : undefined}
                quickPick={activeQuickTool && {
                  tool: activeQuickTool,
                  onPick: (target) => {
                    setQuickToolSelection(undefined)
                    if (activeQuickTool === 'mine') void turtleMining.mine(target.block)
                    else quickBuild.open({ ...target, buildOnly: true })
                  },
                  onCancel: () => setQuickToolSelection(undefined)
                }}
              />
              <GpsHosts
                computers={visibleComputers}
                selectedIds={selection.ids}
                onSelect={(id) => {
                  if (objectCursor) {
                    setBlockSelection(null)
                    setSelectedGeometryMode(null)
                    setSelectedId(id)
                  }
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
                    onClose={activateExploration}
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
                animateLeaves={appearance.settings.animateLeaves}
                caveShading={hasTimeOfDayLighting(lightingMode) && lightingEffects.caveShading}
                blockLighting={lightingEffects.blockLight}
                shadows={shadows}
                onShadowChange={invalidateShadows}
              />
              {sharedExploration && (
                <ExplorationWorkflow
                  shared={{
                    job: sharedExploration,
                    computers: turtles,
                    blocks: world.blocks,
                    canControl: (computer) => world.status === 'live' &&
                      (computer.owner_id === controlUserId || sharedControl),
                    pending: pathfinding.pending,
                    regionUpdate: pathfinding.regionUpdates.get(sharedExploration.id),
                    queueRegionUpdate: pathfinding.queueRegionUpdate,
                    setGeoScanner: pathfinding.setGeoScanner,
                    splitCube: pathfinding.splitCube,
                    fillRegion: pathfinding.fillRegion,
                    control: pathfinding.control
                  }}
                  selectedShapeId={pathfindingSelection?.shapeId}
                  deleteJob={canEditJobs && selectedPathfindingRow
                    ? deletePathfindingJob(selectedPathfindingRow) : undefined}
                  toolbar={{ elements: explorationElements, tools: explorationTools }}
                  panel={pathfindingPanel}
                  editing={tool !== 'route'}
                  visible={visibility.jobs[pathfindingExplorerKey(sharedExploration.id)] !== false}
                  onHide={() => toggleJobVisibility(pathfindingExplorerKey(sharedExploration.id))}
                  onActivate={activateExploration}
                  scope={explorationDraftScope}
                />
              )}
              {(objectCursor || pathfindingActive) && (
                <SharedPathfindingOverlays
                  scope={explorationDraftScope}
                  jobs={visiblePathfindingJobs}
                  editingJobId={sharedExploration ? sharedExploration.id : null}
                  selectedJobId={selectedGeometryMode === 'pathfinding' ? pathfindingJob?.id : null}
                  picking={objectCursor && !draft.previewOpen && !activeQuickTool}
                  competingShapes={authoredShapes}
                  onSelect={(id, shapeId) => {
                    if (!canEditJobs) return false
                    setPathfindingSelection({ id, shapeId })
                    setSelectedGeometryMode('pathfinding')
                    setBlockSelection(null)
                    return true
                  }}
                  onClearSelection={() => setSelectedGeometryMode((mode) =>
                    mode === 'pathfinding' ? null : mode)}
                />
              )}
              <DeviceRectangleSelection
                key={`${controlUserId}:${worldId}:${dimension}`}
                enabled={objectCursor && workspaceView === 'viewport' && !activeQuickTool}
                computers={visibleComputers}
                selectedIds={selection.ids}
                onSelect={selection.selectMany}
                rectangle={deviceRectangle}
              />
              <BlockHover
                key={JSON.stringify(selectedBlockTypes)}
                active={objectCursor && workspaceView === 'viewport'}
                blocks={world.blocks}
                computers={visibleComputers}
                tooltip={blockTooltip}
                selectedBlock={selectedBlock}
                onSelect={tool === 'cursor' && !draft.previewOpen ? selectBlock : undefined}
              />
              <ViewportHoverFocus
                enabled={draftViewportActive}
                frameHovered={frameHovered}
                shapes={miningViewport.shapes}
                mode={draft.mode}
                activeShapeId={miningViewport.activeShapeId}
                draftId={draft.selectedId}
                busy={draft.previewOpen || miningViewport.brushActive || miningViewport.chunkActive}
                regions={visibleJobRegions.map(({ runs }) => runs)}
                onBlock={focusBlock}
                onTurtle={(id) => {
                  const computer = turtles.find((row) => row.id === id)
                  if (computer) focusTurtle(computer)
                }}
                onBounds={(bounds) => navigate({ type: 'frameBounds', bounds })}
              />
              <MiningViewport
                enabled={draftViewportActive}
                selection={
                  miningActive && showActiveDraft ? activeDraft : { painted: [], keep: [] }
                }
                brush={draft.brush}
                onPick={pickMiningBlock}
                anchor={cubeAnchor}
                draft={miningViewport}
              />
              {(buildingActive || objectCursor) && (
                <BuildViewport
                  enabled={buildingActive && !!building.selectedDraft &&
                    buildDraftVisible(building.selectedDraft.id) && !building.pending}
                  drafts={building.drafts.filter(({ id }) => buildDraftVisible(id))}
                  selectedId={building.selectedId}
                  selectedBlock={selectedGeometryMode === 'build' ? building.selectedBlock : undefined}
                  material={currentBuildMaterial}
                  erase={buildErase}
                  onEdit={building.update}
                  onSelect={objectCursor && !activeQuickTool ? (id, block) => {
                    building.selectDraft(id, block)
                    setBlockSelection(null)
                    setSelectedGeometryMode('build')
                  } : undefined}
                />
              )}
              {(buildingActive || objectCursor) && building.jobs
                .filter(({ id }) => buildJobVisible(id))
                .map((job) => <BuildJobOverlay key={`${viewportScope}:${job.id}`} job={job}
                  scope={scope} onError={notifications.notify} />)}
              {canEditGeometry && showActiveDraft && (
                <MiningChunkSelection
                  key={`${controlUserId}:${scope}:${draft.selectedId}:${chunkAnchorRevision}`}
                  enabled={chunkActive && !draft.previewOpen}
                  selected={chunks}
                  onPaint={paintChunks}
                  dimension={dimension}
                />
              )}
              {miningActive && showActiveDraft && area && currentArea && (
                <BlocksOverlay runs={area.pin.region.runs} />
              )}
              {draftViewportActive &&
                visibleJobRegions.map(({ key, name, runs }) => (
                  <BlocksOverlay key={key} runs={runs} name={name} />
                ))}
              <ViewportTurtles
                turtles={visibleComputers.filter((computer) => computer.type === 'turtle')}
                tickSpeed={tickSpeed}
                renderedPositions={renderedTurtles}
                live={world.status === 'live'}
                selectedIds={selection.ids}
                interactive={objectCursor}
                shadows={shadows}
                onShadowChange={invalidateShadows}
                onSelect={(id, modifiers) => {
                  setBlockSelection(null)
                  setSelectedGeometryMode(null)
                  selection.selectFromMap(id, modifiers)
                }}
                onFocus={focusTurtle}
                onFrame={(bounds) => navigate({ type: 'frameBounds', bounds })}
              />
              <WorldCamera
                world={world}
                focus={focus}
                view={view}
                navigation={navigation}
                onProjectionChange={setOrthographic}
                selectedIds={selection.ids}
                active={workspaceView === 'viewport' && !manualMode}
                navigationActive={workspaceView === 'viewport'}
                flying={flying}
                onFlyExit={stopFlying}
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
                showClouds={
                  appearance.settings.showClouds &&
                  dimension === 'minecraft:overworld' &&
                  hasTimeOfDayLighting(appearance.settings.mode)
                }
                light={shadowLight}
              />
              {appearance.settings.underwaterTint && (
                <ViewportWaterTint blocks={world.blocks} viewport={viewportScene} />
              )}
              <CompassCamera compass={compass} />
              <ViewportStatisticsSampler onChange={setStatistics} />
              {showFps && <ViewportFpsSampler label={fpsLabel} />}
            </ViewportCanvas>
            {inMiningMode && <MiningBlockMenu
              workflow={turtleMining}
              unavailable={quickToolUnavailable.mine}
            />}
            <ObjectBlockActions
              quickBuild={quickBuild}
              mineUnavailable={quickToolUnavailable.mine}
              onMine={turtleMining.mine}
            />
            {activeQuickTool && (
              <p className="manual-control-status" role="status">
                {activeQuickTool === 'mine'
                  ? 'Click a mapped block to mine it.'
                  : 'Click a mapped block face to choose what to build next to it.'}
                {' '}Esc or right-click to cancel.
              </p>
            )}
            {turtleMining.message && !quickBuild.status && !activeQuickTool && (
              <p role="status" className="manual-control-status">
                {turtleMining.message}
              </p>
            )}
            {viewportMenu && (
              <DropdownMenu.Root
                open
                onOpenChange={(open) => {
                  if (!open) setViewportMenu(null)
                }}
              >
                <DropdownMenu.Trigger
                  className="mining-shape-menu-anchor"
                  style={{ left: viewportMenu.x, top: viewportMenu.y }}
                  aria-label={viewportMenuLabel}
                  tabIndex={-1}
                />
                <DropdownMenu.Portal container={fullscreen.element}>
                  <DropdownMenu.Content
                    className="explorer-view-menu"
                    aria-label={viewportMenuLabel}
                    align="start"
                    onCloseAutoFocus={(event) => {
                      event.preventDefault()
                      viewportMenu.canvas.focus({ preventScroll: true })
                    }}
                  >
                    {viewportMenu.kind === 'add-job' ? (
                      <JobMenuItems
                        miningOnly={interactionMode !== 'object'}
                        canAdd={canAddJob}
                        onAdd={addJob}
                      />
                    ) : viewportMenu.kind === 'add-cube' ? (
                      <DropdownMenu.Item
                        className="explorer-view-option"
                        disabled={!canAddCube || viewportMenu.draftId !== draft.selectedId}
                        onSelect={addCube}
                      >
                        <IconCubePlus size={18} aria-hidden="true" />
                        Add Cube
                      </DropdownMenu.Item>
                    ) : (
                      <>
                        <DropdownMenu.Item
                          className="explorer-view-option"
                          disabled={!canDuplicate || viewportMenu.draftId !== draft.selectedId}
                          onSelect={() => draft.duplicateShape(viewportMenu.shapeId)}
                        >
                          <IconCopy size={18} aria-hidden="true" />
                          Duplicate
                        </DropdownMenu.Item>
                        {canEditGeometry && elementMode === 'cube' && (
                          <DropdownMenu.Item
                            className="explorer-view-option"
                            disabled={
                              draft.previewOpen || viewportMenu.draftId !== draft.selectedId
                            }
                            onSelect={() => draft.deleteShape(viewportMenu.shapeId)}
                          >
                            <IconTrash size={18} aria-hidden="true" />
                            Remove Cube
                          </DropdownMenu.Item>
                        )}
                      </>
                    )}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}
            {showFps && (
              <span ref={fpsLabel} className="viewport-fps">
                — FPS
              </span>
            )}
            <div ref={blockTooltip} className="block-tooltip" role="tooltip" hidden />
            {buildingActive && (
              <BuildPanel
                key={`${viewportScope}:${building.selectedId}`}
                service={building}
                onSaved={(draftId, job) => fileSavedDraft.current(
                  { kind: 'build-draft', id: draftId }, { kind: 'build', id: job.id }
                )}
                live={world.status === 'live'}
                visible={!building.selectedDraft || buildDraftVisible(building.selectedDraft.id)}
                material={buildMaterial}
                onMaterial={setBuildMaterial}
                erase={buildErase}
                onErase={setBuildErase}
              />
            )}
            <div
              ref={deviceRectangle}
              className="viewport-selection-rectangle"
              aria-hidden="true"
              hidden
            />
            <ViewportOrientation
              onNavigate={navigate}
              frameHovered={frameHovered}
              explorationToolbar={
                showPathfindingTools
                  ? { elements: setExplorationElements, tools: setExplorationTools }
                  : undefined
              }
               turtleTools={
                 <>
                   {manualTurtle && (
                     <TurtleGeoScanButton
                       key={quickToolScope}
                       computer={manualTurtle}
                       scope={scope}
                       live={world.status === 'live'}
                       canManage={canManageDevice(manualTurtle.id)}
                        manualPhase={manual.phase}
                        scanInManual={manual.scan}
                       reserved={
                         building.jobs.some((job) => job.computer_id === manualTurtle.id && !buildJobFinished(job)) ||
                         !!mining.jobs?.some((job) =>
                           job.computer_id === manualTurtle.id && !canRemoveMiningJob(job.status)
                         )
                       }
                       notify={notifications.notify}
                     />
                   )}
                   {quickActionsVisible && (
                     <ObjectBlockTools
                       activeTool={activeQuickTool}
                       unavailable={quickToolUnavailable}
                       onChoose={(tool) => {
                         quickBuild.close()
                         quickBuild.dismissStatus()
                         setQuickToolSelection(activeQuickTool === tool ? undefined : { tool, scope: quickToolScope })
                       }}
                     />
                   )}
                 </>
               }
               viewDropdowns={
                 <>
                   <ViewportModeDropdown
                     interactionMode={interactionMode}
                     onModeChange={changeInteractionMode}
                     enabled={modeSwitchEnabled}
                     canEnter={(mode) => mode === 'object' || (canEditJobs && (
                       (mode === 'mining' && canEnterMining) ||
                       (mode === 'build' && selectedGeometryMode === 'build' && !!building.selectedBlock) ||
                       (mode === 'pathfinding' && selectedGeometryMode === 'pathfinding' && !!pathfindingJob)
                     ))}
                   />
                   {onDimensionChange && (
                     <ViewportDimensionDropdown
                       worldId={worldId}
                       dimension={dimension}
                       storageKey={`cc-controller.dimensions.v1:${JSON.stringify([
                         controllerOrigin(), organisationId, controlUserId, worldId
                       ])}`}
                       enabled={worldId > 0 && modeSwitchEnabled}
                       onChange={onDimensionChange}
                     />
                   )}
                 </>
               }
              tool={inMiningMode ? 'mine' : tool === 'mine' ? 'cursor' : tool}
              onToolChange={(next) => {
                if (!changeTool(next)) return
                manual.exit()
              }}
              mining={
                draftViewportActive
                   ? {
                       mode: draft.mode,
                       jobAction: miningActive ? setMiningAction : undefined,
                       onSetDepositPoint: manualTurtle ? () => {
                        turtleMining.setPicking(!turtleMining.picking)
                        setMiningPanelDismissed(false)
                      } : undefined,
                      depositPicking: turtleMining.picking,
                      display,
                      onDisplayChange: setDisplay,
                      elementMode,
                      onElementModeChange: changeElementMode,
                      onAddCube: canAddCube ? addCube : undefined,
                      hasSelection: canTransformGeometry || depositSelected,
                      onMove: canUseTransform || (depositSelected && !draft.previewOpen && !brushActive && !chunkActive)
                        ? () => setRequestedTool({ tool: 'move' })
                        : undefined,
                      onScale:
                        canUseTransform && !faceTools
                          ? () => setRequestedTool({ tool: 'scale' })
                          : undefined,
                      onExtrude:
                        canUseTransform && faceTools
                          ? () => setRequestedTool({ tool: 'extrude' })
                          : undefined,
                      onDuplicate:
                        canDuplicate && activeShape
                          ? () => draft.duplicateShape(activeShape.id)
                          : undefined,
                      onChunkSelect:
                        canEditGeometry && showActiveDraft && !draft.previewOpen
                          ? () => {
                              setBrushActive(false)
                              setChunkActive(!chunkActive)
                            }
                          : undefined,
                      onAddChunks: canAddChunks ? addChunkShapes : undefined,
                      onClearChunks: clearChunks,
                      chunkActive,
                      chunkCount: chunks.length,
                      chunkError,
                      onLoopCut:
                         canEditGeometry && !depositSelected && loopAvailable && (!draft.previewOpen || loopCutActive)
                          ? () => {
                              setBrushActive(false)
                              setChunkActive(false)
                              setLoopCutActive(!loopCutActive)
                            }
                          : undefined,
                      loopCutActive,
                      loopCutDisabledReason: loopAvailable
                        ? undefined
                        : 'Select a cuboid with an available grid cut.',
                      onEyedropper:
                        canEditGeometry && (boxEditor || (activeShape && !draft.previewOpen))
                          ? () => chooseBrush('eyedropper')
                          : undefined,
                      eyedropperActive: brushActive && draft.brush === 'eyedropper',
                      status: gestureStatus || elementHint
                    }
                  : undefined
              }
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
                          if (changeTool('cursor')) manual.enter()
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
              flying={flying}
              onFlyToggle={canFly ? () => setFlyCamera((value) => !value) : undefined}
              fullscreen={!!fullscreen.element}
              onFullscreenToggle={fullscreen.toggle}
              active={workspaceView === 'viewport'}
              onSelectTurtle={async (computer) => {
                setSelectedId(computer.id)
                focusTurtle(computer)
                await fullscreen.exit()
                document.getElementById('device-explorer')?.focus()
              }}
              computers={world.computers}
              status={world.status}
              onGameTimeChange={setLiveGameTime}
              compass={compass}
              xyz={compassXYZ}
              onView={(direction, toggleOpposite) => {
                stopFlying()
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
          <LogManager
            active={workspaceView === 'log-manager'}
            logs={world.logs}
            computers={world.computers}
            selectedId={selectedId}
            selectedIds={selection.ids}
            onSelect={setSelectedId}
          />
          <ViewportLoading
            label={
              workspaceView === 'viewport' && world.status === 'live' && !assetsLoading
                ? world.terrainDiscovery === 'discovering'
                  ? 'Discovering mapped terrain'
                  : 'Loading terrain sections'
                : undefined
            }
            loading={
              workspaceView === 'viewport'
                ? world.status !== 'live' || assetsLoading || world.terrainDiscovery !== 'ready'
                : workspaceView === 'code-editor' && (editorLoading || turtleFile.loading)
            }
          />
        </div>
        <DeviceExplorer
           folderControls={folders}
           onFrameJob={canEditJobs ? (job, name) => void frameJob(job, name) : undefined}
           buildRows={buildRows}
           buildError={building.error}
          runningJobs={runningJobs}
          onOpenRunningJob={canEditJobs ? openRunningJob : undefined}
          renameTurtle={(computer) => canManageDevice(computer.id) ? () => setRenaming({
            kind: 'turtle',
            name: deviceName(computer),
            maxLength: 100,
            save: async (label) => { await api(`/computers/${computer.id}?${scope}`, 'PUT', { label }) }
          }) : undefined}
          pathfindingPanelRef={showPathfindingTools ? setPathfindingPanel : undefined}
          pathfindingPanelRequest={pathfindingPanelRequest}
          pathfindingJobs={{
            rows: pathfindingRows,
            isVisible: ({ id }) => visibility.jobs[pathfindingExplorerKey(id)] !== false,
            onToggleVisibility: ({ id }) => toggleJobVisibility(pathfindingExplorerKey(id)),
            activeKey: sharedExploration
              ? pathfindingExplorerKey(sharedExploration.id)
              : undefined,
            onOpen: ({ id }) => openPathfindingJob(id),
            onRename: (row) => setRenaming({
              kind: 'job',
              name: row.name,
              maxLength: 100,
              save: async (name) => { await pathfinding.rename(row.id, name) }
            }),
            deleteJob: deletePathfindingJob
          }}
          jobCreation={{
            canAdd: canAddJob,
            onAdd: addJob
          }}
          jobAssignment={{
            jobs: assignmentJobs,
            pending: pathfinding.pending,
            unavailable: manualMode ? 'Exit manual control before changing job assignments.' : undefined,
            onAssign: (job, id) => updateAssignment(job, id, true),
            onAssignMany: async (job, ids) => {
              if (!canEditJobs || job.kind !== 'pathfinding' || typeof job.id !== 'number')
                throw new Error('This job is no longer available for group assignment.')
              await pathfinding.assignMany(job.id, ids)
            },
            onUnassign: (job, id) => updateAssignment(job, id, false)
          }}
          explorerSearch={{ value: explorerSearch, onChange: setExplorerSearch }}
          mining={{
            rows: miningRows,
            selectedKeys: selectedMining.map(({ key }) => key),
            selectedRemovableRows: selectedMining.filter(
              ({ name, removable }) => removable && matchesExplorerName(name, explorerSearch)
            ),
            onChange: changeMiningSelection,
              onRemove: (keys) => void removeMiningRows(keys),
             deleteJob: (row) => row.kind === 'job' && row.canRename ? {
               unavailable: !row.removable ? 'Finish or cancel Mine before deleting this job.'
                 : mining.pending ? 'Wait for the current Mining request.' : undefined,
               open: () => setDeletingJob({
                 name: row.name,
                 description: 'Mapped blocks and completed mining work are unaffected.',
                  remove: async () => {
                    await mining.deleteJob(row.id)
                    setMiningSelection((keys) => keys?.filter((key) => key !== row.key) ?? null)
                    folders.reload()
                 }
               })
             } : undefined,
            onRename: (row) => setRenaming({
              kind: 'job',
              name: row.name,
              maxLength: 120,
              save: async (name) => {
                if (row.kind === 'draft') draft.renameDraft(row.id, name)
                else {
                  await api(`/mining/jobs/${row.id}?${scope}`, 'PATCH', { name })
                  mining.refresh()
                }
              }
            }),
            onToggleVisibility: (row) => {
              if (row.kind === 'job') {
                mining.toggleRegion(row.id)
                return
              }
              changeDraftVisibility(row.id)
            }
          }}
          miningIcon={miningIcon}
          miningOpen={miningOpen}
          miningNotice={
            !miningOpen &&
            mining.actionError && (
              <p role="alert" style={{ whiteSpace: 'pre-line' }}>
                {mining.actionError}
              </p>
            )
          }
          onMiningChange={(open) => {
            manual.exit()
            if (open) {
              setWorkflowMode(null)
              setTool('mine')
            } else if (!inMiningMode) changeTool('cursor')
            setMiningPanelDismissed(!open)
          }}
           miningPanel={
             (miningOpen || (miningActive && (visibleDraft || selectedJobs.length > 0))) && (
               <MiningJobsPanel
                 key={`${viewportScope}:${area?.id ?? 'mine'}`}
                 service={mining}
                 selectedJobs={selectedJobs}
                 draft={miningActive && visibleDraft ? reviewDraft : undefined}
                 draftName={visibleDraft ? activeDraft?.name : undefined}
                 blocks={world.blocks}
                 turtles={turtles}
                 live={world.status === 'live'}
                 selectedId={activeDraft?.computerId ?? null}
                 assignment={visibleDraft && activeDraft && miningActive && canEditJobs ? {
                   draftId: activeDraft.id,
                   choices: turtles.filter(({ owner_id }) => owner_id === controlUserId || sharedControl),
                   disabled: mining.pending || draft.previewOpen,
                   onChange: (computerId) => {
                     if (computerId === undefined) {
                       assignMiningDraft(activeDraft.id)
                     } else {
                       void updateAssignment({
                         id: activeDraft.id,
                         kind: 'mining',
                         name: activeDraft.name,
                         assignedTurtleIds: activeDraft.computerId === undefined ? [] : [activeDraft.computerId]
                       }, computerId, true)
                       setSelectedId(computerId)
                     }
                   }
                 } : undefined}
                 depositPoint={miningDeposit}
                 depositError={miningDeposit && !validMinePoint(miningDeposit)
                   ? 'Enter valid integer deposit X, Y and Z coordinates.' : undefined}
                 depositEditor={manualTurtle ? {
                   turtleId: manualTurtle.id,
                   name: deviceName(manualTurtle),
                    point: turtleMining.point,
                    error: turtleMining.error,
                    picking: turtleMining.picking,
                    fields: <MiningDepositFields workflow={turtleMining} home={manualTurtle} />
                 } : undefined}
                 world={worldName}
                 dimension={dimension}
                 scope={scope}
                 open={miningOpen}
                 onOpen={() => {
                   setMiningPanelDismissed(false)
                   void fullscreen.exit()
                 }}
                 viewportAction={miningActive ? miningAction : null}
                 isDraftCurrent={isReviewCurrent}
                 onConfirmed={({ job, draft: submitted }) => {
                   if (
                     submitted &&
                     reviewReference &&
                     submitted.revision === reviewReference &&
                     draft.isCurrent(reviewReference)
                   ) {
                     fileSavedDraft.current(
                       { kind: 'mining-draft', id: submitted.id },
                       { kind: 'mining', id: job.id }
                     )
                     draft.retireDraft(reviewReference)
                     setMiningSelection((keys) => [
                       ...(keys ?? []).filter((key) => key !== `mining-draft:${submitted.id}`),
                       `mining-job:${job.id}`
                     ])
                   }
                   if (area) setArea(null)
                 }}
               >
                 {area && visibleDraft ? (
                  <section
                    key={`area-${area.id}`}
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
                    </div>
                    <small>
                      {area.kind === 'search'
                        ? 'Optional access corridors are reviewed separately after adding exact targets to Mine.'
                        : 'Access tunnels are off for Quarry.'}
                    </small>
                    {!currentArea ? (
                      <p role="status">
                        The draft changed. Return to Mine and open the current region again.
                      </p>
                    ) : area.kind === 'search' ? (
                      <MiningSearchPanel
                        area={area.pin}
                        previewOpen={draft.previewOpen}
                        scope={scope}
                        blocks={world.blocks}
                        turtles={turtles}
                        live={world.status === 'live'}
                        draftTargets={area.reference.draft.painted}
                        onTransfer={(painted, submitted) => {
                          if (
                            submitted.revision !== area.reference ||
                            !draft.isCurrent(area.reference) ||
                            previewOpening.current ||
                            gesturePreview.current
                          )
                            return
                          draft.setPainted(painted, area.reference)
                          setArea(null)
                        }}
                      />
                    ) : (
                      <>
                        <MiningExactArea area={area.pin} />
                        <p>
                          Quarry sweeps top-down. Natural and player-placed blocks of the same type
                          are indistinguishable.
                        </p>
                        {(['include', 'exclude'] as const).map((rule) => (
                          <MiningAreaTypes
                            key={rule}
                            label={
                              rule === 'include' ? 'Additional allowed types' : 'Excluded types'
                            }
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
                  (visibleDraft || draft.previewOpen) && (
                    <MiningDraftPanel
                      key={activeDraft?.id}
                      draft={draft}
                      blocks={world.blocks}
                      viewportTypes={selectedBlockTypes}
                      viewportActive={miningActive}
                      onAddCube={addCubePreview}
                      onEditBox={stageBox}
                      onFillHole={(shape) => repairShape(shape, 'fill')}
                      onRemoveWires={(shape) => repairShape(shape, 'remove-wires')}
                      boxEditor={boxEditor}
                      brushActive={brushActive}
                      onBrush={chooseBrush}
                      area={pinnedArea}
                      areaError={draft.areaError}
                      onOpenArea={openExactArea}
                      mineError={draft.mineError}
                      onNewDraft={startMiningDraft}
                    />
                  )
                )}
                {manualTurtle && canProspect && (
                  <MiningProspectingPanel
                    key={`prospecting:${viewportScope}:${manualTurtle.id}`}
                    turtle={manualTurtle}
                    service={mining}
                    scope={scope}
                    live={world.status === 'live'}
                    enabled={canProspect}
                    depositPoint={turtleMining.point}
                    depositError={turtleMining.error}
                  />
                )}
                {selectedDraftCount > 1 && (
                  <p role="status">
                    Select one mining area for the selected turtle. Existing jobs are never replaced
                    or appended.
                  </p>
                )}
                {!visibleDraft && selectedDraftCount === 0 && miningActive && (
                  <button type="button" onClick={startMiningDraft}>
                    New mining job
                  </button>
                )}
               </MiningJobsPanel>
             )
          }
          ownerId={controlUserId}
          blocks={world.blocks}
          selectedBlockTypes={selectedBlockTypes}
          onBlockTypesChange={setSelectedBlockTypes}
          selectedBlock={selectedBlock}
          inferredBlockState={inferredBlockState}
          onBlockUpdated={world.refreshBlock}
          blockDetailsRequest={blockSelection?.request}
          onSelectBlock={selectBlock}
          onCloseBlock={() => setBlockSelection(null)}
          onFocusBlock={focusBlock}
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
        {renaming && <ExplorerRenameDialog target={renaming} onClose={() => setRenaming(null)} />}
        {deletingJob && <ExplorerJobDeleteDialog target={deletingJob} onClose={() => setDeletingJob(null)} />}
        <TurtleLogPanel
          logs={world.logs}
          computers={world.computers}
          selectedId={selectedId}
          selectedIds={selection.ids}
          onSelect={setSelectedId}
          terminal={{
            key: viewportScope,
            ownerId: controlUserId,
            worldId,
            dimension,
            live: world.status === 'live'
          }}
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
      <FullscreenViewportContext.Provider value={fullscreen.element}>
        {content}
      </FullscreenViewportContext.Provider>
    </ViewportAppearanceContext.Provider>
  )
}

export default Map
