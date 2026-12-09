import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BlockData } from '../components/BlockData'
import {
  applyMineBrush,
  blockTypesError,
  canStepMiningHistory,
  createMineSelection,
  cubeBoundsError,
  cubePolicyError,
  emptyMiningDraftStore,
  emptyMineSelection,
  MINE_LIMITS,
  MINING_DRAFT_STORAGE_LIMIT,
  minePointKey,
  miningDraftStorageKey,
  newMineCuboid,
  restoreMiningDraftStore,
  stepMiningHistory,
  validBlockId,
  validMinePoint,
  withMiningDraftShapes
} from '../lib/mineSelection.ts'
import type {
  MineBrush,
  MineCuboid,
  MinePoint,
  MineSelection,
  MiningDraft,
  MiningDraftScope,
  MiningDraftStore,
  PaintedBlock
} from '../lib/mineSelection.ts'
import {
  MINING_GEOMETRY_LIMITS,
  miningOpenEdges,
  moveMiningShape,
  triangulateMiningFaces,
  validateMiningGeometry
} from '../lib/miningGeometry.ts'
import type {
  MiningElement,
  MiningGeometry,
  MiningGeometryResult,
  MiningRun,
  MiningShape
} from '../lib/miningGeometry.ts'

export type { MiningDraft, MiningDraftScope } from '../lib/mineSelection.ts'

interface MiningDraftState {
  selection: MineSelection
  editor?: { cube: MineCuboid; index: number | null }
  brush: MineBrush
  error: string
}

function useLegacyMiningDraft(): MiningDraftState & {
  setBrush: (brush: MineBrush) => void
  setSelection: (selection: MineSelection) => void
  openCube: (anchor: MinePoint) => void
  editCube: (index: number) => void
  changeCube: (cube: MineCuboid) => void
  closeEditor: () => void
  saveCube: () => void
  pick: (block: BlockData) => void
} {
  const [draft, setDraft] = useState<MiningDraftState>({
    selection: emptyMineSelection,
    brush: 'paint',
    error: ''
  })
  const setBrush = (brush: MineBrush): void => {
    setDraft((current) => ({ ...current, brush, error: '' }))
  }
  const setSelection = (selection: MineSelection): void => {
    setDraft((current) => ({ ...current, selection, error: '' }))
  }
  const openCube = (anchor: MinePoint): void => {
    setDraft((current) =>
      current.editor || current.selection.cuboids.length >= MINE_LIMITS.cubes
        ? current
        : { ...current, editor: { cube: newMineCuboid(anchor), index: null }, error: '' }
    )
  }
  const editCube = (index: number): void => {
    setDraft((current) => ({
      ...current,
      editor: { cube: current.selection.cuboids[index], index },
      error: ''
    }))
  }
  const changeCube = (cube: MineCuboid): void => {
    setDraft((current) =>
      current.editor ? { ...current, editor: { ...current.editor, cube } } : current
    )
  }
  const closeEditor = (): void => {
    setDraft((current) => ({
      ...current,
      editor: undefined,
      brush: current.brush === 'eyedropper' ? 'paint' : current.brush,
      error: ''
    }))
  }
  const saveCube = (): void => {
    setDraft((current) => {
      if (!current.editor) return current
      const { cube, index } = current.editor
      const error = cubeBoundsError(cube) || cubePolicyError(cube)
      if (error) return { ...current, error }
      const cuboids = [...current.selection.cuboids]
      if (index === null) cuboids.push(cube)
      else cuboids[index] = cube
      return {
        ...current,
        selection: { ...current.selection, cuboids },
        editor: undefined,
        brush: current.brush === 'eyedropper' ? 'paint' : current.brush,
        error: ''
      }
    })
  }
  const pick = useCallback((block: BlockData): void => {
    setDraft((current) => {
      if (current.brush !== 'eyedropper') {
        return { ...current, ...applyMineBrush(current.selection, current.brush, block) }
      }
      if (!current.editor || !validBlockId(block.name)) return current
      const types = new Set(current.editor.cube.block_types ?? [])
      types.add(block.name)
      return {
        ...current,
        editor: { ...current.editor, cube: { ...current.editor.cube, block_types: [...types] } },
        brush: 'paint',
        error: ''
      }
    })
  }, [])
  return {
    ...draft,
    setBrush,
    setSelection,
    openCube,
    editCube,
    changeCube,
    closeEditor,
    saveCube,
    pick
  }
}

export type MiningViewportMode = 'object' | 'mining'

export interface MiningEditorSelection {
  shapeId: string | null
  element?: MiningElement
}

export interface MiningGeometryPreview {
  /** Omit when the viewport owns the disposable preview data. */
  shapes?: MiningShape[]
  shapeId?: string | null
}

export interface MiningDraftReference {
  scopeKey: string
  draft: MiningDraft
  revision: object
}

export interface ScopedMiningDraft {
  mode: MiningViewportMode
  drafts: MiningDraft[]
  selectedId: string | null
  rememberedId: string | null
  activeDraft: MiningDraft | null
  /** Committed overlay geometry, including while a disposable candidate is open. */
  result: MiningGeometryResult | null
  reference: MiningDraftReference | null
  previewOpen: boolean
  preview: MiningGeometryPreview | null
  editorSelection: MiningEditorSelection
  canUndoGeometry: boolean
  canRedoGeometry: boolean
  showOpenBoundaries: boolean
  hasOpenBoundaries: boolean
  brush: MineBrush
  error: string
  storageError: string
  mineSelection: MineSelection | null
  mineError: string
  areaRuns: MiningRun[] | null
  areaError: string
  isCurrent: (expected: MiningDraftReference) => boolean
  setMode: (mode: MiningViewportMode) => void
  createDraft: (proposedName?: string, listed?: boolean) => void
  selectDraft: (
    id: string | null,
    selection?: MiningEditorSelection,
    mode?: MiningViewportMode
  ) => void
  renameDraft: (id: string, name: string) => void
  assignDraft: (id: string, computerId?: number) => void
  deleteDrafts: (ids: readonly string[]) => void
  retireDraft: (expected: MiningDraftReference) => void
  retireDrafts: (expected: readonly MiningDraft[]) => void
  setEditorSelection: (selection: MiningEditorSelection) => void
  stageGeometry: (shapes?: MiningShape[], shapeId?: string | null) => void
  cancelPreview: () => void
  commitPreview: () => void
  replaceShapes: (shapes: MiningShape[], shapeId?: string, initialShapes?: MiningShape[]) => void
  addShapes: (shapes: MiningShape[]) => void
  commitGeometry: (shapeId: string, geometry: MiningGeometry) => void
  duplicateShape: (shapeId: string) => void
  addBox: (anchor: MinePoint) => void
  deleteShape: (shapeId: string) => void
  undoGeometry: () => void
  redoGeometry: () => void
  setBlockTypes: (shapeId: string, types: string[] | null) => void
  setIncludeUnmapped: (include_unmapped: boolean) => void
  setPainted: (painted: PaintedBlock[], expected?: MiningDraftReference) => void
  setBrush: (brush: MineBrush) => void
  pick: (block: BlockData) => void
}

interface ScopedDraftState {
  scopeKey: string | null
  context: object
  enabled: boolean
  store: MiningDraftStore
  dirty: boolean
  mode: MiningViewportMode
  selectedId: string | null
  editorContext: object
  revision: object
  editorSelection: MiningEditorSelection
  preview: MiningGeometryPreview | null
  showOpenBoundaries: boolean
  cachedResult?: { draft: MiningDraft; result: MiningGeometryResult }
  brush: MineBrush
  error: string
  storageError: string
}

function restoreScope(scopeKey: string | null, enabled: boolean): ScopedDraftState {
  let store = emptyMiningDraftStore()
  let storageError = ''
  if (scopeKey) {
    try {
      store = restoreMiningDraftStore(globalThis.localStorage.getItem(scopeKey))
    } catch {
      storageError = 'Browser storage is unavailable for mining drafts.'
    }
  }
  return {
    scopeKey,
    context: {},
    enabled,
    store,
    dirty: false,
    mode: 'object',
    selectedId: store.rememberedId,
    editorContext: {},
    revision: {},
    editorSelection: { shapeId: null },
    preview: null,
    showOpenBoundaries: false,
    brush: 'paint',
    error: '',
    storageError
  }
}

function resetEditor(
  state: ScopedDraftState,
  mode: MiningViewportMode,
  selectedId: string | null
): ScopedDraftState {
  const shapes =
    mode === 'mining' ? state.store.drafts.find(({ id }) => id === selectedId)?.shapes : undefined
  return {
    ...state,
    mode,
    selectedId,
    editorContext: {},
    revision: {},
    editorSelection: { shapeId: shapes?.length === 1 ? shapes[0].id : null },
    preview: null,
    showOpenBoundaries: false,
    cachedResult: undefined,
    brush: 'paint',
    error: ''
  }
}

function remember(state: ScopedDraftState, id: string | null): ScopedDraftState {
  if (state.store.rememberedId === id) return state
  return { ...state, store: { ...state.store, rememberedId: id }, dirty: true }
}

function activeDraftOf(state: ScopedDraftState): MiningDraft | null {
  return state.enabled && state.scopeKey
    ? (state.store.drafts.find(({ id }) => id === state.selectedId) ?? null)
    : null
}

function replaceDraft(state: ScopedDraftState, draft: MiningDraft): ScopedDraftState {
  if (state.store.drafts.find(({ id }) => id === draft.id) === draft) return state
  const edited = draft.listed || draft.edited ? draft : { ...draft, edited: true }
  return {
    ...state,
    store: {
      ...state.store,
      drafts: state.store.drafts.map((old) => (old.id === draft.id ? edited : old))
    },
    dirty: true,
    error: ''
  }
}

function deleteDraftEntries(state: ScopedDraftState, ids: readonly string[]): ScopedDraftState {
  const removed = new Set(ids)
  const drafts = state.store.drafts.filter((draft) => !removed.has(draft.id))
  if (drafts.length === state.store.drafts.length) return state
  const { rememberedId } = state.store
  const remembered = rememberedId && !removed.has(rememberedId) ? rememberedId : null
  const next = {
    ...state,
    store: { ...state.store, drafts, rememberedId: remembered },
    dirty: true
  }
  if (state.selectedId === null || !removed.has(state.selectedId)) return next
  return resetEditor(next, state.mode, null)
}

function matchesReference(state: ScopedDraftState, reference: MiningDraftReference): boolean {
  return (
    !state.preview &&
    state.scopeKey === reference.scopeKey &&
    state.revision === reference.revision &&
    activeDraftOf(state) === reference.draft
  )
}

function closePreview(state: ScopedDraftState): ScopedDraftState {
  return state.preview ? { ...state, preview: null, revision: {}, error: '' } : state
}

function prepareShapes(
  draft: MiningDraft,
  shapes: MiningShape[]
): { error: string } | { result: MiningGeometryResult } {
  for (const shape of shapes) {
    const error = blockTypesError(shape.block_types)
    if (error) return { error }
  }
  const result = validateMiningGeometry(shapes, draft.keep)
  return result.status === 'invalid' ? { error: result.error } : { result }
}

function hasOpenBoundaries(shapes: MiningShape[]): boolean {
  return shapes.some(
    ({ geometry }) =>
      geometry.kind === 'mesh' && (!geometry.faces.length || miningOpenEdges(geometry).length > 0)
  )
}

function commitStateShapes(
  state: ScopedDraftState,
  draft: MiningDraft,
  shapes: MiningShape[],
  shapeId = state.editorSelection.shapeId
): ScopedDraftState {
  if (shapes === draft.shapes) return closePreview(state)
  if (shapes.length > MINING_GEOMETRY_LIMITS.shapes)
    return { ...state, error: 'Use at most 32 mining shapes.' }
  const stableShapes = shapes.map((shape) => {
    const geometry = shape.geometry
    if (geometry.kind !== 'mesh' || geometry.faces.every((face) => face.triangles)) return shape
    const faces = triangulateMiningFaces(geometry)
    if (faces.length !== geometry.faces.length || faces.some((triangles) => !triangles.length))
      return shape
    return {
      ...shape,
      geometry: {
        ...geometry,
        faces: geometry.faces.map((face, index) => ({ ...face, triangles: faces[index] }))
      }
    }
  })
  const prepared = prepareShapes(draft, stableShapes)
  if ('error' in prepared) return { ...state, error: prepared.error }
  const geometryChanged =
    stableShapes.length !== draft.shapes.length ||
    stableShapes.some(({ id, geometry }, index) => {
      const previous = draft.shapes[index]
      if (id !== previous.id) return true
      if (geometry === previous.geometry) return false
      return (
        geometry.kind !== 'box' ||
        previous.geometry.kind !== 'box' ||
        minePointKey(geometry.lower) !== minePointKey(previous.geometry.lower) ||
        minePointKey(geometry.upper) !== minePointKey(previous.geometry.upper)
      )
    })
  const changed = geometryChanged
    ? withMiningDraftShapes(draft, stableShapes)
    : { ...draft, shapes: stableShapes }
  return {
    ...closePreview(replaceDraft(state, changed)),
    cachedResult: { draft: changed, result: prepared.result },
    showOpenBoundaries: state.showOpenBoundaries && prepared.result.status === 'incomplete',
    editorSelection: { shapeId: shapes.some(({ id }) => id === shapeId) ? shapeId : null }
  }
}

export function newMiningId(): string {
  // getRandomValues is also available when Web Crypto's randomUUID is not
  // exposed (for example on a controller served from a LAN HTTP origin).
  return Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)), (value) =>
    value.toString(16).padStart(8, '0')
  ).join('')
}

function newDraftBox(anchor: MinePoint): MiningShape {
  const { lower, upper, block_types } = newMineCuboid(anchor)
  return { id: newMiningId(), geometry: { kind: 'box', lower, upper }, block_types }
}

type StateUpdate = (state: ScopedDraftState) => ScopedDraftState
type DraftUpdate = (state: ScopedDraftState, draft: MiningDraft) => ScopedDraftState

export function useScopedMiningDraft(
  scope: MiningDraftScope | null,
  enabled = true,
  namespace = 'mining'
): ScopedMiningDraft {
  const scopeKey =
    scope &&
    (namespace === 'mining'
      ? miningDraftStorageKey(scope)
      : `${miningDraftStorageKey(scope)}:${namespace}`)
  const [rendered, setState] = useState(() => restoreScope(scopeKey, enabled))
  let state = rendered
  // React retries this render before committing. Neither storage writes nor
  // children can see the previous scope under the new account/world key.
  if (rendered.scopeKey !== scopeKey) {
    state = restoreScope(scopeKey, enabled)
    setState(state)
  } else if (rendered.enabled !== enabled) {
    state = resetEditor(
      { ...rendered, enabled, context: {} },
      'object',
      rendered.store.rememberedId
    )
    setState(state)
  }
  const { context, editorContext, store, dirty } = state
  useEffect(() => {
    if (!scopeKey || !dirty) return
    let storageError = ''
    try {
      const payload = JSON.stringify(store)
      if (payload.length > MINING_DRAFT_STORAGE_LIMIT) throw new Error('Mining draft storage limit')
      globalThis.localStorage.setItem(scopeKey, payload)
    } catch {
      storageError = 'Mining drafts could not be saved to browser storage.'
    }
    setState((current) =>
      current.scopeKey === scopeKey && current.store === store
        ? { ...current, dirty: false, storageError }
        : current
    )
  }, [scopeKey, store, dirty])

  const activeDraft = activeDraftOf(state)
  const shapes = activeDraft?.shapes
  const keep = activeDraft?.keep
  const cached =
    state.cachedResult?.draft.shapes === shapes && state.cachedResult?.draft.keep === keep
      ? state.cachedResult?.result
      : undefined
  const result = useMemo(
    () => (shapes ? (cached ?? validateMiningGeometry(shapes, keep)) : null),
    [shapes, keep, cached]
  )
  const hasOpen = useMemo(() => !!shapes && hasOpenBoundaries(shapes), [shapes])
  const revision = state.revision
  const reference = useMemo(
    () => (scopeKey && activeDraft ? { scopeKey, draft: activeDraft, revision } : null),
    [scopeKey, activeDraft, revision]
  )
  const previewOpen = state.preview !== null
  const latestReview = useRef<MiningDraftReference | null>(null)
  useLayoutEffect(() => {
    latestReview.current = previewOpen ? null : reference
    return () => {
      latestReview.current = null
    }
  }, [previewOpen, reference])
  const isCurrent = useCallback(
    (expected: MiningDraftReference): boolean => latestReview.current === expected,
    []
  )

  const update = (fn: StateUpdate): void =>
    setState((current) =>
      current.context === context && current.scopeKey && current.enabled ? fn(current) : current
    )
  const updateActive = (
    fn: DraftUpdate,
    { editing = false, expected }: { editing?: boolean; expected?: MiningDraftReference } = {}
  ): void =>
    update((current) => {
      const draft = activeDraftOf(current)
      if (
        !draft ||
        current.editorContext !== editorContext ||
        (editing && current.mode !== 'mining') ||
        (expected && !matchesReference(current, expected))
      )
        return current
      return fn(current, draft)
    })

  const setMode = (mode: MiningViewportMode): void =>
    update((current) => {
      if (current.mode === mode) return current
      const draft = activeDraftOf(current)
      if (mode === 'object' && draft) {
        if (current.preview)
          return {
            ...current,
            error: 'Commit or cancel the geometry preview before leaving Mining Mode.'
          }
        if (hasOpenBoundaries(draft.shapes))
          return {
            ...current,
            error: 'Close the mesh and remove all loose wires before leaving Mining Mode.',
            showOpenBoundaries: true
          }
      }
      const reset = resetEditor(current, mode, current.selectedId)
      return current.editorSelection.shapeId
        ? { ...reset, editorSelection: { shapeId: current.editorSelection.shapeId } }
        : reset
    })
  const createDraft = (proposedName?: string, listed = false): void => {
    const id = newMiningId()
    update((current) => {
      const drafts = current.store.drafts
      const untouched = (draft: MiningDraft): boolean =>
        !draft.edited &&
        !draft.listed &&
        !draft.shapes.length &&
        !draft.painted.length &&
        !draft.keep.length &&
        draft.include_unmapped &&
        !draft.history &&
        !draft.previousShapes &&
        /^Mining job \d+$/.test(draft.name)
      const active = activeDraftOf(current)
      const reusable = proposedName || listed
        ? undefined
        : active && untouched(active)
          ? active
          : drafts.findLast(untouched)
      if (reusable) {
        return current.mode === 'mining' && current.selectedId === reusable.id
          ? current
          : remember(resetEditor(current, 'mining', reusable.id), reusable.id)
      }
      const used = new Set(drafts.map(({ name }) => name))
      let suffix = 1
      while (used.has(`Mining job ${suffix}`)) suffix++
      const draft: MiningDraft = {
        id,
        name: proposedName?.trim().slice(0, 120) || `Mining job ${suffix}`,
        shapes: [],
        painted: [],
        keep: [],
        include_unmapped: true,
        ...(listed && { listed })
      }
      return resetEditor(
        {
          ...current,
          store: { ...current.store, drafts: [...drafts, draft], rememberedId: id },
          dirty: true
        },
        'mining',
        id
      )
    })
  }
  const selectDraft = (
    id: string | null,
    selection?: MiningEditorSelection,
    selectionMode?: MiningViewportMode
  ): void =>
    update((current) => {
      const draft = current.store.drafts.find((draft) => draft.id === id)
      if (id !== null && !draft) return current
      if (selection && !draft?.shapes.some(({ id }) => id === selection.shapeId)) return current
      const mode = selectionMode ?? current.mode
      const selected =
        current.selectedId === id && current.mode === mode
          ? current
          : resetEditor(current, mode, id)
      if (selection) return remember({ ...selected, editorSelection: selection }, id)
      return remember(selected, id)
    })
  const renameDraft = (id: string, input: string): void =>
    update((current) => {
      const draft = current.store.drafts.find((draft) => draft.id === id)
      const name = input.trim()
      if (!draft || draft.name === name) return current
      return name && name.length <= 120
        ? replaceDraft(current, { ...draft, name })
        : { ...current, error: 'Use a draft name between 1 and 120 characters.' }
    })
  const assignDraft = (id: string, computerId?: number): void =>
    update((current) => {
      const draft = current.store.drafts.find((draft) => draft.id === id)
      return draft && draft.computerId !== computerId
        ? replaceDraft(current, { ...draft, computerId })
        : current
    })
  const deleteDrafts = (ids: readonly string[]): void =>
    update((current) => deleteDraftEntries(current, ids))
  const retireDraft = (expected: MiningDraftReference): void =>
    updateActive((current, draft) => deleteDraftEntries(current, [draft.id]), { expected })
  const retireDrafts = (expected: readonly MiningDraft[]): void =>
    update((current) =>
      deleteDraftEntries(
        current,
        expected.filter((draft) => current.store.drafts.includes(draft)).map(({ id }) => id)
      )
    )
  const setEditorSelection = (selection: MiningEditorSelection): void =>
    updateActive(
      (current, draft) =>
        selection.shapeId && !draft.shapes.some(({ id }) => id === selection.shapeId)
          ? current
          : { ...current, editorSelection: selection },
      { editing: true }
    )

  const stageGeometry = (shapes?: MiningShape[], shapeId?: string | null): void =>
    updateActive(
      (current) => ({
        ...current,
        preview: { shapes, shapeId },
        revision: current.preview ? current.revision : {},
        error: ''
      }),
      { editing: shapes !== undefined }
    )
  const cancelPreview = (): void => updateActive(closePreview)
  const commitPreview = (): void =>
    updateActive(
      (current, draft) => {
        const candidate = current.preview
        return candidate?.shapes
          ? commitStateShapes(current, draft, candidate.shapes, candidate.shapeId)
          : current
      },
      { editing: true }
    )
  const replaceShapes = (shapes: MiningShape[], shapeId?: string, initialShapes?: MiningShape[]): void =>
    updateActive((current, draft) => {
      if (current.preview) return current
      // Imported server bounds are the starting point for Undo.
      const baseline = initialShapes
        ? { ...draft, shapes: initialShapes, history: undefined, previousShapes: undefined }
        : draft
      return commitStateShapes(current, baseline, shapes, shapeId)
    }, { editing: true })
  const addShapes = (shapes: MiningShape[]): void => {
    if (!shapes.length) return
    updateActive(
      (current, draft) =>
        current.preview
          ? current
          : commitStateShapes(current, draft, [...draft.shapes, ...shapes], shapes[0].id),
      { editing: true }
    )
  }
  const commitGeometry = (shapeId: string, geometry: MiningGeometry): void =>
    updateActive((current, draft) =>
      draft.shapes.some(({ id }) => id === shapeId)
        ? commitStateShapes(
            current,
            draft,
            draft.shapes.map((shape) => (shape.id === shapeId ? { ...shape, geometry } : shape)),
            shapeId
          )
        : current
    )
  const duplicateShape = (shapeId: string): void => {
    const id = newMiningId()
    updateActive((current, draft) => {
      const source = draft.shapes.find(({ id }) => id === shapeId)
      if (!source || current.preview || draft.shapes.length >= MINE_LIMITS.cubes) return current
      const geometry =
        moveMiningShape(source.geometry, { x: 1, y: 0, z: 0 }) ??
        moveMiningShape(source.geometry, { x: -1, y: 0, z: 0 }) ??
        source.geometry
      return commitStateShapes(current, draft, [...draft.shapes, { ...source, id, geometry }], id)
    })
  }
  const addBox = (anchor: MinePoint): void => addShapes([newDraftBox(anchor)])
  const deleteShape = (shapeId: string): void =>
    updateActive(
      (current, draft) => {
        const shapes = draft.shapes.filter(({ id }) => id !== shapeId)
        return shapes.length === draft.shapes.length
          ? current
          : commitStateShapes(current, draft, shapes)
      },
      { editing: true }
    )
  const stepGeometry = (direction: 'undo' | 'redo'): void =>
    updateActive((current, draft) => {
      if (current.preview) return current
      const restored = stepMiningHistory(draft, direction)
      if (restored === draft) return current
      const prepared = prepareShapes(restored, restored.shapes)
      if ('error' in prepared) return { ...current, error: prepared.error }
      return {
        ...closePreview(replaceDraft(current, restored)),
        cachedResult: { draft: restored, result: prepared.result },
        showOpenBoundaries: current.showOpenBoundaries && prepared.result.status === 'incomplete',
        editorSelection: {
          shapeId: restored.shapes.some(({ id }) => id === current.editorSelection.shapeId)
            ? current.editorSelection.shapeId
            : restored.shapes.length === 1
              ? restored.shapes[0].id
              : null
        }
      }
    })

  function setTypes(
    current: ScopedDraftState,
    draft: MiningDraft,
    shapeId: string,
    types: string[] | null
  ): ScopedDraftState {
    const error = blockTypesError(types)
    if (error) return { ...current, error }
    if (!draft.shapes.some(({ id }) => id === shapeId)) return current
    return replaceDraft(current, {
      ...draft,
      shapes: draft.shapes.map((shape) =>
        shape.id === shapeId ? { ...shape, block_types: types && [...types] } : shape
      )
    })
  }
  const setBlockTypes = (shapeId: string, types: string[] | null): void =>
    updateActive((current, draft) =>
      current.preview ? current : setTypes(current, draft, shapeId, types)
    )
  const setIncludeUnmapped = (include_unmapped: boolean): void =>
    updateActive((current, draft) =>
      draft.include_unmapped === include_unmapped
        ? current
        : replaceDraft(current, { ...draft, include_unmapped })
    )
  const setPainted = (painted: PaintedBlock[], expected?: MiningDraftReference): void =>
    updateActive(
      (current, draft) =>
        painted.length > MINE_LIMITS.points ||
        new Set(painted.map(minePointKey)).size !== painted.length ||
        painted.some((point) => !validMinePoint(point) || !validBlockId(point.block_type))
          ? {
              ...current,
              error: 'Use at most 256 distinct Paint cells with valid observed block IDs.'
            }
          : replaceDraft(current, { ...draft, painted: [...painted] }),
      { expected }
    )
  const setBrush = (brush: MineBrush): void =>
    updateActive((current) => ({ ...current, brush, error: '' }), { editing: true })
  const pick = (block: BlockData): void =>
    updateActive(
      (current, draft) => {
        if (current.preview) return current
        if (current.brush !== 'eyedropper') {
          const { selection, error } = applyMineBrush(draft, current.brush, block)
          return error ? { ...current, error } : replaceDraft(current, selection)
        }
        const shape = draft.shapes.find(({ id }) => id === current.editorSelection.shapeId)
        if (!shape || !validBlockId(block.name)) return current
        const types = [...new Set([...(shape.block_types ?? []), block.name])]
        return setTypes({ ...current, brush: 'paint' }, draft, shape.id, types)
      },
      { editing: true }
    )

  const pendingError = previewOpen ? 'Commit or cancel the geometry preview before review.' : ''
  const mine =
    activeDraft && result && !previewOpen
      ? createMineSelection(activeDraft, result)
      : { selection: null, error: pendingError }
  const areaError =
    pendingError || (result ? (result.status === 'valid' ? result.areaError : result.error) : '')

  return {
    mode: state.mode,
    drafts: store.drafts,
    selectedId: activeDraft?.id ?? null,
    rememberedId: store.rememberedId,
    activeDraft,
    result,
    reference,
    previewOpen,
    preview: state.preview,
    editorSelection: state.editorSelection,
    canUndoGeometry: !!activeDraft && canStepMiningHistory(activeDraft, 'undo'),
    canRedoGeometry: !!activeDraft && canStepMiningHistory(activeDraft, 'redo'),
    showOpenBoundaries: state.showOpenBoundaries,
    hasOpenBoundaries: hasOpen,
    brush: state.brush,
    error: state.error,
    storageError: state.storageError,
    mineSelection: mine.selection,
    mineError: mine.error,
    areaRuns: result?.status === 'valid' && !areaError ? result.areaRuns : null,
    areaError,
    isCurrent,
    setMode,
    createDraft,
    selectDraft,
    renameDraft,
    assignDraft,
    deleteDrafts,
    retireDraft,
    retireDrafts,
    setEditorSelection,
    stageGeometry,
    cancelPreview,
    commitPreview,
    replaceShapes,
    addShapes,
    commitGeometry,
    duplicateShape,
    addBox,
    deleteShape,
    undoGeometry: () => stepGeometry('undo'),
    redoGeometry: () => stepGeometry('redo'),
    setBlockTypes,
    setIncludeUnmapped,
    setPainted,
    setBrush,
    pick
  }
}

export function useMiningDraft(scope: MiningDraftScope | null, enabled?: boolean): ScopedMiningDraft
export function useMiningDraft(): ReturnType<typeof useLegacyMiningDraft>
export function useMiningDraft(
  scope?: MiningDraftScope | null,
  enabled = true
): ScopedMiningDraft | ReturnType<typeof useLegacyMiningDraft> {
  const legacy = useLegacyMiningDraft()
  const scoped = useScopedMiningDraft(scope ?? null, scope !== undefined && enabled)
  return scope === undefined ? legacy : scoped
}
