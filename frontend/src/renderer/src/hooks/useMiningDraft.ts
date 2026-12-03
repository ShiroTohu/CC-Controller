import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BlockData } from '../components/BlockData'
import {
  applyMineBrush,
  blockTypesError,
  createMineSelection,
  cubeBoundsError,
  cubePolicyError,
  emptyMiningDraftStore,
  emptyMineSelection,
  MINE_LIMITS,
  MINING_DRAFT_STORAGE_LIMIT,
  minePointKey,
  miningDraftStorageKey,
  miningDraftUndoConflict,
  miningEditDraftId,
  newMineCuboid,
  restoreMiningDraftStore,
  undoMiningDraftGeometry,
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
  loopCutBoxes,
  MINING_GEOMETRY_LIMITS,
  triangulateMiningFaces,
  validateMiningGeometry
} from '../lib/miningGeometry.ts'
import type {
  MiningAxis,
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

export type MiningDraftMode = 'object' | 'edit'

export interface MiningEditorSelection {
  shapeId: string | null
  element?: MiningElement
  /** Ordered Shift+click selection for F. */
  vertices?: readonly number[]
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
  mode: MiningDraftMode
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
  brush: MineBrush
  error: string
  storageError: string
  mineSelection: MineSelection | null
  mineError: string
  areaRuns: MiningRun[] | null
  areaError: string
  isCurrent: (expected: MiningDraftReference) => boolean
  setMode: (mode: MiningDraftMode, visibleIds?: readonly string[]) => void
  createDraft: (proposedName?: string) => string
  selectDraft: (id: string | null) => void
  renameDraft: (id: string, name: string) => void
  deleteDraft: (id: string) => void
  retireDraft: (expected: MiningDraftReference) => void
  setEditorSelection: (selection: MiningEditorSelection) => void
  stageGeometry: (shapes?: MiningShape[], shapeId?: string | null) => void
  cancelPreview: () => void
  commitPreview: () => void
  commitShapes: (shapes: MiningShape[], shapeId?: string | null) => void
  commitGeometry: (shapeId: string, geometry: MiningGeometry) => void
  addBox: (anchor: MinePoint) => void
  deleteShape: (shapeId: string) => void
  loopCut: (shapeId: string, axis: MiningAxis, count: number) => void
  undoGeometry: () => void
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
  mode: MiningDraftMode
  selectedId: string | null
  editorContext: object
  revision: object
  editorSelection: MiningEditorSelection
  preview: MiningGeometryPreview | null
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
    brush: 'paint',
    error: '',
    storageError
  }
}

function resetEditor(
  state: ScopedDraftState,
  mode: MiningDraftMode,
  selectedId: string | null
): ScopedDraftState {
  return {
    ...state,
    mode,
    selectedId,
    editorContext: {},
    revision: {},
    editorSelection: { shapeId: null },
    preview: null,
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
  return {
    ...state,
    store: {
      ...state.store,
      drafts: state.store.drafts.map((old) => (old.id === draft.id ? draft : old))
    },
    dirty: true,
    error: ''
  }
}

function deleteDraftEntry(state: ScopedDraftState, id: string): ScopedDraftState {
  const drafts = state.store.drafts.filter((draft) => draft.id !== id)
  if (drafts.length === state.store.drafts.length) return state
  const rememberedId = state.store.rememberedId === id ? null : state.store.rememberedId
  const next = { ...state, store: { ...state.store, drafts, rememberedId }, dirty: true }
  if (state.selectedId !== id) return next
  const selected = state.mode === 'edit' ? miningEditDraftId(drafts, rememberedId) : null
  return remember(resetEditor(next, state.mode, selected), selected ?? rememberedId)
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
  const changed = withMiningDraftShapes(draft, stableShapes)
  return {
    ...closePreview(replaceDraft(state, changed)),
    cachedResult: { draft: changed, result: prepared.result },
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

type StateUpdate = (state: ScopedDraftState) => ScopedDraftState
type DraftUpdate = (state: ScopedDraftState, draft: MiningDraft) => ScopedDraftState

export function useScopedMiningDraft(
  scope: MiningDraftScope | null,
  enabled = true
): ScopedMiningDraft {
  const scopeKey = scope && miningDraftStorageKey(scope)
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
        (editing && current.mode !== 'edit') ||
        (expected && !matchesReference(current, expected))
      )
        return current
      return fn(current, draft)
    })

  const setMode = (mode: MiningDraftMode, visibleIds?: readonly string[]): void =>
    update((current) => {
      if (current.mode === mode) return current
      if (mode === 'object') return resetEditor(current, mode, current.selectedId)
      const visible = visibleIds
        ? current.store.drafts.filter(({ id }) => visibleIds.includes(id))
        : current.store.drafts
      const selected = miningEditDraftId(visible, current.store.rememberedId)
      const switched = resetEditor(current, mode, selected)
      return selected ? remember(switched, selected) : switched
    })
  const createDraft = (proposedName?: string): string => {
    const id = newMiningId()
    update((current) => {
      const drafts = current.store.drafts
      const used = new Set(drafts.map(({ name }) => name))
      let suffix = 1
      while (used.has(`Mining job ${suffix}`)) suffix++
      const draft: MiningDraft = {
        id,
        name: proposedName?.trim().slice(0, 120) || `Mining job ${suffix}`,
        shapes: [],
        painted: [],
        keep: [],
        include_unmapped: true
      }
      return resetEditor(
        {
          ...current,
          store: { ...current.store, drafts: [...drafts, draft], rememberedId: id },
          dirty: true
        },
        'edit',
        id
      )
    })
    return id
  }
  const selectDraft = (id: string | null): void =>
    update((current) => {
      if (
        current.selectedId === id ||
        (id !== null && !current.store.drafts.some((draft) => draft.id === id))
      )
        return current
      const selected = resetEditor(current, current.mode, id)
      return id ? remember(selected, id) : selected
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
  const deleteDraft = (id: string): void => update((current) => deleteDraftEntry(current, id))
  const retireDraft = (expected: MiningDraftReference): void =>
    updateActive((current, draft) => deleteDraftEntry(current, draft.id), { expected })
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
      { editing: true }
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
  const commitShapes = (shapes: MiningShape[], shapeId?: string | null): void =>
    updateActive((current, draft) => commitStateShapes(current, draft, shapes, shapeId), {
      editing: true
    })
  const commitGeometry = (shapeId: string, geometry: MiningGeometry): void =>
    updateActive(
      (current, draft) =>
        draft.shapes.some(({ id }) => id === shapeId)
          ? commitStateShapes(
              current,
              draft,
              draft.shapes.map((shape) => (shape.id === shapeId ? { ...shape, geometry } : shape)),
              shapeId
            )
          : current,
      { editing: true }
    )
  const addBox = (anchor: MinePoint): void => {
    const id = newMiningId()
    const { lower, upper, block_types } = newMineCuboid(anchor)
    updateActive(
      (current, draft) =>
        commitStateShapes(
          current,
          draft,
          [...draft.shapes, { id, geometry: { kind: 'box', lower, upper }, block_types }],
          id
        ),
      { editing: true }
    )
  }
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
  const loopCut = (shapeId: string, axis: MiningAxis, count: number): void => {
    if (!Number.isInteger(count) || count < 1 || count >= MINING_GEOMETRY_LIMITS.shapes) return
    const ids = Array.from({ length: count }, newMiningId)
    updateActive(
      (current, draft) => {
        const source = draft.shapes.find(({ id }) => id === shapeId)
        if (!source) return current
        const boxes = loopCutBoxes(source.geometry, axis, count, draft.shapes.length)
        if (!boxes.length)
          return { ...current, error: 'This shape has no valid cut at that count.' }
        const replacements = boxes.map((geometry, index) => ({
          ...source,
          id: index ? ids[index - 1] : source.id,
          geometry
        }))
        return commitStateShapes(
          current,
          draft,
          draft.shapes.flatMap((shape) => (shape.id === shapeId ? replacements : [shape])),
          shapeId
        )
      },
      { editing: true }
    )
  }
  const undoGeometry = (): void =>
    updateActive(
      (current, draft) => {
        const restored = undoMiningDraftGeometry(draft)
        if (restored === draft) return current
        const prepared = prepareShapes(restored, restored.shapes)
        if ('error' in prepared) return { ...current, error: prepared.error }
        return {
          ...closePreview(replaceDraft(current, restored)),
          cachedResult: { draft: restored, result: prepared.result },
          editorSelection: { shapeId: null }
        }
      },
      { editing: true }
    )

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
    canUndoGeometry: !!activeDraft?.previousShapes && !miningDraftUndoConflict(activeDraft),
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
    deleteDraft,
    retireDraft,
    setEditorSelection,
    stageGeometry,
    cancelPreview,
    commitPreview,
    commitShapes,
    commitGeometry,
    addBox,
    deleteShape,
    loopCut,
    undoGeometry,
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
