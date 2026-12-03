import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import type { MiningViewportDraft, MiningViewportEdit } from './MiningViewport'
import { BlocksOverlay } from './MiningViewportOverlay'
import type { MiningElementMode, MiningViewportDisplay } from './MiningViewportControls'
import { MiningDraftPanel } from './MiningDraftPanel'
import type { MiningBoxEditor } from './MiningDraftPanel'
import { MiningJobsPanel } from './MiningJobsPanel'
import { MiningSearchPanel } from './MiningSearchPanel'
import { MiningAreaBounds, MiningAreaTypes, MiningExactArea } from './MiningAreaFields'
import { newMiningId, useScopedMiningDraft } from '../hooks/useMiningDraft'
import type { MiningDraftMode, MiningDraftReference } from '../hooks/useMiningDraft'
import { useMiningJobs } from '../hooks/useMiningJobs'
import type { MiningDraftForReview } from '../hooks/useMiningJobs'
import {
  cubeBoundsError,
  MINE_AXES,
  MINE_LIMITS,
  newMineCuboid,
  validBlockId
} from '../lib/mineSelection'
import type { MineBrush, MineCuboid, MinePoint } from '../lib/mineSelection'
import { footprintError, snapshotArea } from '../lib/miningArea'
import type { MiningAreaVolume, PinnedMiningArea, QuarryPlan } from '../lib/miningArea'
import {
  boxToMesh,
  extrudeMiningElement,
  fillMiningFace,
  loopCutBoxes,
  loopCutLimit,
  miningMeshEdges,
  previewMiningExtrusion,
  removeMiningWireTip,
  triangulateMiningFaces
} from '../lib/miningGeometry'
import type { MiningGeometry, MiningShape } from '../lib/miningGeometry'
import type { ViewportMeshSurface } from '../lib/miningViewport'
import type { BlockData } from './BlockData'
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

type AreaDraft = { id: number } & (
  | { source: 'chunks'; volume: MiningAreaVolume; reference: MiningDraftReference | null }
  | { source: 'exact'; pin: PinnedMiningArea; reference: MiningDraftReference }
) &
  ({ kind: 'search' } | { kind: 'quarry'; policy: QuarryPlan['block_policy'] })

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
      world.blocks[0] ||
      world.terrainAnchor || { x: 0, y: SEA_LEVEL, z: 0 }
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
  const cubeAnchor = useRef<(() => MinePoint) | null>(null)
  const [boxId, setBoxId] = useState<string>()
  const [brushActive, setBrushActive] = useState(false)
  const [elementMode, setElementMode] = useState<MiningElementMode>('face')
  const [display, setDisplay] = useState<MiningViewportDisplay>('shape')
  const [loopCutActive, setLoopCutActive] = useState(false)
  const [gestureStatus, setGestureStatus] = useState('')
  const gesturePreview = useRef(false)
  const previewOpening = useRef(false)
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
  const draft = useScopedMiningDraft(
    worldId
      ? { controller: window.location.origin, accountId: controlUserId, worldId, dimension }
      : null,
    workspaceView === 'viewport' && !manualMode
  )
  const mining = useMiningJobs(scope, miningOpen, controlUserId)
  const activeDraft = draft.activeDraft
  const draftReference = draft.reference
  useLayoutEffect(() => {
    previewOpening.current = false
  }, [draftReference, draft.previewOpen])
  const draftVersion = draftReference && { id: draftReference.draft.id, revision: draftReference }
  const currentArea =
    area?.source !== 'exact' || (area.reference === draftReference && !draft.previewOpen)
  const openChunkArea = (kind: AreaDraft['kind']): void => {
    if (footprintError(chunks, kind === 'quarry')) return
    const volume = snapshotArea(chunks, cubeAnchor.current?.().y ?? SEA_LEVEL)
    const base = {
      source: 'chunks' as const,
      id: ++nextAreaId.current,
      volume,
      reference: draftReference
    }
    setArea(
      kind === 'search'
        ? { ...base, kind }
        : { ...base, kind, policy: { include: [], exclude: [] } }
    )
    setTool('mine')
  }
  const openExactArea = (kind: AreaDraft['kind'], pin: PinnedMiningArea): void => {
    if (
      !draftReference ||
      pin.draft.revision !== draftReference ||
      !draft.isCurrent(draftReference) ||
      previewOpening.current ||
      gesturePreview.current
    )
      return
    const base = {
      source: 'exact' as const,
      id: ++nextAreaId.current,
      pin,
      reference: draftReference
    }
    setBrushActive(false)
    setArea(
      kind === 'search'
        ? { ...base, kind }
        : { ...base, kind, policy: { include: [], exclude: [] } }
    )
  }
  const quarryPlan = useMemo(() => {
    if (area?.kind !== 'quarry') return undefined
    return area.source === 'exact'
      ? { ...area.pin.region, block_policy: area.policy }
      : { ...area.volume, block_policy: area.policy }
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
      ? 'runs' in quarryPlan
        ? area.source === 'exact'
          ? {
              kind: 'quarry',
              plan: quarryPlan,
              draft: area.pin.draft,
              name: area.pin.name,
              previewOpen: draft.previewOpen
            }
          : undefined
        : { kind: 'quarry', plan: quarryPlan, previewOpen: draft.previewOpen }
      : undefined
  const reviewReference = area?.source === 'exact' ? area.reference : area ? null : draftReference
  const isReviewCurrent = (): boolean =>
    miningActive &&
    !previewOpening.current &&
    !gesturePreview.current &&
    (!reviewReference || draft.isCurrent(reviewReference))
  const worldName = worlds.find((entry) => entry.id === worldId)?.name ?? `World #${worldId}`
  const activeShape = activeDraft?.shapes.find(({ id }) => id === draft.editorSelection.shapeId)
  const canEditGeometry = miningActive && !area && draft.mode === 'edit' && !!activeDraft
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
    setBoxId(shape.id)
    previewOpening.current = true
    draft.stageGeometry(shapes, shape.id)
  }
  const addCubePreview = (): void => {
    if (!activeDraft || activeDraft.shapes.length >= MINE_LIMITS.cubes) return
    const { lower, upper, block_types } = newMineCuboid(
      cubeAnchor.current?.() ?? { x: 0, y: SEA_LEVEL, z: 0 }
    )
    stageBox({ id: newMiningId(), geometry: { kind: 'box', lower, upper }, block_types })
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
    if (active) setLoopCutActive(false)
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
  const changeMode = (mode: MiningDraftMode): void => {
    setBrushActive(false)
    setLoopCutActive(false)
    draft.setMode(
      mode,
      draft.drafts.map(({ id }) => id)
    )
  }
  const changeTool = (next: ViewportTool): void => {
    if (next !== 'mine') {
      setArea(null)
      changeMode('object')
    }
    setTool(next)
  }
  useLayoutEffect(() => {
    setBrushActive(false)
    setLoopCutActive(false)
  }, [draft.selectedId, draft.mode, miningActive])
  const onGesturePreviewChange = (open: boolean): void => {
    gesturePreview.current = open
    if (open) {
      previewOpening.current = true
      draft.stageGeometry()
    } else if (!boxEditor) draft.cancelPreview()
  }
  const applyViewportEdit = (edit: MiningViewportEdit): string | void => {
    const target = activeDraft?.shapes.find(({ id }) => id === edit.shapeId)
    if (!canEditGeometry || !target || boxEditor) return 'Select an editable shape first.'
    if (edit.kind === 'loop-cut') {
      draft.loopCut(edit.shapeId, edit.axis, edit.cuts)
      return
    }
    const geometry = target.geometry
    const result =
      edit.kind === 'extrude'
        ? extrudeMiningElement(geometry, edit.element, edit.displacement)
        : edit.kind === 'fill'
          ? fillMiningFace(geometry, edit.vertices)
          : geometry.kind === 'mesh'
            ? removeMiningWireTip(geometry, edit.vertex)
            : null
    if (!result) return 'A box has no wire tip.'
    if (!result.ok) return result.error
    draft.commitGeometry(edit.shapeId, result.geometry)
  }
  const authoredShapes = useMemo(
    () =>
      activeDraft?.shapes.map(({ id, geometry }) => ({
        id,
        geometry,
        surface: miningSurface(geometry)
      })) ?? [],
    [activeDraft?.shapes]
  )
  const boxPreview = useMemo(() => {
    if (boxCandidate?.geometry.kind !== 'box') return undefined
    const cube = { ...boxCandidate.geometry, block_types: boxCandidate.block_types }
    return {
      replacesShapeId: boxCandidate.id,
      surface: cubeBoundsError(cube) ? EMPTY_MINING_SURFACE : miningSurface(boxCandidate.geometry)
    }
  }, [boxCandidate])
  const miningViewport: MiningViewportDraft = {
    scopeKey: draftReference?.scopeKey ?? `${controlUserId}:${scope}`,
    draftId: draft.selectedId,
    mode: draft.mode,
    onModeChange: changeMode,
    display,
    shapes: area ? [] : authoredShapes,
    activeShapeId: area ? null : (activeShape?.id ?? null),
    runs:
      !area && !draft.previewOpen && draft.result?.status === 'valid'
        ? draft.result.unionRuns
        : undefined,
    boxPreview,
    brushActive: canEditGeometry && brushActive && (!boxEditor || draft.brush === 'eyedropper'),
    elementMode,
    loopCutActive,
    onLoopCutChange: setLoopCutActive,
    cutLimit: loopCutLimit,
    previewCut: loopCutBoxes,
    previewExtrusion: (geometry, element, displacement) => {
      const preview = previewMiningExtrusion(geometry, element, displacement)
      return preview && miningSurface(preview)
    },
    onEdit: applyViewportEdit,
    onStatusChange: setGestureStatus,
    onPreviewOpenChange: onGesturePreviewChange
  }
  const loopAvailable =
    activeShape?.geometry.kind === 'box' &&
    MINE_AXES.some(
      (axis) => loopCutLimit(activeShape.geometry, axis, activeDraft?.shapes.length ?? 0) > 0
    )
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
          onSearch={
            chunkActive && !footprintError(chunks) ? () => openChunkArea('search') : undefined
          }
          onQuarry={
            chunkActive && !footprintError(chunks, true) ? () => openChunkArea('quarry') : undefined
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
              area={area?.source === 'chunks' ? area.volume : undefined}
              selection={activeDraft ?? { painted: [], keep: [] }}
              brush={draft.brush}
              onPick={pickMiningBlock}
              anchor={cubeAnchor}
              draft={miningViewport}
            />
            {miningActive && area?.source === 'exact' && currentArea && (
              <BlocksOverlay runs={area.pin.region.runs} />
            )}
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
              changeTool(next)
            }}
            mining={
              miningActive
                ? {
                    mode: draft.mode,
                    onModeChange: changeMode,
                    display,
                    onDisplayChange: setDisplay,
                    elementMode,
                    onElementModeChange: (next) => {
                      setBrushActive(false)
                      setElementMode(next)
                    },
                    onAddCube:
                      canEditGeometry &&
                      !draft.previewOpen &&
                      activeDraft.shapes.length < MINE_LIMITS.cubes
                        ? addCubePreview
                        : undefined,
                    onScale:
                      canEditGeometry && !draft.previewOpen && activeShape?.geometry.kind === 'box'
                        ? () => stageBox(activeShape)
                        : undefined,
                    onLoopCut:
                      canEditGeometry && loopAvailable && (!draft.previewOpen || loopCutActive)
                        ? () => {
                            setBrushActive(false)
                            setLoopCutActive(!loopCutActive)
                          }
                        : undefined,
                    loopCutActive,
                    loopCutDisabledReason: loopAvailable
                      ? undefined
                      : 'Select an eligible box to cut.',
                    onEyedropper:
                      canEditGeometry && (boxEditor || (activeShape && !draft.previewOpen))
                        ? () => chooseBrush('eyedropper')
                        : undefined,
                    eyedropperActive: brushActive && draft.brush === 'eyedropper',
                    status: gestureStatus
                  }
                : undefined
            }
            onManualControl={
              manualTurtle
                ? () => {
                    if (manualMode) manual.exit()
                    else {
                      changeTool('cursor')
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
          changeTool(open ? 'mine' : 'cursor')
        }}
        miningPanel={
          (miningOpen || area) && (
            <>
              {area ? (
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
                    {area.source === 'chunks' && (
                      <button type="button" onClick={() => changeTool('chunk-select')}>
                        Return to chunk select
                      </button>
                    )}
                  </div>
                  {area.source === 'chunks' && (
                    <MiningAreaBounds
                      volume={area.volume}
                      onYChange={(min_y, max_y) =>
                        setArea({ ...area, volume: { ...area.volume, min_y, max_y } })
                      }
                    />
                  )}
                  <small>
                    {area.kind === 'search'
                      ? 'Optional access corridors are reviewed separately after adding exact targets to Mine.'
                      : 'Access tunnels are off for Quarry.'}
                  </small>
                  {!currentArea ? (
                    <p role="status">
                      The draft changed. Return to Mine and open the current region again.
                    </p>
                  ) : area.kind === 'search' && area.source === 'exact' ? (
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
                  ) : area.kind === 'search' ? (
                    <MiningSearchPanel
                      volume={area.volume}
                      scope={scope}
                      blocks={world.blocks}
                      turtles={turtles}
                      live={world.status === 'live'}
                      draftTargets={area.reference?.draft.painted ?? []}
                      transferDisabled={
                        !area.reference || area.reference !== draftReference || draft.previewOpen
                      }
                      onTransfer={(painted) => {
                        if (!area.reference || !draft.isCurrent(area.reference)) return
                        draft.setPainted(painted, area.reference)
                        setArea(null)
                      }}
                    />
                  ) : (
                    <>
                      {area.source === 'exact' && <MiningExactArea area={area.pin} />}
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
                  onEditBox={stageBox}
                  boxEditor={boxEditor}
                  brushActive={brushActive}
                  onBrush={chooseBrush}
                  area={pinnedArea}
                  areaError={draft.areaError}
                  onOpenArea={openExactArea}
                  mineError={draft.mineError}
                />
              )}
              {miningOpen && (
                <MiningJobsPanel
                  key={area ? `jobs-${area.id}` : 'mine-jobs'}
                  service={mining}
                  draft={miningActive ? reviewDraft : undefined}
                  blocks={world.blocks}
                  turtles={turtles}
                  live={world.status === 'live'}
                  selectedId={selectedId}
                  world={worldName}
                  dimension={dimension}
                  scope={scope}
                  isDraftCurrent={isReviewCurrent}
                  onConfirmed={({ draft: submitted }) => {
                    if (
                      submitted &&
                      reviewReference &&
                      submitted.revision === reviewReference &&
                      draft.isCurrent(reviewReference)
                    )
                      draft.retireDraft(reviewReference)
                    if (area) setArea(null)
                  }}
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
