import { blockIndex, indexedBlock } from './blockStore.ts'
import type { BlockSource } from './blockStore.ts'
import type { BlockData } from '../components/BlockData'
import type {
  MiningBox,
  MiningEdge,
  MiningFace,
  MiningGeometry,
  MiningGeometryResult,
  MiningRun,
  MiningShape,
  MiningTriangle
} from './miningGeometry.ts'

export const MINE_AXES = ['x', 'y', 'z'] as const
export const MINE_LIMITS = { cubes: 32, volume: 16_384, points: 256 }
export const MINE_BOUNDS = {
  x: { min: -30_000_000, max: 30_000_000 },
  y: { min: -64, max: 319 },
  z: { min: -30_000_000, max: 30_000_000 }
}

export interface MinePoint {
  x: number
  y: number
  z: number
}

export interface MineCuboid {
  lower: MinePoint
  upper: MinePoint
  block_types: string[] | null
}

export interface PaintedBlock extends MinePoint {
  block_type: string
}

export interface MineTargets {
  painted: PaintedBlock[]
  keep: MinePoint[]
  include_unmapped: boolean
}

export interface MineRunShape {
  runs: readonly MiningRun[]
  block_types: string[] | null
}

export interface MineSelection extends MineTargets {
  cuboids: MineCuboid[]
  run_shapes?: MineRunShape[]
}

export interface MiningDraft extends MineTargets {
  id: string
  name: string
  shapes: MiningShape[]
  computerId?: number
  previousShapes?: MiningShape[]
  listed?: boolean
  edited?: boolean
  history?: { undo: MiningShape[][]; redo: MiningShape[][] }
}

const historyLimit = 12

export interface MiningDraftScope {
  controller: string
  accountId: string | number
  worldId: string | number
  dimension: string
}

export interface MiningDraftStore {
  version: 1
  drafts: MiningDraft[]
  rememberedId: string | null
}

export type MineBrush = 'paint' | 'keep' | 'eyedropper'

export const emptyMineSelection: MineSelection = {
  cuboids: [],
  painted: [],
  keep: [],
  include_unmapped: true
}

export const minePointKey = ({ x, y, z }: MinePoint): string => `${x},${y},${z}`
export const formatMinePoint = ({ x, y, z }: MinePoint): string => `(${x}, ${y}, ${z})`

export function validMinePoint(point: MinePoint): boolean {
  return MINE_AXES.every(
    (axis) =>
      Number.isInteger(point[axis]) &&
      point[axis] >= MINE_BOUNDS[axis].min &&
      point[axis] <= MINE_BOUNDS[axis].max
  )
}

export function validBlockId(name: string): boolean {
  return name.length <= 100 && /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(name)
}

export function newMineCuboid(anchor: MinePoint): MineCuboid {
  const lower = { x: 0, y: 0, z: 0 }
  const upper = { x: 0, y: 0, z: 0 }
  for (const axis of MINE_AXES) {
    const { min, max } = MINE_BOUNDS[axis]
    lower[axis] = Math.min(max - 2, Math.max(min, Math.round(anchor[axis]) - 1))
    upper[axis] = lower[axis] + 2
  }
  return { lower, upper, block_types: null }
}

export function cubeSize(
  cube: Pick<MineCuboid, 'lower' | 'upper'>,
  axis: (typeof MINE_AXES)[number]
): number {
  return cube.upper[axis] - cube.lower[axis] + 1
}

export function draftCubeBoundsError(cube: Pick<MineCuboid, 'lower' | 'upper'>): string {
  if (
    !validMinePoint(cube.lower) ||
    !validMinePoint(cube.upper) ||
    MINE_AXES.some((axis) => cubeSize(cube, axis) < 1)
  )
    return 'Enter whole block coordinates and a positive size inside the world limits.'
  return ''
}

export function cubeBoundsError(cube: MineCuboid): string {
  const error = draftCubeBoundsError(cube)
  if (error) return error
  if (MINE_AXES.reduce((size, axis) => size * cubeSize(cube, axis), 1) > MINE_LIMITS.volume)
    return `A cube can cover at most ${MINE_LIMITS.volume.toLocaleString()} cells.`
  return ''
}

export function cubePolicyError(cube: MineCuboid): string {
  return blockTypesError(cube.block_types)
}

export function blockTypesError(types: string[] | null): string {
  if (types !== null && (!types.length || types.length > MINE_LIMITS.points))
    return `Select between 1 and ${MINE_LIMITS.points} block types, or choose All permitted blocks.`
  if (types?.some((name) => !validBlockId(name))) return 'Use valid namespaced block IDs.'
  return ''
}

export function applyMineBrush<Selection extends MineTargets>(
  selection: Selection,
  brush: 'paint' | 'keep',
  block: BlockData
): { selection: Selection; error: string } {
  if (!validMinePoint(block) || (brush === 'paint' && !validBlockId(block.name)))
    return { selection, error: 'This block cannot be included in a mining draft.' }
  const key = minePointKey(block)
  const { x, y, z } = block
  const points = selection[brush === 'paint' ? 'painted' : 'keep']
  const remaining = points.filter((point) => minePointKey(point) !== key)
  const removing = remaining.length !== points.length
  if (!removing && points.length >= MINE_LIMITS.points)
    return {
      selection,
      error: `At most ${MINE_LIMITS.points} ${brush === 'paint' ? 'painted' : 'kept'} cells are allowed.`
    }
  return {
    selection:
      brush === 'paint'
        ? {
            ...selection,
            painted: removing
              ? selection.painted.filter((point) => minePointKey(point) !== key)
              : [...selection.painted, { x, y, z, block_type: block.name }]
          }
        : { ...selection, keep: removing ? remaining : [...selection.keep, { x, y, z }] },
    error: ''
  }
}

/** Compile the Mine wire format from the active draft's committed geometry result. */
export function createMineSelection(
  draft: MiningDraft,
  geometry: MiningGeometryResult
): { selection: MineSelection; error: '' } | { selection: null; error: string } {
  if (geometry.status !== 'valid') return { selection: null, error: geometry.error }
  if (!draft.shapes.length) return { selection: null, error: 'Add at least one closed shape.' }
  if (geometry.mineError) return { selection: null, error: geometry.mineError }
  if (
    geometry.sourceShapes !== draft.shapes ||
    (geometry.sourceKeep !== draft.keep && (geometry.sourceKeep.length || draft.keep.length))
  )
    return { selection: null, error: 'Review the current shape geometry first.' }
  const { painted, keep, include_unmapped } = draft
  const kept = new Set(keep.map(minePointKey))
  if (!geometry.areaRuns.length && painted.every((point) => kept.has(minePointKey(point))))
    return { selection: null, error: 'Add a shape or paint at least one cell that isn’t kept.' }
  const cuboids: MineCuboid[] = []
  const run_shapes: MineRunShape[] = []
  for (const { id, geometry: shape, block_types } of draft.shapes) {
    const runs = geometry.byShapeId.get(id)
    const error = blockTypesError(block_types)
    if (error) return { selection: null, error }
    if (!runs?.length) return { selection: null, error: 'Review the current shape geometry first.' }
    if (shape.kind === 'box') cuboids.push({ lower: shape.lower, upper: shape.upper, block_types })
    else run_shapes.push({ runs, block_types })
  }
  return {
    selection: {
      cuboids,
      painted,
      keep,
      include_unmapped,
      ...(run_shapes.length ? { run_shapes } : {})
    },
    error: ''
  }
}

/** Estimate draft coverage using only the loaded map. The server owns the actual terrain snapshot. */
export function assessMineSelection(
  selection: MineSelection,
  blocks: BlockSource
): { error: string; volume: number; mapped: number; unmapped: number } {
  const { cuboids, painted, keep, run_shapes = [] } = selection
  const invalid = { volume: 0, mapped: 0, unmapped: 0 }
  if (cuboids.length + run_shapes.length > MINE_LIMITS.cubes)
    return {
      ...invalid,
      error: `Use at most ${MINE_LIMITS.cubes} ${run_shapes.length ? 'shapes' : 'cubes'}.`
    }
  const union = new Set<string>()
  const targets = new Set<string>()
  const matching = new Set<string>()
  const unmapped = new Set<string>()
  const kept = new Set(keep.map(minePointKey))
  const terrain = blockIndex(blocks)
  const includeCell = (point: MinePoint, types: Set<string> | null): void => {
    const key = minePointKey(point)
    union.add(key)
    if (kept.has(key)) return
    targets.add(key)
    const block = indexedBlock(terrain, point)
    if (!block) unmapped.add(key)
    else if (!types || types.has(block.name)) matching.add(key)
  }
  const combinedError = {
    ...invalid,
    error: `Combined ${run_shapes.length ? 'shapes' : 'cubes'} can cover at most ${MINE_LIMITS.volume.toLocaleString()} cells.`
  }
  for (const cube of cuboids) {
    const error = cubeBoundsError(cube) || cubePolicyError(cube)
    if (error) return { ...invalid, error }
    const types = cube.block_types && new Set(cube.block_types)
    for (let x = cube.lower.x; x <= cube.upper.x; x++)
      for (let y = cube.lower.y; y <= cube.upper.y; y++)
        for (let z = cube.lower.z; z <= cube.upper.z; z++) {
          includeCell({ x, y, z }, types)
          if (union.size > MINE_LIMITS.volume) return combinedError
        }
  }
  let runCount = 0
  for (const { runs, block_types } of run_shapes) {
    const error = blockTypesError(block_types)
    if (error) return { ...invalid, error }
    runCount += runs.length
    if (runCount > MINE_LIMITS.volume || !runs.length)
      return { ...invalid, error: 'Use between 1 and 16,384 exact Mine shape runs.' }
    let size = 0
    for (const { y, z, min_x, max_x } of runs) {
      if (
        min_x > max_x ||
        !validMinePoint({ x: min_x, y, z }) ||
        !validMinePoint({ x: max_x, y, z })
      )
        return { ...invalid, error: 'Use valid exact Mine run coordinates.' }
      size += max_x - min_x + 1
      if (size > MINE_LIMITS.volume) return combinedError
    }
    const types = block_types && new Set(block_types)
    for (const { y, z, min_x, max_x } of runs)
      for (let x = min_x; x <= max_x; x++) {
        includeCell({ x, y, z }, types)
        if (union.size > MINE_LIMITS.volume) return combinedError
      }
  }
  for (const point of painted) {
    const key = minePointKey(point)
    if (kept.has(key)) continue
    targets.add(key)
    if (indexedBlock(terrain, point)?.name === point.block_type) matching.add(key)
  }
  return {
    volume: union.size,
    mapped: matching.size,
    unmapped: unmapped.size,
    error: targets.size ? '' : 'Add a shape or paint at least one cell that isn’t kept.'
  }
}

export function miningDraftStorageKey(scope: MiningDraftScope): string {
  return `mining-drafts:${JSON.stringify([
    scope.controller,
    String(scope.accountId),
    String(scope.worldId),
    scope.dimension
  ])}`
}

export function emptyMiningDraftStore(): MiningDraftStore {
  return { version: 1, drafts: [], rememberedId: null }
}

export function withMiningDraftShapes(draft: MiningDraft, shapes: MiningShape[]): MiningDraft {
  return {
    ...draft,
    shapes,
    listed: draft.listed || draft.shapes.length > 0 || shapes.length > 0,
    previousShapes: undefined,
    history: {
      undo: [...miningHistory(draft).undo, draft.shapes].slice(-historyLimit),
      redo: []
    }
  }
}

/** Old split-box drafts must not drop a child's restriction when rejoined. */
export function miningDraftUndoConflict(draft: MiningDraft): boolean {
  const target = miningHistory(draft).undo.at(-1)
  return (
    !!target &&
    splitBoxChildren(target, draft.shapes).some(
      ({ first, child }) =>
        child.block_types !== null &&
        (first.block_types === null ||
          first.block_types.some((type) => !child.block_types!.includes(type)))
    )
  )
}

function splitBoxChildren(
  whole: MiningShape[],
  split: MiningShape[]
): { first: MiningShape; child: MiningShape }[] {
  const previous = new Map(whole.map((shape) => [shape.id, shape]))
  const children = split.filter(
    (shape): shape is MiningShape & { geometry: MiningBox } =>
      !previous.has(shape.id) && shape.geometry.kind === 'box'
  )
  if (!children.length) return []
  return split.flatMap((first) => {
    const shape = first.geometry
    const original = previous.get(first.id)?.geometry
    if (original?.kind !== 'box' || shape.kind !== 'box') return []
    const axes = MINE_AXES.filter((axis) => shape.upper[axis] < original.upper[axis])
    if (axes.length !== 1 || MINE_AXES.some((axis) => shape.lower[axis] !== original.lower[axis]))
      return []
    const [cut] = axes
    if (MINE_AXES.some((axis) => axis !== cut && shape.upper[axis] !== original.upper[axis]))
      return []
    return children
      .filter(
        ({ geometry }) =>
          geometry.lower[cut] > shape.upper[cut] &&
          geometry.upper[cut] <= original.upper[cut] &&
          MINE_AXES.every(
            (axis) =>
              axis === cut ||
              (geometry.lower[axis] === original.lower[axis] &&
                geometry.upper[axis] === original.upper[axis])
          )
      )
      .map((child) => ({ first, child }))
  })
}

function miningHistory(draft: MiningDraft): NonNullable<MiningDraft['history']> {
  return draft.history ?? { undo: draft.previousShapes ? [draft.previousShapes] : [], redo: [] }
}

export function canStepMiningHistory(draft: MiningDraft, direction: 'undo' | 'redo'): boolean {
  return !!historyShapes(draft, direction)
}

function sameBlockPolicy(a: string[] | null, b: string[] | null): boolean {
  return a === b || (!!a && !!b && a.length === b.length && a.every((type) => b.includes(type)))
}

function historyShapes(draft: MiningDraft, direction: 'undo' | 'redo'): MiningShape[] | undefined {
  const target = miningHistory(draft)[direction].at(-1)
  if (!target || (direction === 'undo' && miningDraftUndoConflict(draft))) return undefined
  const current = new Map(draft.shapes.map((shape) => [shape.id, shape]))
  const childPolicies = new Map<string, string[] | null>()
  if (direction === 'redo') {
    for (const { first, child } of splitBoxChildren(draft.shapes, target)) {
      const currentTypes = current.get(first.id)?.block_types
      const oldTypes = first.block_types
      if (currentTypes === undefined || sameBlockPolicy(currentTypes, oldTypes)) continue
      if (sameBlockPolicy(child.block_types, oldTypes)) {
        // Both slabs inherited one policy at the split. Carry the reunited box's edit
        // back to both slabs, including an explicit switch to All permitted blocks.
        childPolicies.set(child.id, currentTypes)
        continue
      }
      if (currentTypes === null) continue
      const types = child.block_types?.filter((type) => currentTypes.includes(type)) ?? currentTypes
      if (!types.length) return undefined
      childPolicies.set(child.id, types)
    }
  }
  return target.map((previous) => {
    const live = current.get(previous.id)
    if (live) return { ...previous, block_types: live.block_types }
    const types = childPolicies.get(previous.id)
    return types !== undefined ? { ...previous, block_types: types } : previous
  })
}

export function stepMiningHistory(draft: MiningDraft, direction: 'undo' | 'redo'): MiningDraft {
  const shapes = historyShapes(draft, direction)
  if (!shapes) return draft
  const history = miningHistory(draft)
  const opposite = direction === 'undo' ? 'redo' : 'undo'
  return {
    ...draft,
    shapes,
    listed: draft.listed || draft.shapes.length > 0,
    previousShapes: undefined,
    history: {
      ...history,
      [direction]: history[direction].slice(0, -1),
      [opposite]: [...history[opposite], draft.shapes].slice(-historyLimit)
    }
  }
}

export function undoMiningDraftGeometry(draft: MiningDraft): MiningDraft {
  return stepMiningHistory(draft, 'undo')
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function restorePoint(value: unknown, vertex = false): MinePoint | undefined {
  if (!record(value)) return undefined
  const { x, y, z } = value
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return undefined
  const point = { x, y, z }
  return MINE_AXES.every(
    (axis) =>
      Number.isInteger(point[axis]) &&
      point[axis] >= MINE_BOUNDS[axis].min &&
      point[axis] <= MINE_BOUNDS[axis].max + Number(vertex)
  )
    ? point
    : undefined
}

function validIndices(value: unknown, count: number, min: number, max: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= min &&
    value.length <= max &&
    value.every((index) => Number.isInteger(index) && index >= 0 && index < count)
  )
}

function restoreGeometry(value: unknown): MiningGeometry | undefined {
  if (!record(value)) return undefined
  if (value.kind === 'box') {
    const lower = restorePoint(value.lower)
    const upper = restorePoint(value.upper)
    if (lower && upper && MINE_AXES.every((axis) => lower[axis] <= upper[axis]))
      return { kind: 'box', lower, upper }
    return undefined
  }
  if (
    value.kind !== 'mesh' ||
    !Array.isArray(value.vertices) ||
    !value.vertices.length ||
    value.vertices.length > 128 ||
    !Array.isArray(value.faces) ||
    value.faces.length > 256
  )
    return undefined
  const vertices: MinePoint[] = []
  for (const vertex of value.vertices) {
    const point = restorePoint(vertex, true)
    if (!point) return undefined
    vertices.push(point)
  }
  const faces: MiningFace[] = []
  let triangles = 0
  for (const face of value.faces) {
    if (!record(face) || !validIndices(face.vertices, vertices.length, 3, vertices.length))
      return undefined
    triangles += face.vertices.length - 2
    if (triangles > 256) return undefined
    if (
      face.triangles !== undefined &&
      (!Array.isArray(face.triangles) ||
        face.triangles.length !== face.vertices.length - 2 ||
        !face.triangles.every((triangle) => validIndices(triangle, vertices.length, 3, 3)))
    )
      return undefined
    faces.push({
      vertices: face.vertices,
      triangles: face.triangles as MiningTriangle[] | undefined
    })
  }
  if (
    value.wires !== undefined &&
    (!Array.isArray(value.wires) ||
      value.wires.length >= vertices.length ||
      !value.wires.every((wire) => validIndices(wire, vertices.length, 2, 2)))
  )
    return undefined
  return { kind: 'mesh', vertices, faces, wires: value.wires as MiningEdge[] | undefined }
}

function restoreShapes(value: unknown): MiningShape[] | undefined {
  if (!Array.isArray(value) || value.length > MINE_LIMITS.cubes) return undefined
  const shapes: MiningShape[] = []
  const ids = new Set<string>()
  for (const shape of value) {
    if (
      !record(shape) ||
      typeof shape.id !== 'string' ||
      !shape.id ||
      shape.id.length > 128 ||
      ids.has(shape.id)
    )
      return undefined
    const geometry = restoreGeometry(shape.geometry)
    const types = shape.block_types
    if (
      !geometry ||
      (types !== null &&
        (!Array.isArray(types) ||
          !types.every((type) => typeof type === 'string') ||
          blockTypesError(types)))
    )
      return undefined
    ids.add(shape.id)
    shapes.push({ id: shape.id, geometry, block_types: types })
  }
  return shapes
}

function restoreDraft(value: unknown): MiningDraft | undefined {
  if (
    !record(value) ||
    typeof value.id !== 'string' ||
    !value.id ||
    value.id.length > 128 ||
    typeof value.name !== 'string' ||
    !value.name.trim() ||
    value.name.length > 120 ||
    !Array.isArray(value.painted) ||
    value.painted.length > MINE_LIMITS.points ||
    !Array.isArray(value.keep) ||
    value.keep.length > MINE_LIMITS.points ||
    typeof value.include_unmapped !== 'boolean'
  )
    return undefined
  const shapes = restoreShapes(value.shapes)
  if (!shapes) return undefined
  const previousShapes = restoreShapes(value.previousShapes)
  const restoreStack = (stack: unknown): MiningShape[][] =>
    Array.isArray(stack)
      ? stack
          .slice(-historyLimit)
          .map(restoreShapes)
          .filter((entry) => entry !== undefined)
      : []
  const history = record(value.history)
    ? { undo: restoreStack(value.history.undo), redo: restoreStack(value.history.redo) }
    : undefined
  const painted: PaintedBlock[] = []
  const keep: MinePoint[] = []
  for (const valueOfPoint of value.painted) {
    const point = restorePoint(valueOfPoint)
    if (
      !point ||
      !record(valueOfPoint) ||
      typeof valueOfPoint.block_type !== 'string' ||
      !validBlockId(valueOfPoint.block_type)
    )
      return undefined
    painted.push({ ...point, block_type: valueOfPoint.block_type })
  }
  for (const valueOfPoint of value.keep) {
    const point = restorePoint(valueOfPoint)
    if (!point) return undefined
    keep.push(point)
  }
  if (
    new Set(painted.map(minePointKey)).size !== painted.length ||
    new Set(keep.map(minePointKey)).size !== keep.length
  )
    return undefined
  return {
    id: value.id,
    name: value.name,
    ...(typeof value.computerId === 'number' && Number.isSafeInteger(value.computerId) &&
      value.computerId > 0 ? { computerId: value.computerId } : {}),
    shapes,
    previousShapes,
    listed:
      value.listed === true || (!shapes.length && !!previousShapes?.length) ? true : undefined,
    ...(value.edited === true ? { edited: true } : {}),
    history,
    painted,
    keep,
    include_unmapped: value.include_unmapped
  }
}

export const MINING_DRAFT_STORAGE_LIMIT = 4_000_000

/** Validate stored input before exposing it; validate topology/runs when a draft becomes active. */
export function restoreMiningDraftStore(raw: string | null): MiningDraftStore {
  if (!raw || raw.length > MINING_DRAFT_STORAGE_LIMIT) return emptyMiningDraftStore()
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return emptyMiningDraftStore()
  }
  if (!record(value) || value.version !== 1 || !Array.isArray(value.drafts))
    return emptyMiningDraftStore()
  const drafts: MiningDraft[] = []
  const ids = new Set<string>()
  for (const saved of value.drafts) {
    const draft = restoreDraft(saved)
    if (!draft || ids.has(draft.id)) continue
    drafts.push(draft)
    ids.add(draft.id)
  }
  const rememberedId =
    typeof value.rememberedId === 'string' && ids.has(value.rememberedId)
      ? value.rememberedId
      : null
  return { version: 1, drafts, rememberedId }
}
