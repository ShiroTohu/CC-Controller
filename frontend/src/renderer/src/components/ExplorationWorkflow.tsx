import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Html } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import {
  IconBoxOff,
  IconCube,
  IconDeviceFloppy,
  IconLasso,
  IconPlayerPause,
  IconPlayerPlay,
  IconScan
} from '@tabler/icons-react'
import { Vector2, Vector3 } from 'three'
import { api } from '../lib/api'
import type { ComputerData } from '../lib/worldState'
import type { MiningDraftScope, MinePoint } from '../lib/mineSelection'
import { MINE_AXES, MINE_BOUNDS, MINE_LIMITS } from '../lib/mineSelection'
import { newMiningId, useScopedMiningDraft } from '../hooks/useMiningDraft'
import { MiningViewport } from './MiningViewport'
import type { MiningViewportDraft } from './MiningViewport'
import { MiningChunkActions, MiningEditTools, MiningElementControl } from './MiningViewportControls'
import type { MiningElementMode, MiningTool, ViewportEditControls } from './MiningViewportControls'
import { MiningChunkSelection } from './MiningChunkSelection'
import { BlocksOverlay } from './MiningViewportOverlay'
import { applyChunkBrush } from '../lib/chunkSelection'
import type { ChunkBrushMode, ChunkCoordinate } from '../lib/chunkSelection'
import { geometryFromChunks } from '../lib/miningChunks'
import { loopCutLimit, miningRunVolume } from '../lib/miningGeometry'
import { createBlockPicker } from '../lib/blockPicking'
import {
  editExplorationGeometry,
  EXPLORATION_DRAFT_NAMESPACE,
  explorationSurface,
  fillBounds
} from '../lib/explorationRegion'
import type { ExplorationRegion } from '../lib/explorationRegion'
import { PATHFINDING_COLOR } from '../lib/viewportMode'

/** The draft, viewport tools, and Pathfinding side panel share one turtle-scoped editor. */
export function ExplorationWorkflow({
  computer, available, scope, editing, onActivate, toolbar, panel
}: {
  computer: ComputerData
  available: boolean
  scope: MiningDraftScope
  editing: boolean
  onActivate: () => void
  toolbar: { elements: HTMLDivElement | null; tools: HTMLDivElement | null }
  panel: HTMLDivElement | null
}): React.JSX.Element {
  const draft = useScopedMiningDraft(scope, true, `${EXPLORATION_DRAFT_NAMESPACE}:${computer.id}`)
  const anchor = useRef<(() => MinePoint) | null>(null)
  const [elementMode, setElementMode] = useState<MiningElementMode>('cube')
  const [requestedTool, setRequestedTool] = useState<{ tool: MiningTool } | null>(null)
  const [loopCut, setLoopCut] = useState(false)
  const [chunkActive, setChunkActive] = useState(false)
  const [chunks, setChunks] = useState<ChunkCoordinate[]>([])
  const [fillActive, setFillActive] = useState(false)
  const [fillLayer, setFillLayer] = useState(false)
  const [fill, setFill] = useState(() => fillBounds(computer))
  const [gap, setGap] = useState<ExplorationRegion | null>(null)
  const [selectionSource, setSelectionSource] = useState<'geometry' | 'fill'>('geometry')
  const [saved, setSaved] = useState<ExplorationRegion | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [gestureOpen, setGestureOpen] = useState(false)
  const [message, setMessage] = useState('')
  const active = draft.activeDraft
  const shape = active?.shapes.find(({ id }) => id === draft.editorSelection.shapeId)
  const box = shape?.geometry.kind === 'box' ? shape.geometry : undefined
  const selectedFace = draft.editorSelection.element?.kind === 'face'
    ? draft.editorSelection.element.index : undefined
  const editingLocked = busy || gestureOpen
  const canAddShape = !!active && active.shapes.length < MINE_LIMITS.cubes
  const query = new URLSearchParams({ world_id: String(scope.worldId), dimension: scope.dimension })
  const endpoint = `/exploration/${computer.id}`
  const path = `${endpoint}/region?${query}`
  const mounted = useRef(false)
  const created = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (!active && !created.current) {
      created.current = true
      draft.createDraft('Exploration region')
    }
    else if (draft.mode !== 'mining') draft.setMode('mining')
  }, [active, draft]) // Methods are context-fenced by the shared editor hook.
  useEffect(() => {
    const abort = new AbortController()
    void api<{ region: ExplorationRegion | null }>(path, 'GET', undefined, undefined, abort.signal)
      .then(({ region }) => { setSaved(region); setLoaded(true) })
      .catch((error) => { if (!abort.signal.aborted) setMessage(error.message) })
    return () => abort.abort()
  }, [path])
  useEffect(() => {
    if (editing) return
    setRequestedTool(null)
    setLoopCut(false)
    setChunkActive(false)
    setFillActive(false)
  }, [editing])

  const shapes = useMemo(() => (active?.shapes ?? []).map(({ id, geometry }) => ({
    id, draftId: active!.id, geometry, surface: explorationSurface(geometry)
  })), [active])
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
    setMessage('Chunks added. Scale tall chunks down to at most 65,536 cells before applying.')
  }
  const addCube = (): void => {
    if (!canAddShape || editingLocked) return
    draft.addBox(anchor.current?.() ?? computer)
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
    scopeKey: draft.reference?.scopeKey ?? path,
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
    onHideSelection: deleteShape,
    onAddMenu: addCube,
    onShapeMenu: (_point, picked) => draft.setEditorSelection({ shapeId: picked.id }),
    onHistory: changeHistory,
    brushActive: fillActive || busy,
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
  const region = usingFill ? gap : (draft.areaRuns ? { runs: draft.areaRuns } : null)
  const run = async (action: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(true); setMessage('')
    try { await action() }
    catch (error) {
      if (mounted.current) setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      if (mounted.current) setBusy(false)
    }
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
      const { region } = await api<{ region: ExplorationRegion }>(
        `${endpoint}/fill?${query}`, 'POST', bounds
      )
      if (!mounted.current) return
      setGap(region); setFillActive(false)
      setMessage('Enclosed unknown gap selected. Apply region to save it for this turtle.')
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
  const canLoopCut = !!shape && !busy && (!gestureOpen || loopCut) &&
    MINE_AXES.some((axis) => loopCutLimit(shape.geometry, axis) > 0)
  const canApply = loaded && !!region && !editingLocked && !chunkActive && chunks.length === 0 &&
    (usingFill || (!draft.areaError && !draft.hasOpenBoundaries))
  const editTools: ViewportEditControls = {
    mode: 'mining',
    elementMode,
    hasSelection: !!shape,
    onAddCube: canAddShape && !editingLocked ? addCube : undefined,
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
  return (
    <>
      <MiningViewport enabled={editing} selection={{ painted: [], keep: [] }} brush="paint"
        anchor={anchor} draft={viewport} overlayColor={PATHFINDING_COLOR} />
      {(chunkActive || chunks.length > 0) && (
        <MiningChunkSelection enabled={editing && chunkActive && !editingLocked} selected={chunks}
          onPaint={paintChunks} dimension={scope.dimension} color={PATHFINDING_COLOR} />
      )}
      {gap && <BlocksOverlay runs={gap.runs} color={PATHFINDING_COLOR} name="Unknown exploration gap preview" />}
      {!gap && saved && <BlocksOverlay runs={saved.runs} color={PATHFINDING_COLOR} name="Applied exploration region" />}
      <FillGapPicker enabled={editing && fillActive && !busy} onPick={(seed) => {
        setFill(fillBounds(seed))
        setGap(null)
        setMessage('Gap seed picked. Check the explicit bounds, then select enclosed gap.')
      }} />
      <Html fullscreen calculatePosition={(_object, _camera, size) => [size.width / 2, size.height / 2]}
        style={{ pointerEvents: 'none' }}>
        {toolbar.elements && createPortal(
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
            <div onClick={editing ? undefined : onActivate}>
              <MiningEditTools controls={editTools} label="Exploration edit tools">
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
              </MiningEditTools>
              <MiningChunkActions {...editTools} />
            </div>
            <div className="viewport-mining-tools" role="group" aria-label="Exploration actions">
              <button type="button" aria-label="Pause exploration" title="Pause exploration"
                disabled={!available || busy} onClick={() => void run(async () => {
                  await api(`/computers/${computer.id}/program?${query}`, 'POST', { program: 'explorer', action: 'pause' })
                  setMessage('Pause requested. Wait until the turtle is paused, then apply the region.')
                })}>
                <IconPlayerPause aria-hidden="true" />
              </button>
              <button type="button" aria-label="Apply region" title="Apply region"
                disabled={!canApply} onClick={() => void run(async () => {
                  const result = await api<{ region: ExplorationRegion }>(path, 'PUT', { region })
                  if (!mounted.current) return
                  setSaved(result.region)
                  setMessage('Region applied. Start/resume exploration when ready.')
                })}>
                <IconDeviceFloppy aria-hidden="true" />
              </button>
              <button type="button" aria-label="Start / resume" title="Start / resume exploration"
                disabled={!available || !loaded || !saved || editingLocked} onClick={() => void run(async () => {
                  await api(`/computers/${computer.id}/program?${query}`, 'POST', { program: 'explorer', action: 'start' })
                  setMessage('Bounded exploration start requested.')
                })}>
                <IconPlayerPlay aria-hidden="true" />
              </button>
              <button type="button" aria-label="Remove applied bounds" title="Remove applied bounds"
                disabled={!loaded || busy || !saved} onClick={() => void run(async () => {
                  await api(path, 'PUT', { region: null })
                  if (!mounted.current) return
                  setSaved(null)
                  setMessage('Region removed. Apply new bounds before starting.')
                })}>
                <IconBoxOff aria-hidden="true" />
              </button>
            </div>
          </>,
          toolbar.tools
        )}
        {panel && createPortal(
          <section className="exploration-region-panel" aria-label="Exploration region">
            <header><strong>Pathfinding · #{computer.id}</strong></header>
            <p>
              Only selected unknown cells are surveyed. Known-air travel to the region and home
              may go outside it. No digging or blind entry.
            </p>
            {shape && box && (
              <fieldset disabled={editingLocked}>
                <legend>Cube bounds (inclusive)</legend>
                {(['lower', 'upper'] as const).map((corner) => (
                  <PointFields
                    key={corner}
                    label={corner}
                    point={box[corner]}
                    onChange={(point) => {
                      draft.commitGeometry(shape.id, { ...box, [corner]: point })
                      selectCubeRegion()
                    }}
                  />
                ))}
              </fieldset>
            )}
            {!shape && <p>Add or select a cube in the viewport to edit its exact bounds.</p>}
            {usingFill && (
              <fieldset disabled={editingLocked}>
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
              </fieldset>
            )}
            <p role="status">{message || draft.error || draft.areaError}</p>
            {region && (
              <p>
                {miningRunVolume(region.runs).toLocaleString()} selected cells
                {gap ? ' · Fill preview' : ' · Cube preview'}
              </p>
            )}
            <p>
              {!loaded ? 'Loading applied region…' : saved
                ? `${miningRunVolume(saved.runs).toLocaleString()} cells applied to this turtle`
                : 'Apply a region before starting exploration from this tool.'}
            </p>
            <small>
              Apply requires paused exploration. Exact regions disable spherical Geo Scanner
              sweeps and require an updated controller. Up to 65,536 cells / 16,384 runs.
            </small>
          </section>,
          panel
        )}
      </Html>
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
