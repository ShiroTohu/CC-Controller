import { useLayoutEffect, useRef, useState } from 'react'
import { Vector2, Vector3 } from 'three'
import type { Camera, Object3D } from 'three'
import type { createBlockPicker } from '../lib/blockPicking'
import {
  createMiningProjection,
  axisVector,
  cutEdgeAxis,
  extrusionGuide,
  gridToWorld,
  pickMiningElement,
  pickMiningRegion,
  pickMiningShape,
  snappedExtrusion,
  snappedShapeMove,
  turtlePrecedesMiningShape,
  viewportAxes
} from '../lib/miningViewport'
import { miningShapeBounds } from '../lib/miningGeometry'
import type {
  ViewportAxis,
  ViewportGeometry,
  ViewportMeshSurface,
  ViewportRun
} from '../lib/miningViewport'
import type { MinePoint } from '../lib/mineSelection'
import { validMinePoint } from '../lib/mineSelection'
import type { MiningViewportMode } from '../hooks/useMiningDraft'
import type { MiningDepositMarker } from '../hooks/useTurtleMiningWorkflow'
import type { MiningElementMode, MiningTool, MiningViewportDisplay } from './MiningViewportControls'

type TransformTarget =
  | { kind: 'move' | 'extrude'; face: number }
  | { kind: 'move-shape' | 'scale-shape' }
  | { kind: 'move-deposit'; point: MinePoint }

type ScaleConstraint = { axis?: ViewportAxis; excludeAxis?: boolean }

export type MiningTransform =
  | { kind: 'move' | 'extrude'; face: number; displacement: MinePoint }
  | { kind: 'move-shape'; displacement: MinePoint }
  | ({ kind: 'scale-shape'; factor: number } & ScaleConstraint)

export type MiningViewportEdit = { shapeId: string } & (
  | { kind: 'loop-cut'; axis: ViewportAxis; cuts: number }
  | MiningTransform
)

export type MiningViewportShape = {
  id: string
  draftId: string
  geometry: ViewportGeometry
  surface: ViewportMeshSurface
}

type Point = { x: number; y: number }
type Outline = Pick<ViewportMeshSurface, 'mesh' | 'edges'> &
  Partial<Pick<ViewportMeshSurface, 'faces'>>
type GesturePreview = Outline & { replacesShapeId?: string; smooth?: boolean }
type FacePick = { shape: MiningViewportShape; face: number }
type ViewportPick = FacePick | 'deposit'
export type MiningAxisGuide = {
  center: Vector3
  directions: { vector: Vector3; axis?: ViewportAxis }[]
  plane?: boolean
}

export type MiningViewportDraft = {
  scopeKey: string
  draftId: string | null
  mode: MiningViewportMode
  canEnterMining: boolean
  onModeChange: (mode: MiningViewportMode) => void
  display: MiningViewportDisplay
  shapes: readonly MiningViewportShape[]
  activeShapeId: string | null
  selectedFace?: number
  requestedTool: { tool: MiningTool } | null
  depositMarker?: MiningDepositMarker
  showOpenBoundaries: boolean
  onSelect: (draftId: string, shapeId: string, face?: number) => void
  onClearSelection: () => void
  onClearFace: () => void
  onHideSelection: () => void
  onAddMenu: (point: Point, canvas: HTMLCanvasElement) => void
  onShapeMenu: (point: Point, shape: MiningViewportShape, canvas: HTMLCanvasElement) => void
  regionMenu?: {
    shapes: readonly MiningViewportShape[]
    appliedShapes?: readonly MiningViewportShape[]
    runs?: readonly ViewportRun[]
    open: (point: Point, canvas: HTMLCanvasElement, shape?: MiningViewportShape) => void
    deleteJob?: (canvas: HTMLCanvasElement) => void
  }
  onHistory: (direction: 'undo' | 'redo') => void
  runs?: readonly ViewportRun[]
  boxPreview?: { surface: ViewportMeshSurface; replacesShapeId?: string }
  brushActive: boolean
  chunkActive: boolean
  onAddChunks: () => void
  elementMode: MiningElementMode
  onElementModeChange: (mode: MiningElementMode) => void
  loopCutActive: boolean
  onLoopCutChange: (active: boolean) => void
  cutLimit: (geometry: ViewportGeometry, axis: ViewportAxis) => number
  previewCut: (geometry: ViewportGeometry, axis: ViewportAxis, cuts: number) => Outline | undefined
  previewTransform: (geometry: ViewportGeometry, edit: MiningTransform) => Outline | undefined
  onEdit: (edit: MiningViewportEdit) => string | void
  onStatusChange: (status: string) => void
  onPreviewOpenChange: (open: boolean) => void
}

type Transform = TransformTarget & {
  start: Point
  guide: ReturnType<typeof extrusionGuide>
  command?:
    | MiningTransform
    | { kind: 'move-deposit'; displacement: MinePoint; destination?: MinePoint }
} & ScaleConstraint

function scaleFromPointer(center: Point, start: Point, cursor: Point): number {
  const dx = start.x - center.x
  const dy = start.y - center.y
  const radius = Math.hypot(dx, dy)
  const dragX = cursor.x - start.x
  const dragY = cursor.y - start.y
  // Near the center use a horizontal drag so the first movement still has a direction.
  const radialDrag = radius > 2 ? (dragX * dx + dragY * dy) / radius : dragX
  const scale = 1 + radialDrag / Math.max(16, radius)
  return Math.max(0.01, Math.round(scale * 100) / 100)
}

export function useMiningViewportGestures(
  canvas: HTMLCanvasElement,
  getScene: () => { camera: Camera; scene: Object3D },
  draft: MiningViewportDraft,
  shape: MiningViewportShape | undefined,
  pickBlock: ReturnType<typeof createBlockPicker>
): {
  preview?: GesturePreview
  hover?: FacePick
  axisGuide?: MiningAxisGuide
  depositPreview?: MinePoint
  depositHovered: boolean
} {
  const { scopeKey, draftId, mode, elementMode, brushActive, chunkActive, loopCutActive } = draft
  const shapeId = shape?.id
  const geometry = shape?.geometry
  const hasBoxPreview = !!draft.boxPreview
  const depositPoint = draft.depositMarker?.point
  const depositPicking = !!draft.depositMarker?.picking
  const latest = useRef({ draft, shape })
  const syncTool = useRef<((active: boolean) => void) | null>(null)
  const startTool = useRef<((tool: MiningTool) => boolean) | null>(null)
  const suppressContext = useRef(false)
  const [preview, setPreview] = useState<GesturePreview>()
  const [hover, setHover] = useState<ViewportPick>()
  const [axisGuide, setAxisGuide] = useState<MiningAxisGuide>()
  const [depositPreview, setDepositPreview] = useState<MinePoint>()
  useLayoutEffect(() => {
    latest.current = { draft, shape }
  })
  useLayoutEffect(() => {
    const previousTab = canvas.getAttribute('tabindex')
    const previousLabel = canvas.getAttribute('aria-label')
    canvas.tabIndex = 0
    canvas.setAttribute('aria-label', 'Mining viewport')
    canvas.setAttribute('data-mining-canvas', '')
    return () => {
      canvas.removeAttribute('data-mining-canvas')
      if (previousTab === null) canvas.removeAttribute('tabindex')
      else canvas.setAttribute('tabindex', previousTab)
      if (previousLabel === null) canvas.removeAttribute('aria-label')
      else canvas.setAttribute('aria-label', previousLabel)
    }
  }, [canvas])
  useLayoutEffect(() => {
    const container = canvas.parentElement
    if (!container) return
    const edit = mode === 'mining'
    const otherTool = hasBoxPreview || brushActive || chunkActive || depositPicking
    const hoverAttribute = edit ? 'data-mining-face-hover' : 'data-mining-job-hover'
    const depositRuns = depositPoint && [
      [{ y: depositPoint.y, z: depositPoint.z, min_x: depositPoint.x, max_x: depositPoint.x }]
    ]
    let cursor: Point | undefined
    let clickStart: Point | undefined
    let hovered: ViewportPick | undefined
    let frame = 0
    let loop = false
    let cuts = 1
    let candidate: { axis: ViewportAxis; cuts: number; max: number } | undefined
    let transform: Transform | undefined
    let outline: Outline | undefined
    let open = false
    let status = ''

    const report = (message: string): void => {
      if (message === status) return
      status = message
      latest.current.draft.onStatusChange(message)
    }
    const showHover = (hit?: ViewportPick): void => {
      if (hit === hovered) return
      if (
        hit &&
        hit !== 'deposit' &&
        hovered &&
        hovered !== 'deposit' &&
        hit.shape === hovered.shape &&
        (!edit || hit.face === hovered.face)
      )
        return
      hovered = hit
      canvas.toggleAttribute(hoverAttribute, !!hit && hit !== 'deposit')
      canvas.toggleAttribute('data-deposit-hover', hit === 'deposit')
      setHover(hit)
    }
    const projection = (): ReturnType<typeof createMiningProjection> =>
      createMiningProjection(getScene().camera, canvas.getBoundingClientRect())
    const position = (event: MouseEvent): Point => {
      const bounds = canvas.getBoundingClientRect()
      return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
    }
    const blockAt = (point: Point): ReturnType<typeof pickBlock> => {
      const { width, height } = canvas.getBoundingClientRect()
      if (!width || !height) return null
      const pointer = new Vector2((2 * point.x) / width - 1, 1 - (2 * point.y) / height)
      const { scene, camera } = getScene()
      return pickBlock(scene, camera, pointer)
    }
    const pick = (
      point: Point,
      camera = projection()
    ): ReturnType<typeof pickMiningShape<MiningViewportShape>> =>
      pickMiningShape(
        latest.current.draft.shapes,
        camera,
        point,
        edit ? latest.current.shape : undefined
      )
    const pickSelectable = (
      point: Point,
      checkTurtlesOnMiss = false
    ): ViewportPick | 'turtle' | undefined => {
      const view = projection()
      const hit = pick(point, view)
      const deposit = depositRuns && pickMiningRegion(depositRuns, view, point)
      const depositFirst = deposit && deposit.distance <= (hit?.distance ?? Infinity)
      const nearest = depositFirst ? 'deposit' : hit
      if (edit || (!nearest && !checkTurtlesOnMiss)) return nearest
      const { scene, camera } = getScene()
      const distance = depositFirst ? deposit.distance : (hit?.distance ?? Infinity)
      return turtlePrecedesMiningShape(scene, camera, view, point, distance) ? 'turtle' : nearest
    }
    const clearHover = (): void => {
      if (!loop && !transform) {
        cancelAnimationFrame(frame)
        frame = 0
      }
      showHover()
    }
    const stop = (event: Event): void => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const setOpen = (next: boolean): void => {
      if (open === next) return
      open = next
      latest.current.draft.onPreviewOpenChange(next)
    }
    const reset = (): void => {
      loop = false
      cuts = 1
      candidate = undefined
      transform = undefined
      outline = undefined
      canvas.removeAttribute('data-mining-gesture')
      setPreview(undefined)
      setDepositPreview(undefined)
      setAxisGuide(undefined)
      clearHover()
      setOpen(false)
      report('')
    }
    const cancel = (): void => {
      const wasLoop = loop
      reset()
      if (wasLoop) latest.current.draft.onLoopCutChange(false)
    }
    const updateCut = (): typeof candidate => {
      const surface = latest.current.shape?.surface
      if (!loop || !geometry || !surface) return undefined
      const edge = cursor && pickMiningElement(surface, projection(), cursor, 'edge')
      const axis = edge?.kind === 'edge' ? cutEdgeAxis(surface.mesh, edge.vertices) : undefined
      const state = latest.current.draft
      const max = axis ? state.cutLimit(geometry, axis) : 0
      if (!axis || max < 1) {
        candidate = undefined
        setPreview(undefined)
        report(axis ? `No new grid cut on ${axis.toUpperCase()}.` : 'Aim at a visible cuboid edge.')
        return undefined
      }
      const count = Math.min(cuts, max)
      if (candidate?.axis !== axis || candidate.cuts !== count) {
        const preview = state.previewCut(geometry, axis, count)
        setPreview(preview)
        candidate = preview ? { axis, cuts: count, max } : undefined
      }
      report(
        candidate
          ? `${count} ${axis.toUpperCase()} ${count === 1 ? 'cut' : 'cuts'} · Wheel changes count · Click to apply`
          : 'No cut available.'
      )
      return candidate
    }
    const transformHint = {
      'scale-shape': 'Move to scale · X/Y/Z locks axis · Shift+axis excludes it',
      'move-shape': 'Move to grab · X/Y/Z locks axis',
      'move-deposit': 'Move the deposit point · X/Y/Z locks axis',
      move: 'Move to grab · X/Y/Z locks axis',
      extrude: 'Move to extrude · X/Y/Z locks axis'
    }
    const updateTransform = (): void => {
      if (!transform || !cursor) return
      const view = projection()
      const previous = transform.command
      const { kind, start, guide, axis, excludeAxis } = transform
      let command: MiningTransform
      let changed: boolean
      let description: string
      if (kind === 'scale-shape') {
        const factor = scaleFromPointer(view.screen(view.clip(guide.center)), start, cursor)
        if (previous?.kind === kind && previous.factor === factor) return
        command = { kind, factor, axis, excludeAxis }
        changed = factor !== 1
        const axes = axis && (excludeAxis ? viewportAxes.filter((a) => a !== axis).join('') : axis)
        description = `Scale ${factor.toFixed(2)}×${axes ? ` on ${axes.toUpperCase()}` : ''}`
      } else {
        const displacement =
          (kind === 'move-shape' || kind === 'move-deposit') && !axis
            ? snappedShapeMove(view, getScene().camera, guide.center, start, cursor)
            : snappedExtrusion(view, guide, { x: cursor.x - start.x, y: cursor.y - start.y }, axis)
        if (
          previous &&
          'displacement' in previous &&
          viewportAxes.every((axis) => displacement[axis] === previous.displacement[axis])
        )
          return
        changed = viewportAxes.some((axis) => displacement[axis] !== 0)
        if (transform.kind === 'move-deposit') {
          const point = {
            x: transform.point.x + displacement.x,
            y: transform.point.y + displacement.y,
            z: transform.point.z + displacement.z
          }
          const destination = changed && validMinePoint(point) ? point : undefined
          transform.command = { kind: 'move-deposit', displacement, destination }
          setDepositPreview(destination)
          report(
            destination
              ? `Deposit: ${destination.x}, ${destination.y}, ${destination.z} · Click to apply`
              : changed
                ? 'The deposit point is outside the coordinate bounds.'
                : transformHint['move-deposit']
          )
          return
        }
        command =
          transform.kind === 'move' || transform.kind === 'extrude'
            ? { kind: transform.kind, face: transform.face, displacement }
            : { kind: 'move-shape', displacement }
        description = `Grid move: ${displacement.x}, ${displacement.y}, ${displacement.z}`
      }
      transform.command = command
      if (!geometry) return
      outline = changed ? latest.current.draft.previewTransform(geometry, command) : undefined
      const smooth = kind !== 'extrude'
      setPreview(outline && { ...outline, smooth, replacesShapeId: smooth ? shapeId : undefined })
      report(
        outline
          ? `${description} · Click to apply`
          : changed
            ? 'No valid grid change at this position.'
            : transformHint[kind]
      )
    }
    const updateGuide = (transform: Transform): void => {
      const { axis, excludeAxis, kind, guide } = transform
      const { center, normal } = guide
      if (axis) {
        const directions = viewportAxes
          .filter((a) => (a === axis) !== !!excludeAxis)
          .map((axis) => ({ axis, vector: axisVector(axis) }))
        setAxisGuide({ center, directions, plane: !!excludeAxis })
      } else if (kind === 'extrude' && normal) {
        const axis = viewportAxes.find((a) => Math.abs(normal[a]) > 0.999)
        setAxisGuide({ center, directions: [{ axis, vector: normal }] })
      } else {
        setAxisGuide(undefined)
      }
    }
    const beginTransform = (
      target: TransformTarget,
      guide: ReturnType<typeof extrusionGuide>
    ): void => {
      const view = projection()
      transform = { ...target, start: cursor ?? view.screen(view.clip(guide.center)), guide }
      canvas.focus({ preventScroll: true })
      showHover()
      if (target.kind !== 'move-deposit') setOpen(true)
      canvas.setAttribute('data-mining-gesture', target.kind)
      updateGuide(transform)
      report(transformHint[target.kind])
    }
    const update = (): void => {
      frame = 0
      if (loop) updateCut()
      else if (transform) updateTransform()
      else if (!otherTool && cursor) {
        const hit = pickSelectable(cursor)
        showHover(hit === 'turtle' ? undefined : hit)
      }
    }
    const startCut = (): boolean => {
      if (
        !shapeId ||
        !geometry ||
        !viewportAxes.some((axis) => latest.current.draft.cutLimit(geometry, axis))
      ) {
        report('Select a cuboid with an available grid cut.')
        return false
      }
      reset()
      loop = true
      setOpen(true)
      canvas.setAttribute('data-mining-gesture', 'cut')
      canvas.focus({ preventScroll: true })
      updateCut()
      return true
    }
    syncTool.current = (active) => {
      if (active === loop) return
      if (active && edit && !hasBoxPreview) {
        if (!startCut()) latest.current.draft.onLoopCutChange(false)
      } else if (loop) reset()
    }
    const commit = (command: MiningViewportEdit): void => {
      cancel()
      const message = latest.current.draft.onEdit(command)
      if (message) report(message)
    }
    const down = (event: PointerEvent): void => {
      if (event.target !== canvas) return
      clickStart = undefined
      if (!event.isPrimary) return
      if (event.button === 2) {
        clearHover()
        const navigating = !!(event.buttons & 4)
        suppressContext.current = navigating || loop || !!transform || depositPicking
        if (loop || transform || depositPicking) {
          if (!navigating) stop(event)
          cancel()
          if (depositPicking) latest.current.draft.depositMarker?.setPicking(false)
        }
        return
      }
      if (event.button !== 0 || event.buttons & 6) {
        clearHover()
        return
      }
      canvas.focus({ preventScroll: true })
      cursor = position(event)
      if (loop && shapeId) {
        stop(event)
        const target = updateCut()
        if (target) commit({ kind: 'loop-cut', shapeId, axis: target.axis, cuts: target.cuts })
      } else if (transform) {
        stop(event)
        updateTransform()
        const command = transform.command
        if (command?.kind === 'move-deposit') {
          if (command.destination) {
            cancel()
            latest.current.draft.depositMarker?.move(command.destination)
          }
        } else if (shapeId && outline && command) {
          commit({ ...command, shapeId })
        }
      } else if (depositPicking || !otherTool) {
        if (depositPicking) stop(event)
        clickStart = cursor
      }
    }
    const click = (event: MouseEvent): void => {
      if (event.target !== canvas || !clickStart || event.button !== 0) return
      const point = position(event)
      const start = clickStart
      clickStart = undefined
      if (Math.hypot(point.x - start.x, point.y - start.y) > 4) return
      const state = latest.current.draft
      if (depositPicking) {
        stop(event)
        const block = blockAt(point)
        if (block) state.depositMarker?.place({ x: block.x, y: block.y, z: block.z })
        return
      }
      const hit = pickSelectable(point, true)
      if (hit === 'deposit') {
        stop(event)
        state.depositMarker?.select(true)
        return
      }
      if (state.depositMarker?.selected) state.depositMarker.select(false)
      if (hit === 'turtle') return
      if (!hit) {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
        if (!state.depositMarker?.selected && !blockAt(point)) state.onClearSelection()
        return
      }
      stop(event)
      state.onSelect(hit.shape.draftId, hit.shape.id, elementMode === 'face' ? hit.face : undefined)
    }
    const move = (event: PointerEvent): void => {
      if (event.target !== canvas) return
      if (event.buttons & 2 && (loop || transform || event.buttons & 4)) {
        suppressContext.current = true
        if (loop || transform) {
          if (!(event.buttons & 4)) stop(event)
          cancel()
        }
        return
      }
      cursor = position(event)
      if (clickStart && Math.hypot(cursor.x - clickStart.x, cursor.y - clickStart.y) > 4)
        clickStart = undefined
      if (event.buttons && !loop && !transform) {
        clearHover()
        return
      }
      if (!frame && (loop || transform || !otherTool)) frame = requestAnimationFrame(update)
    }
    const leave = (): void => {
      cursor = undefined
      clickStart = undefined
      clearHover()
      if (loop) updateCut()
    }
    const wheel = (event: WheelEvent): void => {
      if (event.target !== canvas) return
      clickStart = undefined
      clearHover()
      if (!loop) return
      cursor = position(event)
      const target = updateCut()
      if (!target) return
      stop(event)
      cuts = Math.max(1, Math.min(target.max, target.cuts - Math.sign(event.deltaY)))
      updateCut()
    }
    const contextMenu = (event: MouseEvent): void => {
      if (event.target !== canvas) return
      if (suppressContext.current || loop || transform) {
        suppressContext.current = false
        stop(event)
        cancel()
        return
      }
      const state = latest.current.draft
      const regionMenu = state.regionMenu
      if ((!regionMenu && otherTool) || event.defaultPrevented || event.buttons & 4) return
      const point = position(event)
      const anchor = { x: event.clientX, y: event.clientY }
      if (regionMenu) {
        const view = projection()
        const hit = pickMiningShape(regionMenu.shapes, view, point)
        // Draft shapes keep their cube actions even when an applied region overlaps them.
        const applied = !hit && regionMenu.appliedShapes && pickMiningShape(regionMenu.appliedShapes, view, point)
        const exact = !hit && !applied && regionMenu.runs && pickMiningRegion([regionMenu.runs], view, point)
        if (!hit && !applied && !exact) return
        stop(event)
        regionMenu.open(anchor, canvas, hit?.shape)
        return
      }
      const hit = pick(point)
      if (!hit || hit.shape.draftId !== draftId || hit.shape.id !== shapeId) return
      stop(event)
      state.onShapeMenu(anchor, hit.shape, canvas)
    }
    const keydown = (event: KeyboardEvent): void => {
      if (event.target !== canvas || document.activeElement !== canvas || event.isComposing) return
      const key = event.key.toLowerCase()
      const state = latest.current.draft
      if (depositPicking) {
        if (key === 'escape') {
          stop(event)
          state.depositMarker?.setPicking(false)
        }
        return
      }
      const depositSelected = state.depositMarker?.selected
      if (key === 'a' && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (hasBoxPreview || loop || transform) return
        stop(event)
        if (!event.repeat) {
          const bounds = canvas.getBoundingClientRect()
          state.onAddMenu(
            {
              x: bounds.left + (cursor?.x ?? bounds.width / 2),
              y: bounds.top + (cursor?.y ?? bounds.height / 2)
            },
            canvas
          )
        }
        return
      }
      if (key === 'tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (!edit && !state.canEnterMining) return
        stop(event)
        if (!event.repeat) {
          if (loop || transform) cancel()
          state.onModeChange(edit ? 'object' : 'mining')
        }
        return
      }
      if (draftId && key === 'z' && (event.ctrlKey || event.metaKey) && !event.altKey) {
        stop(event)
        if (!event.repeat && !open && !transform && !hasBoxPreview)
          state.onHistory(event.shiftKey ? 'redo' : 'undo')
        return
      }
      if (
        edit &&
        !depositSelected &&
        key === 'r' &&
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.shiftKey
      ) {
        if (otherTool || transform || !shapeId) return
        stop(event)
        if (!event.repeat && !loop && startCut()) state.onLoopCutChange(true)
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      if (edit && chunkActive && key === 'enter' && !event.shiftKey) {
        stop(event)
        state.onAddChunks()
        return
      }
      if (
        edit &&
        !event.shiftKey &&
        !event.code.startsWith('Numpad') &&
        !hasBoxPreview &&
        !loop &&
        !transform &&
        (key === '1' || key === '2')
      ) {
        stop(event)
        state.onElementModeChange(key === '1' ? 'cube' : 'face')
        return
      }
      if (
        edit &&
        !depositSelected &&
        key === 'h' &&
        !event.shiftKey &&
        !hasBoxPreview &&
        !loop &&
        !transform
      ) {
        stop(event)
        state.onHideSelection()
        return
      }
      if (
        key === 'escape' &&
        (loop || transform || depositSelected || (edit && state.selectedFace !== undefined))
      ) {
        stop(event)
        if (loop || transform) cancel()
        else if (depositSelected) state.depositMarker?.select(false)
        else state.onClearFace()
        return
      }
      if (!depositSelected && !loop && !transform && !event.defaultPrevented) {
        const regionMenu = state.regionMenu
        if (!event.shiftKey && key === 'delete' && regionMenu?.deleteJob) {
          stop(event)
          regionMenu.deleteJob(canvas)
          return
        }
        const contextKey = key === 'contextmenu' || (key === 'f10' && event.shiftKey)
        const shape = latest.current.shape
        if (contextKey && (regionMenu || (!otherTool && shape))) {
          stop(event)
          const bounds = canvas.getBoundingClientRect()
          const point = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
          if (regionMenu) regionMenu.open(point, canvas, shape)
          else if (shape) state.onShapeMenu(point, shape, canvas)
          return
        }
      }
      if (otherTool || loop) return
      if (transform) {
        if (key === 'x' || key === 'y' || key === 'z') {
          if (event.shiftKey && transform.kind !== 'scale-shape') return
          stop(event)
          const excludeAxis = event.shiftKey
          transform.axis =
            transform.axis === key && !!transform.excludeAxis === excludeAxis ? undefined : key
          transform.excludeAxis = !!transform.axis && excludeAxis
          transform.command = undefined
          updateGuide(transform)
          updateTransform()
        }
        return
      }
      if (!event.shiftKey && (key === 'e' || key === 'g' || key === 's')) {
        if (startTool.current?.(key === 'e' ? 'extrude' : key === 'g' ? 'move' : 'scale'))
          stop(event)
      }
    }
    const loseFocus = (): void => {
      leave()
      if (loop || transform) cancel()
    }
    startTool.current = (tool) => {
      const { draft, shape } = latest.current
      if (otherTool || loop || transform) return false
      if (depositPoint && draft.depositMarker?.selected) {
        if (tool !== 'move') return false
        const { x, y, z } = depositPoint
        beginTransform(
          { kind: 'move-deposit', point: depositPoint },
          { center: new Vector3(x, y, z) }
        )
        return true
      }
      if (!shape) return false
      const face = draft.selectedFace
      if (edit && elementMode === 'face') {
        if (face === undefined || tool === 'scale') return false
        const guide = extrusionGuide(shape.surface, { kind: 'face', index: face })
        beginTransform({ kind: tool, face }, guide)
        return true
      }
      if (tool === 'extrude') return false
      const bounds = miningShapeBounds(shape.geometry)
      if (!bounds) return false
      const { lower, upper } = bounds
      beginTransform(
        { kind: tool === 'move' ? 'move-shape' : 'scale-shape' },
        {
          center: gridToWorld({
            x: (lower.x + upper.x) / 2,
            y: (lower.y + upper.y) / 2,
            z: (lower.z + upper.z) / 2
          })
        }
      )
      return true
    }
    setHover(undefined)
    reset()
    if (depositPicking) {
      canvas.focus({ preventScroll: true })
      report('Click the mapped container · Esc to cancel.')
    }
    container.addEventListener('pointerdown', down, true)
    container.addEventListener('click', click, true)
    container.addEventListener('pointermove', move, true)
    container.addEventListener('wheel', wheel, { capture: true, passive: false })
    container.addEventListener('contextmenu', contextMenu, true)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('pointercancel', loseFocus)
    canvas.addEventListener('keydown', keydown, true)
    window.addEventListener('blur', loseFocus)
    return () => {
      cancelAnimationFrame(frame)
      syncTool.current = null
      startTool.current = null
      if (loop) latest.current.draft.onLoopCutChange(false)
      setOpen(false)
      canvas.removeAttribute('data-mining-gesture')
      canvas.removeAttribute(hoverAttribute)
      canvas.removeAttribute('data-deposit-hover')
      if (status) latest.current.draft.onStatusChange('')
      container.removeEventListener('pointerdown', down, true)
      container.removeEventListener('click', click, true)
      container.removeEventListener('pointermove', move, true)
      container.removeEventListener('wheel', wheel, true)
      container.removeEventListener('contextmenu', contextMenu, true)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('pointercancel', loseFocus)
      canvas.removeEventListener('keydown', keydown, true)
      window.removeEventListener('blur', loseFocus)
    }
  }, [
    brushActive,
    canvas,
    chunkActive,
    depositPicking,
    depositPoint,
    draftId,
    elementMode,
    geometry,
    getScene,
    hasBoxPreview,
    mode,
    pickBlock,
    scopeKey,
    shapeId
  ])
  useLayoutEffect(() => {
    syncTool.current?.(loopCutActive)
  }, [loopCutActive])
  useLayoutEffect(() => {
    if (draft.requestedTool) startTool.current?.(draft.requestedTool.tool)
  }, [draft.requestedTool])
  return {
    preview,
    hover: hover === 'deposit' ? undefined : hover,
    axisGuide,
    depositPreview,
    depositHovered: hover === 'deposit'
  }
}
