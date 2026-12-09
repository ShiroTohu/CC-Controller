import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Html } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  IconBoxOff,
  IconCopy,
  IconCube,
  IconDeviceFloppy,
  IconDownload,
  IconFolderSymlink,
  IconLasso,
  IconPlayerPause,
  IconPlayerPlay,
  IconScan,
  IconTrash
} from '@tabler/icons-react'
import { Vector2, Vector3 } from 'three'
import { api } from '../lib/api'
import { deviceName } from '../lib/devicePresentation'
import type { ComputerData } from '../lib/worldState'
import type { MiningDraftScope, MinePoint } from '../lib/mineSelection'
import {
  MINE_AXES,
  MINE_BOUNDS,
  MINE_LIMITS,
  draftCubeBoundsError,
  miningDraftStorageKey,
  restoreMiningDraftStore
} from '../lib/mineSelection'
import { newMiningId, useScopedMiningDraft } from '../hooks/useMiningDraft'
import { pathfindingJobName, sameExplorationRegion } from '../hooks/useSharedPathfindingJobs'
import { FullscreenViewportContext } from '../hooks/useViewportFullscreen'
import type {
  PathfindingAction,
  PathfindingFillBounds,
  PathfindingSurveyMode,
  SharedPathfindingJob
} from '../hooks/useSharedPathfindingJobs'
import { MiningViewport } from './MiningViewport'
import type { MiningViewportDraft } from './MiningViewport'
import type { ExplorerJobDeleteAction } from './ExplorerJobDeleteDialog'
import { MiningChunkActions, MiningEditTools, MiningElementControl } from './MiningViewportControls'
import type { MiningElementMode, MiningTool, ViewportEditControls } from './MiningViewportControls'
import { MiningChunkSelection } from './MiningChunkSelection'
import { AuthoredOverlay, BlocksOverlay } from './MiningViewportOverlay'
import { PathfindingJobPanel } from './PathfindingJobPanel'
import { PathfindingRegionPreview } from './PathfindingRegionPreview'
import { applyChunkBrush } from '../lib/chunkSelection'
import type { ChunkBrushMode, ChunkCoordinate } from '../lib/chunkSelection'
import { geometryFromChunks } from '../lib/miningChunks'
import { loopCutLimit, miningRunBoxes, miningRunVolume } from '../lib/miningGeometry'
import type { MiningBox, MiningShape } from '../lib/miningGeometry'
import {
  createMiningProjection,
  pickMiningRegion,
  pickMiningShape,
  turtlePrecedesMiningShape
} from '../lib/miningViewport'
import type { ViewportMeshSurface } from '../lib/miningViewport'
import { createBlockPicker } from '../lib/blockPicking'
import {
  editExplorationGeometry,
  EXPLORATION_DRAFT_NAMESPACE,
  explorationCuboid,
  explorationDraftRegion,
  explorationRuns,
  explorationSurface,
  fillBounds
} from '../lib/explorationRegion'
import type {
  AppliedExplorationRegion,
  ExactExplorationRegion,
  ExplorationCube,
  ExplorationRegion
} from '../lib/explorationRegion'
import { PATHFINDING_COLOR } from '../lib/viewportMode'
import type { BlockSource } from '../lib/blockStore'
import { SEA_LEVEL } from './WorldGrid'

export interface SharedExplorationEditor {
  job: SharedPathfindingJob
  computers: readonly ComputerData[]
  blocks: BlockSource
  canControl: (computer: ComputerData) => boolean
  saveRegion: (jobId: number, region: ExplorationRegion | null, surveyMode?: PathfindingSurveyMode) => Promise<unknown>
  setGeoScanner: (jobId: number, enabled: boolean) => Promise<unknown>
  splitCube: (jobId: number, cube: ExplorationCube, expectedBoxes: readonly ExplorationCube[]) => Promise<SharedPathfindingJob>
  fillRegion: (jobId: number, bounds: PathfindingFillBounds) => Promise<ExactExplorationRegion>
  control: (jobId: number, computerId: number, action: PathfindingAction) => Promise<unknown>
}

export interface ExplorationGeometrySelection {
  jobId: number
  hasGeometry: boolean
  selectedShapeId: string | null
}

type ExplorationWorkflowProps = {
  scope: MiningDraftScope
  editing: boolean
  visible: boolean
  onHide: () => void
  onActivate: () => void
  toolbar: { elements: HTMLDivElement | null; tools: HTMLDivElement | null }
  panel: HTMLDivElement | null
} & (
  | { computer: ComputerData; available: boolean; shared?: never }
  | {
      shared: SharedExplorationEditor
      selectedShapeId?: string
      deleteJob?: ExplorerJobDeleteAction
      onGeometryChange?: (selection: ExplorationGeometrySelection) => void
      computer?: never
      available?: never
    }
)

const defaultSeed = { x: 0, y: SEA_LEVEL, z: 0 }
const emptyShapes: readonly MiningShape[] = []
const emptyCubes: readonly ExplorationCube[] = []
const sharedNamespace = (id: number): string => `${EXPLORATION_DRAFT_NAMESPACE}:shared:${id}`
const legacyNamespace = (id: number): string => `${EXPLORATION_DRAFT_NAMESPACE}:${id}`

type CubeSplitTarget = {
  cube: ExplorationCube
  expectedBoxes: readonly ExplorationCube[]
  draftShapeId?: string
}

function storedShapes(storageKey: string, namespace: string): MiningShape[] {
  try {
    const store = restoreMiningDraftStore(localStorage.getItem(`${storageKey}:${namespace}`))
    return store.drafts.find(({ id }) => id === store.rememberedId)?.shapes ?? []
  } catch {
    return []
  }
}

/** A shared job and a legacy turtle can use the same tools without sharing drafts. */
export function ExplorationWorkflow(props: ExplorationWorkflowProps): React.JSX.Element {
  const namespace = props.shared
    ? sharedNamespace(props.shared.job.id)
    : legacyNamespace(props.computer.id)
  return <ExplorationEditor key={`${miningDraftStorageKey(props.scope)}:${namespace}`}
    {...props} namespace={namespace} />
}

function ExplorationEditor(props: ExplorationWorkflowProps & { namespace: string }): React.JSX.Element {
  const fullscreenViewport = useContext(FullscreenViewportContext)
  const { computer, available, shared, scope, editing, visible, onHide, onActivate, toolbar, panel, namespace } = props
  const job = shared?.job
  const requestedShapeId = props.shared ? props.selectedShapeId : undefined
  const deleteJob = props.shared ? props.deleteJob : undefined
  const onGeometryChange = props.shared ? props.onGeometryChange : undefined
  const draft = useScopedMiningDraft(scope, true, namespace)
  const anchor = useRef<(() => MinePoint) | null>(null)
  const initializedSeed = useRef(false)
  const [elementMode, setElementMode] = useState<MiningElementMode>('cube')
  const [requestedTool, setRequestedTool] = useState<{ tool: MiningTool } | null>(null)
  const [loopCut, setLoopCut] = useState(false)
  const [chunkActive, setChunkActive] = useState(false)
  const [chunks, setChunks] = useState<ChunkCoordinate[]>([])
  const [fillActive, setFillActive] = useState(false)
  const [fillLayer, setFillLayer] = useState(false)
  const [fill, setFill] = useState(() => fillBounds(computer ?? defaultSeed))
  const [gap, setGap] = useState<ExactExplorationRegion | null>(null)
  const [selectionSource, setSelectionSource] = useState<'geometry' | 'fill'>('geometry')
  const [surveyOverride, setSurveyOverride] = useState<PathfindingSurveyMode>()
  const [legacyApplied, setLegacyApplied] = useState<AppliedExplorationRegion>()
  const [selectedTurtle, setSelectedTurtle] = useState<number | null>(null)
  const [selectedAppliedCubeId, setSelectedAppliedCubeId] = useState<string>()
  const [regionReveal, setRegionReveal] = useState(0)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [gestureOpen, setGestureOpen] = useState(false)
  const [message, setMessage] = useState('')
  const openingDeleteDialog = useRef(false)
  const [regionMenu, setRegionMenu] = useState<{
    x: number
    y: number
    canvas: HTMLCanvasElement
    split?: CubeSplitTarget
  } | null>(null)
  const regionMenuLabel = regionMenu?.split ? 'Pathfinding cube actions' : 'Pathfinding job actions'
  const active = draft.activeDraft
  const shape = active?.shapes.find(({ id }) => id === draft.editorSelection.shapeId)
  const box = shape?.geometry.kind === 'box' ? shape.geometry : undefined
  const selectedFace = draft.editorSelection.element?.kind === 'face'
    ? draft.editorSelection.element.index : undefined
  const canEdit = !job || (job.can_edit && !job.active)
  const editBlocker = job?.active
    ? 'Pause the active turtle to edit this job.'
    : !canEdit
      ? 'Only the job owner or an administrator can edit this region.'
      : busy
        ? 'Wait for the current Pathfinding request.'
        : gestureOpen
          ? 'Finish or cancel the current viewport edit.'
          : ''
  const editingLocked = !!editBlocker
  const deleteUnavailable = deleteJob?.unavailable ?? (busy ? 'Wait for the current Pathfinding request.' : undefined)
  const canOpenRegionMenu = !!deleteJob && !fillActive && !chunkActive
  const canAddShape = !!active && active.shapes.length < MINE_LIMITS.cubes
  const addCubeBlocker = editBlocker || (
    !active ? 'Waiting for the cube draft to load.'
      : !canAddShape ? `This draft already has ${MINE_LIMITS.cubes} shapes.` : ''
  )
  const saved = job ? job.region : legacyApplied?.region ?? null
  const savedBoxes = saved && 'boxes' in saved ? saved.boxes : emptyCubes
  const loaded = !!(job || legacyApplied)
  const supportsCubeBounds = job?.supports_cube_bounds ?? legacyApplied?.supports_cube_bounds
  const query = new URLSearchParams({ world_id: String(scope.worldId), dimension: scope.dimension })
  const endpoint = computer && `/exploration/${computer.id}`
  const path = endpoint && `${endpoint}/region?${query}`
  const mounted = useRef(false)
  const created = useRef(false)
  const jobId = job?.id
  const jobName = job && pathfindingJobName(job)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (!active && !created.current && (jobId === undefined || editing)) {
      created.current = true
      draft.createDraft(jobName ?? 'Exploration region')
    }
    else if (active && draft.mode !== 'mining') draft.setMode('mining')
  }, [active, draft, editing, jobId, jobName])
  const requestedSelection = useRef<string | null>(null)
  useEffect(() => {
    if (!editing || !requestedShapeId) requestedSelection.current = null
    else if (requestedSelection.current !== requestedShapeId &&
      active?.shapes.some(({ id }) => id === requestedShapeId)) {
      requestedSelection.current = requestedShapeId
      draft.setEditorSelection({ shapeId: requestedShapeId })
    }
  }, [active, draft, editing, requestedShapeId])
  const hasGeometry = !!(active?.shapes.length || saved || gap)
  useEffect(() => {
    if (jobId !== undefined)
      onGeometryChange?.({ jobId, hasGeometry, selectedShapeId: shape?.id ?? null })
  }, [hasGeometry, jobId, onGeometryChange, shape?.id])
  useEffect(() => {
    if (!jobId || !editing || initializedSeed.current) return
    initializedSeed.current = true
    const center = anchor.current?.() ?? defaultSeed
    const seed = { x: center.x, y: center.y, z: center.z }
    for (const axis of MINE_AXES) {
      const { min, max } = MINE_BOUNDS[axis]
      seed[axis] = Math.max(min, Math.min(max, Math.round(seed[axis])))
    }
    setFill(fillBounds(seed))
  }, [editing, jobId])
  useEffect(() => {
    if (!path) return
    const abort = new AbortController()
    void api<AppliedExplorationRegion>(path, 'GET', undefined, undefined, abort.signal)
      .then((applied) => {
        if (abort.signal.aborted) return
        setLegacyApplied(applied)
      })
      .catch((error) => { if (!abort.signal.aborted) setMessage(error.message) })
    return () => abort.abort()
  }, [path])
  useEffect(() => {
    if (!editing || !visible || !canOpenRegionMenu) setRegionMenu(null)
    if (editing && visible) return
    setRequestedTool(null)
    setLoopCut(false)
    setChunkActive(false)
    setFillActive(false)
  }, [canOpenRegionMenu, editing, visible])

  const shapes = useMemo(() => (active?.shapes ?? []).map(({ id, geometry }) => ({
    id, draftId: active!.id, geometry, surface: explorationSurface(geometry)
  })), [active])
  const savedShapes = useMemo(() => savedBoxes.map((cube, index) => {
    const geometry = { ...cube, kind: 'box' as const }
    return { id: `applied-cube:${index}`, draftId: '', geometry, surface: explorationSurface(geometry) }
  }), [savedBoxes])
  const paintChunks = useCallback((cells: ChunkCoordinate[], mode: ChunkBrushMode) => {
    setChunks((current) => applyChunkBrush(current, cells, mode))
  }, [])
  const selectCubeRegion = (): void => {
    setGap(null)
    setFillActive(false)
    setSelectionSource('geometry')
  }
  const addChunks = (): void => {
    if (!active || editingLocked || !chunks.length) return
    const result = geometryFromChunks(chunks, scope.dimension, MINE_LIMITS.cubes - active.shapes.length)
    if (!result.ok) { setMessage(result.error); return }
    draft.addShapes(result.geometries.map((geometry) => ({
      id: newMiningId(), geometry, block_types: null
    })))
    setChunks([])
    setChunkActive(false)
    selectCubeRegion()
    setMessage('Chunks added to the Pathfinding draft.')
  }
  const addCube = (): void => {
    if (!canAddShape || editingLocked) return
    draft.addBox(anchor.current?.() ?? computer ?? defaultSeed)
    setChunkActive(false)
    selectCubeRegion()
  }
  const changeElementMode = (next: MiningElementMode): void => {
    if (editingLocked || next === elementMode) return
    setChunkActive(false)
    setFillActive(false)
    if (next === 'cube') draft.setEditorSelection({ shapeId: shape?.id ?? null })
    setElementMode(next)
  }
  const changeHistory = (direction: 'undo' | 'redo'): void => {
    if (editingLocked) return
    selectCubeRegion()
    if (direction === 'undo') draft.undoGeometry()
    else draft.redoGeometry()
  }
  const deleteShape = (): void => {
    if (!shape || editingLocked) return
    draft.deleteShape(shape.id)
    selectCubeRegion()
  }
  const viewport: MiningViewportDraft = {
    scopeKey: draft.reference?.scopeKey ?? namespace,
    draftId: draft.selectedId,
    mode: 'mining',
    canEnterMining: true,
    onModeChange: () => {},
    display: 'shape',
    shapes,
    activeShapeId: shape?.id ?? null,
    selectedFace,
    requestedTool,
    showOpenBoundaries: draft.hasOpenBoundaries,
    onSelect: (_draftId, shapeId, face) => draft.setEditorSelection({
      shapeId, element: face === undefined ? undefined : { kind: 'face', index: face }
    }),
    onClearSelection: () => draft.setEditorSelection({ shapeId: null }),
    onClearFace: () => draft.setEditorSelection({ shapeId: shape?.id ?? null }),
    onHideSelection: onHide,
    onAddMenu: addCube,
    onShapeMenu: (_point, picked) => {
      if (picked.draftId) draft.setEditorSelection({ shapeId: picked.id })
    },
    regionMenu: canOpenRegionMenu ? {
      shapes: shapes.length || gap ? shapes : savedShapes,
      appliedShapes: !gap && shapes.length ? savedShapes : undefined,
      runs: explorationRuns(gap ?? saved),
      open: (point, canvas, picked) => {
        let split: CubeSplitTarget | undefined
        if (picked && !editingLocked && selectionSource === 'geometry') {
          if (picked.draftId) draft.setEditorSelection({ shapeId: picked.id })
          const canSplit = picked.draftId
            ? shapes.filter(({ geometry }) => explorationCuboid(geometry)).length > 1
            : savedBoxes.length > 1
          const cube = canSplit && explorationCuboid(picked.geometry)
          if (cube && !draftCubeBoundsError(cube)) {
            split = {
              cube: { lower: cube.lower, upper: cube.upper },
              expectedBoxes: savedBoxes,
              draftShapeId: picked.draftId ? picked.id : undefined
            }
          }
        }
        setRegionMenu({ ...point, canvas, split })
      },
      deleteJob: busy ? undefined : deleteJob?.open
    } : undefined,
    onHistory: changeHistory,
    brushActive: fillActive || busy || !canEdit,
    chunkActive,
    onAddChunks: addChunks,
    elementMode,
    onElementModeChange: changeElementMode,
    loopCutActive: loopCut,
    onLoopCutChange: setLoopCut,
    cutLimit: loopCutLimit,
    previewCut: (geometry, axis, cuts) => {
      const result = editExplorationGeometry(geometry, { shapeId: '', kind: 'loop-cut', axis, cuts })
      return result ? explorationSurface(result) : undefined
    },
    previewTransform: (geometry, edit) => {
      const result = editExplorationGeometry(geometry, { shapeId: '', ...edit })
      return result ? explorationSurface(result) : undefined
    },
    onEdit: (edit): string | void => {
      if (!canEdit || inFlight.current) return 'Exploration geometry is locked.'
      const target = active?.shapes.find(({ id }) => id === edit.shapeId)
      const result = target && editExplorationGeometry(target.geometry, edit)
      if (!result) return 'This edit cannot be applied to the selected shape.'
      setGap(null)
      setSelectionSource('geometry')
      draft.commitGeometry(edit.shapeId, result)
    },
    onStatusChange: setMessage,
    onPreviewOpenChange: setGestureOpen
  }
  const usingFill = selectionSource === 'fill'
  const surveyMode = surveyOverride ?? job?.survey_mode ?? 'exact'
  const surveyModeToApply = usingFill ? 'exact' : surveyMode
  const draftShapes = active?.shapes ?? emptyShapes
  const authored = useMemo(
    () => supportsCubeBounds
      ? explorationDraftRegion(draftShapes)
      : { region: draft.areaRuns ? { runs: draft.areaRuns } : null, error: draft.areaError },
    [draftShapes, draft.areaRuns, draft.areaError, supportsCubeBounds]
  )
  const region = usingFill ? gap : authored.region
  const run = async (action: () => Promise<void>): Promise<void> => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setMessage('')
    try { await action() }
    catch (error) {
      if (mounted.current) setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }
  const moveCube = (): void => {
    if (!shared || !regionMenu?.split || editingLocked) return
    const { cube, expectedBoxes, draftShapeId } = regionMenu.split
    void run(async () => {
      const created = await shared.splitCube(shared.job.id, cube, expectedBoxes)
      if (!mounted.current) return
      if (draftShapeId) draft.deleteShape(draftShapeId)
      setMessage(`Cube moved to ${pathfindingJobName(created)}.`)
    })
  }
  const previewGap = (): void => {
    setGap(null)
    const bounds = fillLayer
      ? {
          seed: fill.seed,
          lower: { ...fill.lower, y: fill.seed.y },
          upper: { ...fill.upper, y: fill.seed.y },
          layer_only: true
        }
      : fill
    void run(async () => {
      const region = shared
        ? await shared.fillRegion(shared.job.id, bounds)
        : (await api<{ region: ExactExplorationRegion }>(`${endpoint}/fill?${query}`, 'POST', bounds)).region
      if (!mounted.current) return
      setGap(region); setFillActive(false)
      setMessage('Enclosed unknown gap selected. Apply region to save it.')
    })
  }
  const transform = (tool: MiningTool): void => {
    setChunkActive(false)
    setLoopCut(false)
    selectCubeRegion()
    setRequestedTool({ tool })
  }
  const faceSelect = elementMode === 'face'
  const canTransform = !!shape && !editingLocked && !chunkActive && !fillActive &&
    (!faceSelect || selectedFace !== undefined)
  const canLoopCut = !!shape && canEdit && !busy && (!gestureOpen || loopCut) &&
    MINE_AXES.some((axis) => loopCutLimit(shape.geometry, axis) > 0)
  const updatingSavedStyle = !usingFill && !active?.shapes.length && !!saved &&
    surveyOverride !== undefined && surveyOverride !== job?.survey_mode
  const regionToApply = updatingSavedStyle ? saved : region
  const matchesApplied = useMemo(() => sameExplorationRegion(regionToApply, saved), [regionToApply, saved])
  const pendingRegion = updatingSavedStyle || (
    (usingFill ? !!gap : draftShapes.length > 0) &&
    (!matchesApplied || surveyModeToApply !== (job?.survey_mode ?? 'exact'))
  )
  const applyBlocker = editBlocker ||
    (!loaded && 'Wait for the applied region to load.') ||
    ((chunkActive || chunks.length > 0) && 'Add or clear selected chunks before applying.') ||
    (!usingFill && !updatingSavedStyle &&
      (authored.error || (draft.hasOpenBoundaries && 'Close the open geometry before applying.'))) ||
    (!regionToApply && (usingFill ? 'Select an enclosed gap before applying.' : 'Add a cube before applying.')) ||
    ''
  const targetId = job?.active
    ? job.active_computer_id
    : job?.computer_ids.find((id) => id === selectedTurtle) ??
      job?.paused_computer_ids?.[0] ?? job?.computer_ids[0]
  const target = shared?.computers.find(({ id }) => id === targetId)
  const targetName = target ? deviceName(target) : `Turtle #${targetId}`
  const canControlTarget = !!shared && !!target?.online && !!target.program_control &&
    target.program_status !== 'manual' && shared.canControl(target)
  const sharedTurtleBlocker = (targetId == null && (job?.computer_ids.length
    ? 'Choose a turtle under Run with.'
    : 'Assign a turtle to this job from Turtle details.')) ||
    (!target?.online && 'The assigned turtle is offline.') ||
    (!target?.program_control && 'Update the turtle controller to enable remote programs.') ||
    (target?.program_status === 'manual' && 'End manual control before starting.') ||
    (!canControlTarget && 'Wait for a live connection or choose a turtle you can control.') ||
    (['busy', 'exploring', 'pausing'].some((status) => target?.program_status === status) &&
      'Wait for the assigned turtle to become idle.')
  const startBlocker = (job?.active && 'This job already has an active turtle.') ||
    (!loaded && 'Wait for the applied region to load.') ||
    (!saved && 'Apply a region before starting.') ||
    (job?.can_edit && pendingRegion && 'Apply the region changes before starting.') ||
    ((busy || gestureOpen) && 'Finish the current Pathfinding action before starting.') ||
    (shared ? sharedTurtleBlocker : (!available && 'Select an online turtle that you can control.')) ||
    ''
  const canPause = shared
    ? canControlTarget && !!job?.active && !busy && target?.program_status !== 'pausing'
    : available && !busy
  const canImport = !!job && !!active && !active.shapes.length && !usingFill
  const storageKey = miningDraftStorageKey(scope)
  const legacyShapes = useMemo(() => targetId == null || !canImport
    ? [] : storedShapes(storageKey, legacyNamespace(targetId)), [canImport, storageKey, targetId])
  const importAppliedBounds = (selectedIndex = 0): boolean => {
    if (!saved || editingLocked) return false
    const boxes = [...authoredBoxes(saved), ...miningRunBoxes(explorationRuns(saved) ?? [])]
    if (boxes.length > MINE_LIMITS.cubes) {
      setMessage('This region needs more than 32 cubes. Add cubes or use Fill to replace it.')
      return false
    }
    const imported = boxes.map((geometry) => ({ id: newMiningId(), geometry, block_types: null }))
    draft.addShapes(imported)
    if (selectedIndex > 0 && imported[selectedIndex])
      draft.setEditorSelection({ shapeId: imported[selectedIndex].id })
    return true
  }
  const save = async (next: ExplorationRegion | null): Promise<void> => {
    if (shared) {
      const mode = next && job?.survey_mode ? surveyModeToApply : undefined
      await shared.saveRegion(shared.job.id, next, mode)
      if (mounted.current) setSurveyOverride(undefined)
    }
    else if (path) {
      const { region } = await api<{ region: ExplorationRegion | null }>(path, 'PUT', { region: next })
      if (mounted.current) setLegacyApplied({ ...legacyApplied, region })
    }
    if (mounted.current) setMessage(next
      ? 'Region applied. Start/resume exploration when ready.'
      : 'Region removed. Apply new bounds before starting.')
  }
  const control = (action: PathfindingAction): void => {
    if (action === 'start' ? !!startBlocker : !canPause) return
    void run(async () => {
      if (shared && target) {
        await shared.control(shared.job.id, target.id, action)
        if (mounted.current) setMessage(action === 'pause'
          ? `Pause requested for ${targetName}.`
          : `Bounded exploration start requested for ${targetName}.`)
      } else if (computer) {
        await api(`/computers/${computer.id}/program?${query}`, 'POST', { program: 'explorer', action })
        if (mounted.current) setMessage(action === 'pause'
          ? 'Pause requested. Wait until the turtle is paused, then apply the region.'
          : 'Bounded exploration start requested.')
      }
    })
  }
  const editTools: ViewportEditControls = {
    mode: 'mining',
    elementMode,
    hasSelection: !!shape,
    onAddCube: addCubeBlocker ? undefined : addCube,
    onMove: canTransform ? () => transform('move') : undefined,
    onScale: canTransform && !faceSelect ? () => transform('scale') : undefined,
    onExtrude: canTransform && faceSelect ? () => transform('extrude') : undefined,
    onDuplicate: shape && canAddShape && !editingLocked
      ? () => {
          draft.duplicateShape(shape.id)
          selectCubeRegion()
        }
      : undefined,
    onLoopCut: canLoopCut ? () => {
      setLoopCut(!loopCut)
      setChunkActive(false)
      selectCubeRegion()
    } : undefined,
    loopCutActive: loopCut,
    onChunkSelect: editingLocked ? undefined : () => {
      setChunkActive(!chunkActive)
      setLoopCut(false)
      selectCubeRegion()
    },
    chunkActive,
    chunkCount: chunks.length,
    onAddChunks: !editingLocked && chunks.length ? addChunks : undefined,
    onClearChunks: !editingLocked && chunks.length ? () => setChunks([]) : undefined
  }
  const previewUsesDraft = !usingFill && draftShapes.length > 0
  const inspectedCube = savedShapes.find(({ id }) => id === selectedAppliedCubeId) ?? savedShapes[0]
  const previewShapes = previewUsesDraft ? draftShapes : usingFill && gap ? emptyShapes : savedShapes
  const previewRegion = usingFill && gap ? gap : previewUsesDraft ? region : saved
  const previewSelection = previewUsesDraft ? shape?.id : inspectedCube?.id
  const selectPreviewShape = (id: string): void => {
    if (previewUsesDraft) draft.setEditorSelection({ shapeId: id })
    else setSelectedAppliedCubeId(id)
    setRegionReveal((current) => current + 1)
  }
  const addPanelCube = (): void => {
    if (canImport && saved && !importAppliedBounds()) return
    if (!editing) onActivate()
    addCube()
  }
  const editPanelBounds = (): void => {
    const index = inspectedCube ? savedShapes.indexOf(inspectedCube) : 0
    if (importAppliedBounds(index) && !editing) onActivate()
  }
  const panelUnapplied = !saved || pendingRegion
  const applyRegion = (): void => { void run(() => save(regionToApply)) }
  const panelAction = job?.active ? {
    kind: 'pause' as const,
    label: 'Pause survey',
    blocker: canPause ? '' : target?.program_status === 'pausing'
      ? 'Waiting for the active turtle to pause.'
      : 'The active turtle must be online and under your control to pause.',
    run: () => control('pause')
  } : panelUnapplied && job?.can_edit ? {
    kind: 'apply' as const,
    label: 'Apply region',
    blocker: applyBlocker,
    run: applyRegion
  } : {
    kind: 'start' as const,
    label: targetId != null && job?.paused_computer_ids?.includes(targetId)
      ? 'Resume survey' : 'Start survey',
    blocker: startBlocker,
    run: () => control('start')
  }
  const panelMessage = message || draft.storageError || draft.error || (draftShapes.length ? authored.error : '')
  const cubeFields = (bounds: ExplorationCube, readOnly = false): React.JSX.Element => (
    <fieldset className="pathfinding-coordinates" disabled={readOnly || editingLocked}>
      <legend>Cube bounds (inclusive)</legend>
      {(['lower', 'upper'] as const).map((corner) => (
        <PointFields key={corner} label={corner} point={bounds[corner]} onChange={(point) => {
          if (!shape || !box) return
          draft.commitGeometry(shape.id, { ...box, [corner]: point })
          selectCubeRegion()
        }} />
      ))}
    </fieldset>
  )
  const fillFields = usingFill && (
    <fieldset className="pathfinding-coordinates" disabled={editingLocked}>
      <legend>Fill bounds (inclusive)</legend>
      <p>
        Click a mapped face to pick the neighboring gap cell, or enter XYZ. Solid terrain
        may touch diagonally. Known air is excluded and cannot seal a leak. Open or
        oversized gaps are rejected.
      </p>
      <label>
        <input type="checkbox" checked={fillLayer} onChange={(event) => {
          setFillLayer(event.target.checked)
          setGap(null)
        }} />
        Search only at the seed&apos;s Y level (for gaps open above or below)
      </label>
      <PointFields label="Seed" point={fill.seed} onChange={(seed) => { setFill({ ...fill, seed }); setGap(null) }} />
      <PointFields label="Fill lower" point={fill.lower} onChange={(lower) => { setFill({ ...fill, lower }); setGap(null) }} />
      <PointFields label="Fill upper" point={fill.upper} onChange={(upper) => { setFill({ ...fill, upper }); setGap(null) }} />
      {shared && (
        <div className="pathfinding-region-tools">
          <button type="button" onClick={previewGap}>Select enclosed gap</button>
          <button type="button" onClick={selectCubeRegion}>Use cube region</button>
        </div>
      )}
    </fieldset>
  )
  const regionRules = (
    <small>
      The region limits where the turtle surveys. It may travel through known air outside
      the bounds to reach the region or return home. No digging or blind entry.
    </small>
  )
  const regionDetails = (
    <>
      {region && (
        <p>
          {regionSummary(region, !usingFill && surveyMode === 'terrain' ? 'cells inside the bounds' : 'selected cells')}
          {gap ? ' · Fill preview' : ' · Cube preview'}
        </p>
      )}
      <p>
        {!loaded ? 'Loading applied region…' : saved
          ? `${regionSummary(saved)} applied to ${shared ? 'this job' : 'this turtle'}${job?.survey_mode === 'terrain' ? ' as terrain bounds' : ''}`
          : 'Apply a region before starting exploration from this tool.'}
      </p>
      <small>
        {supportsCubeBounds
          ? 'Fill searches up to 65,536 cells. Custom meshes save as up to 16,384 exact runs.'
          : 'Exact regions support up to 65,536 cells and 16,384 runs.'}
      </small>
    </>
  )
  const surveySettings = shared && job && (
    <>
      {job.survey_mode && !usingFill && (
        <>
          <label>
            Survey style
            <select aria-label="Survey style" value={surveyMode} disabled={editingLocked}
              onChange={(event) => setSurveyOverride(event.target.value as PathfindingSurveyMode)}>
              <option value="terrain">Follow terrain</option>
              <option value="exact">Survey every reachable cell</option>
            </select>
          </label>
          {surveyMode === 'terrain' && (
            <small>Place the turtle near the ground. It follows terrain and one-block steps without filling the sky with scans.</small>
          )}
        </>
      )}
      {usingFill && <small>Enclosed gaps always use an exact survey.</small>}
      {job.use_geo_scanner !== undefined && (
        <label>
          <input type="checkbox" checked={job.use_geo_scanner} disabled={editingLocked} onChange={(event) => {
            const enabled = event.currentTarget.checked
            void run(async () => {
              await shared.setGeoScanner(job.id, enabled)
              if (mounted.current) setMessage(`Geo Scanner ${enabled ? 'enabled' : 'disabled'}.`)
            })
          }} />{' '}
          Use Geo Scanner
        </label>
      )}
      <small>
        {job.use_geo_scanner
          ? 'Geo Scanner discoveries outside the applied region are discarded. The turtle inspects adjacent blocks when it can’t scan.'
          : 'Bounded exploration uses adjacent block inspections.'}
      </small>
    </>
  )
  const regionControls = (
    <>
      {!visible && <p>Hidden in the viewport. Use the eye in Explorer to show this job.</p>}
      {usingFill ? fillFields : (
        <>
          <div className="pathfinding-region-tools">
            <button type="button" disabled={!visible || !!addCubeBlocker}
              title={addCubeBlocker} onClick={addPanelCube}>
              Add cube
            </button>
            {canImport && saved && (
              <button type="button" disabled={editingLocked}
                onClick={editPanelBounds}>
                Edit applied bounds
              </button>
            )}
            {visible && shape && (
              <button type="button" disabled={editingLocked} onClick={deleteShape}>
                {box ? 'Delete cube' : 'Delete shape'}
              </button>
            )}
          </div>
          {previewShapes.length > 0 && (
            <label>
              Selected shape
              <select value={previewSelection ?? ''} disabled={busy || gestureOpen}
                onChange={(event) => selectPreviewShape(event.target.value)}>
                {previewSelection == null && <option value="" disabled>Choose a shape</option>}
                {previewShapes.map(({ id, geometry }, index) => (
                  <option key={id} value={id}>{geometry.kind === 'box' ? 'Cube' : 'Shape'} {index + 1}</option>
                ))}
              </select>
            </label>
          )}
          {box ? cubeFields(box) : !previewUsesDraft && inspectedCube && cubeFields(inspectedCube.geometry, true)}
        </>
      )}
      {regionDetails}
      {regionRules}
    </>
  )
  return (
    <>
      <MiningViewport enabled={editing && visible} selection={{ painted: [], keep: [] }} brush="paint"
        anchor={anchor} draft={viewport} overlayColor={PATHFINDING_COLOR} />
      {visible && (chunkActive || chunks.length > 0) && (
        <MiningChunkSelection enabled={editing && chunkActive && !editingLocked} selected={chunks}
          onPaint={paintChunks} dimension={scope.dimension} color={PATHFINDING_COLOR} />
      )}
      {visible && gap && <BlocksOverlay runs={gap.runs} color={PATHFINDING_COLOR} name="Unknown exploration gap preview" />}
      {visible && !gap && saved && (
        <AppliedRegionOverlay region={saved} name="Applied exploration region" />
      )}
      <FillGapPicker enabled={visible && editing && fillActive && !editingLocked} onPick={(seed) => {
        setFill(fillBounds(seed))
        setGap(null)
        setMessage('Gap seed picked. Check the explicit bounds, then select enclosed gap.')
      }} />
      <Html fullscreen calculatePosition={(_object, _camera, size) => [size.width / 2, size.height / 2]}
        style={{ pointerEvents: 'none' }}>
        {regionMenu && deleteJob && visible && editing && (
          <DropdownMenu.Root open onOpenChange={(open) => { if (!open) setRegionMenu(null) }}>
            <DropdownMenu.Trigger
              className="mining-shape-menu-anchor"
              style={{ left: regionMenu.x, top: regionMenu.y }}
              aria-label={regionMenuLabel}
              tabIndex={-1}
            />
            <DropdownMenu.Portal container={fullscreenViewport}>
              <DropdownMenu.Content
                className="explorer-view-menu"
                aria-label={regionMenuLabel}
                align="start"
                onCloseAutoFocus={(event) => {
                  event.preventDefault()
                  if (!openingDeleteDialog.current) regionMenu.canvas.focus({ preventScroll: true })
                  openingDeleteDialog.current = false
                }}
              >
                {regionMenu.split && (
                  <DropdownMenu.Item className="explorer-view-option" disabled={editingLocked} onSelect={moveCube}>
                    <IconFolderSymlink size={18} aria-hidden="true" />
                    Move cube to new job
                  </DropdownMenu.Item>
                )}
                <DropdownMenu.Item
                  className="explorer-view-option delete-turtle-action"
                  disabled={!!deleteUnavailable}
                  title={deleteUnavailable}
                  onSelect={() => {
                    openingDeleteDialog.current = true
                    deleteJob.open(regionMenu.canvas)
                  }}
                >
                  <IconTrash size={18} aria-hidden="true" />
                  <span>Delete job</span>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
        {visible && toolbar.elements && createPortal(
          <div onClick={editing ? undefined : onActivate}>
            <MiningElementControl
              elementMode={elementMode}
              onElementModeChange={changeElementMode}
              label="Exploration element selection"
              disabled={editingLocked}
            />
          </div>,
          toolbar.elements
        )}
        {toolbar.tools && createPortal(
          <>
            {visible && <div onClick={editing ? undefined : onActivate}>
              <MiningEditTools controls={editTools} label="Exploration edit tools"
                addCubeUnavailable={addCubeBlocker}>
                <button type="button" aria-label="Fill Mode" title="Fill Mode — select an enclosed gap"
                  aria-pressed={fillActive} disabled={editingLocked} onClick={() => {
                    setFillActive(!fillActive)
                    setChunkActive(false)
                    setLoopCut(false)
                    setSelectionSource('fill')
                  }}>
                  <IconLasso aria-hidden="true" />
                </button>
                {usingFill && (
                  <>
                    <button type="button" aria-label="Select enclosed gap" title="Select enclosed gap"
                      disabled={editingLocked} onClick={previewGap}>
                      <IconScan aria-hidden="true" />
                    </button>
                    <button type="button" aria-label="Use cube region" title="Use cube region"
                      disabled={editingLocked} onClick={selectCubeRegion}>
                      <IconCube aria-hidden="true" />
                    </button>
                  </>
                )}
                {canImport && saved && (
                  <button type="button" aria-label="Edit applied bounds" title="Copy applied bounds into the cube draft"
                    disabled={editingLocked} onClick={() => importAppliedBounds()}>
                    <IconDownload aria-hidden="true" />
                  </button>
                )}
                {legacyShapes.length > 0 && (
                  <button type="button" aria-label="Copy legacy turtle draft"
                    title={`Copy legacy draft from ${targetName}`}
                    disabled={editingLocked} onClick={() => {
                      draft.addShapes(legacyShapes.map((shape) => ({ ...shape, id: newMiningId() })))
                    }}>
                    <IconCopy aria-hidden="true" />
                  </button>
                )}
              </MiningEditTools>
              <MiningChunkActions {...editTools} />
            </div>}
            <div className="viewport-mining-tools" role="group" aria-label="Exploration actions">
              <button type="button" aria-label="Pause exploration"
                title={target ? `Pause exploration on ${targetName}` : 'Pause exploration'}
                disabled={!canPause} onClick={() => control('pause')}>
                <IconPlayerPause aria-hidden="true" />
              </button>
              <button type="button" aria-label="Apply region" title={applyBlocker || 'Apply region'}
                disabled={!!applyBlocker} onClick={applyRegion}>
                <IconDeviceFloppy aria-hidden="true" />
              </button>
              <button type="button" aria-label="Start / resume"
                title={startBlocker || (target ? `Start / resume exploration on ${targetName}` : 'Start / resume exploration')}
                disabled={!!startBlocker} onClick={() => control('start')}>
                <IconPlayerPlay aria-hidden="true" />
              </button>
              <button type="button" aria-label="Remove applied bounds" title="Remove applied bounds"
                disabled={!loaded || editingLocked || !saved} onClick={() => void run(() => save(null))}>
                <IconBoxOff aria-hidden="true" />
              </button>
            </div>
          </>,
          toolbar.tools
        )}
        {panel && createPortal(shared && job ? (
          <PathfindingJobPanel
            job={job}
            computers={shared.computers}
            targetId={targetId}
            onSelectTurtle={setSelectedTurtle}
            busy={busy}
            unapplied={panelUnapplied}
            preview={
              <PathfindingRegionPreview blocks={shared.blocks} shapes={previewShapes} runs={explorationRuns(previewRegion)}
                selectedId={previewSelection} turtle={target}
                summary={previewRegion ? regionSummary(previewRegion) : ''}
                onSelect={usingFill || busy || gestureOpen ? undefined : selectPreviewShape} />
            }
            region={regionControls}
            regionSummary={pendingRegion ? 'Unapplied changes' : saved ? 'Applied' : 'Not applied'}
            revealRegion={`${selectionSource}:${shape?.id ?? ''}:${regionReveal}`}
            survey={surveySettings}
            surveySummary={usingFill ? 'Enclosed gap' : surveyMode === 'terrain' ? 'Follow terrain' : 'Every reachable cell'}
            message={panelMessage}
            action={panelAction}
          />
        ) : (
          <section className="exploration-region-panel" aria-label="Exploration region">
            <header><strong>Pathfinding · #{computer?.id}</strong></header>
            {(addCubeBlocker || startBlocker) && (
              <p role="status"><strong>{addCubeBlocker || startBlocker}</strong></p>
            )}
            {regionRules}
            {box && cubeFields(box)}
            {visible && shape && (
              <button type="button" disabled={editingLocked} onClick={deleteShape}>Delete cube</button>
            )}
            {visible && !shape && <p>Add or select a cube in the viewport to edit its exact bounds.</p>}
            {!visible && <p>Hidden in the viewport. Use the eye in Explorer to show this job.</p>}
            {fillFields}
            <p role="status">{panelMessage}</p>
            {regionDetails}
            <small>Bounded exploration uses adjacent block inspections.</small>
          </section>
        ), panel)}
      </Html>
    </>
  )
}

function regionSummary(region: ExplorationRegion, cellLabel = 'cells'): string {
  if ('boxes' in region) {
    const cubes = `${region.boxes.length} ${region.boxes.length === 1 ? 'cube' : 'cubes'}`
    return region.mesh ? `${cubes} and ${miningRunVolume(region.mesh.runs).toLocaleString()} exact cells` : cubes
  }
  return `${miningRunVolume(region.runs).toLocaleString()} ${cellLabel}`
}

function authoredBoxes(region: ExplorationRegion | null): MiningBox[] {
  return region && 'boxes' in region ? region.boxes.map((box) => ({ ...box, kind: 'box' })) : []
}

function AppliedRegionOverlay({ region, name }: {
  region: ExplorationRegion
  name: string
}): React.JSX.Element {
  const surfaces = useMemo(() => authoredBoxes(region).map(explorationSurface), [region])
  const runs = explorationRuns(region)
  return (
    <group name={name}>
      {surfaces.map((surface, index) => (
        <AuthoredOverlay key={index} surface={surface} color={PATHFINDING_COLOR} />
      ))}
      {runs && <BlocksOverlay runs={runs} color={PATHFINDING_COLOR} allowLarge />}
    </group>
  )
}

/** Yellow overlays are passive unless an Object Mode click hits a job's exact geometry. */
export function SharedPathfindingOverlays({
  jobs,
  scope,
  editingJobId,
  selectedJobId,
  picking,
  competingShapes,
  onSelect,
  onClearSelection
}: {
  jobs: readonly SharedPathfindingJob[]
  scope: MiningDraftScope
  editingJobId?: number | null
  selectedJobId?: number | null
  picking: boolean
  competingShapes?: readonly { surface: ViewportMeshSurface }[]
  onSelect: (jobId: number, shapeId?: string) => boolean | void
  onClearSelection?: () => void
}): React.JSX.Element {
  const get = useThree((state) => state.get)
  const canvas = useThree((state) => state.gl.domElement)
  const storageKey = miningDraftStorageKey(scope)
  const overlays = useMemo(() => jobs.filter(({ id }) => id !== editingJobId).map((job) => ({
    job,
    boxes: authoredBoxes(job.region).map((box) => ({ surface: explorationSurface(box) })),
    runs: explorationRuns(job.region),
    shapes: storedShapes(storageKey, sharedNamespace(job.id)).map(({ id, geometry }) => ({
      id, surface: explorationSurface(geometry)
    }))
  })), [editingJobId, jobs, storageKey])
  const latest = useRef({ overlays, competingShapes, selectedJobId, onSelect, onClearSelection })
  latest.current = { overlays, competingShapes, selectedJobId, onSelect, onClearSelection }
  useEffect(() => {
    if (!picking) return
    let press: PointerEvent | undefined
    const clear = (): void => { press = undefined }
    const down = (event: PointerEvent): void => {
      press = event.target === canvas && event.button === 0 && event.isPrimary ? event : undefined
    }
    const moved = (event: MouseEvent, start: MouseEvent): boolean =>
      Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 4
    const move = (event: PointerEvent): void => {
      if (press?.pointerId === event.pointerId && moved(event, press)) clear()
    }
    const click = (event: MouseEvent): void => {
      const start = press
      clear()
      if (!start || event.target !== canvas || event.button !== 0 || moved(event, start) ||
        event.shiftKey || event.ctrlKey || event.metaKey || event.altKey ||
        canvas.hasAttribute('data-mining-gesture')) return
      const rect = canvas.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      const { scene, camera } = get()
      const projection = createMiningProjection(camera, rect)
      const current = latest.current
      let distance = pickMiningShape(current.competingShapes ?? [], projection, point)?.distance ?? Infinity
      let selected: { id: number; shapeId?: string } | undefined
      for (const { job, shapes, boxes, runs } of current.overlays) {
        const shape = pickMiningShape(shapes, projection, point)
        const box = pickMiningShape(boxes, projection, point)
        const exact = runs ? pickMiningRegion([runs], projection, point) : undefined
        const nearest = Math.min(shape?.distance ?? Infinity, box?.distance ?? Infinity, exact?.distance ?? Infinity)
        if (nearest < distance ||
          (Number.isFinite(nearest) && nearest === distance && selected && job.id === current.selectedJobId)) {
          distance = nearest
          selected = { id: job.id, shapeId: shape?.distance === nearest ? shape.shape.id : undefined }
        }
      }
      if (!selected || turtlePrecedesMiningShape(scene, camera, projection, point, distance)) {
        current.onClearSelection?.()
      } else if (current.onSelect(selected.id, selected.shapeId) !== false) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointercancel', clear, true)
    window.addEventListener('blur', clear)
    window.addEventListener('click', click, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointercancel', clear, true)
      window.removeEventListener('blur', clear)
      window.removeEventListener('click', click, true)
    }
  }, [canvas, get, picking])
  return (
    <>
      {overlays.map(({ job, shapes, boxes, runs }) => (
        <group key={job.id} name={pathfindingJobName(job)}>
          {shapes.map(({ id, surface }) => (
            <AuthoredOverlay key={id} surface={surface} color={PATHFINDING_COLOR}
              active={job.id === selectedJobId} />
          ))}
          {boxes.map(({ surface }, index) => (
            <AuthoredOverlay key={index} surface={surface} color={PATHFINDING_COLOR}
              active={job.id === selectedJobId} />
          ))}
          {runs && <BlocksOverlay runs={runs} color={PATHFINDING_COLOR} allowLarge />}
        </group>
      ))}
    </>
  )
}

function PointFields({ label, point, onChange }: {
  label: string; point: MinePoint; onChange: (point: MinePoint) => void
}): React.JSX.Element {
  return (
    <div className="exploration-point">
      <span>{label}</span>
      {MINE_AXES.map((axis) => (
        <label key={axis}>
          {axis.toUpperCase()}
          <input type="number" step={1} aria-label={`${label} ${axis.toUpperCase()}`}
            min={MINE_BOUNDS[axis].min} max={MINE_BOUNDS[axis].max}
            value={Number.isFinite(point[axis]) ? point[axis] : ''}
            onChange={(event) => onChange({ ...point, [axis]: event.currentTarget.valueAsNumber })} />
        </label>
      ))}
    </div>
  )
}

function FillGapPicker({ enabled, onPick }: {
  enabled: boolean; onPick: (point: MinePoint) => void
}): null {
  const get = useThree((state) => state.get)
  const canvas = useThree((state) => state.gl.domElement)
  const picker = useMemo(() => createBlockPicker(), [])
  const latest = useRef(onPick)
  latest.current = onPick
  useEffect(() => {
    if (!enabled) return
    const down = (event: PointerEvent): void => {
      if (event.button !== 0 || event.buttons & 6 || !event.isPrimary) return
      event.preventDefault(); event.stopImmediatePropagation()
      const rect = canvas.getBoundingClientRect()
      const pointer = new Vector2((event.clientX - rect.left) / rect.width * 2 - 1,
        1 - (event.clientY - rect.top) / rect.height * 2)
      const normal = new Vector3()
      const { scene, camera } = get()
      const block = picker(scene, camera, pointer, normal)
      if (block) {
        const axis = MINE_AXES.reduce((a, b) => Math.abs(normal[a]) > Math.abs(normal[b]) ? a : b)
        const seed = { x: block.x, y: block.y, z: block.z }
        seed[axis] += Math.sign(normal[axis])
        latest.current(seed)
      }
    }
    canvas.addEventListener('pointerdown', down, true)
    return () => canvas.removeEventListener('pointerdown', down, true)
  }, [canvas, enabled, get, picker])
  return null
}
