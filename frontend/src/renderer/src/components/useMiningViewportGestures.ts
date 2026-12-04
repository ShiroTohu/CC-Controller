import { useLayoutEffect, useRef, useState } from 'react'
import type { Camera, Object3D } from 'three'
import {
  createMiningProjection,
  cutEdgeAxis,
  extrusionGuide,
  gridToWorld,
  pickMiningElement,
  pickMiningSurface,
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
import type {
  MiningElementMode,
  MiningFaceTool,
  MiningViewportDisplay,
  MiningViewportMode
} from './MiningViewportControls'

type TransformTarget =
  | { kind: MiningFaceTool; face: number }
  | { kind: 'move-shape' }
  | { kind: 'scale-shape' }

export type MiningTransform =
  | { kind: MiningFaceTool; face: number; displacement: MinePoint }
  | { kind: 'move-shape'; displacement: MinePoint }
  | { kind: 'scale-shape'; factor: number; axis?: ViewportAxis }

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
type Outline = Pick<ViewportMeshSurface, 'mesh' | 'edges'>
type FacePick = { shape: MiningViewportShape; face: number }

export type MiningViewportDraft = {
  scopeKey: string
  draftId: string | null
  mode: MiningViewportMode
  canEnterEdit: boolean
  onModeChange: (mode: MiningViewportMode) => void
  display: MiningViewportDisplay
  shapes: readonly MiningViewportShape[]
  activeShapeId: string | null
  selectedFace?: number
  requestedFaceTool: { tool: MiningFaceTool } | null
  showOpenBoundaries: boolean
  onSelect: (draftId: string, shapeId: string, face?: number) => void
  onClearFace: () => void
  onAddJobMenu: (point: Point, canvas: HTMLCanvasElement) => void
  onShapeMenu: (point: Point, shape: MiningViewportShape, canvas: HTMLCanvasElement) => void
  onHistory: (direction: 'undo' | 'redo') => void
  runs?: readonly ViewportRun[]
  boxPreview?: { surface: ViewportMeshSurface; replacesShapeId?: string }
  brushActive: boolean
  chunkActive: boolean
  elementMode: MiningElementMode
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
  axis?: ViewportAxis
  command?: MiningTransform
}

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
  shape: MiningViewportShape | undefined
): { preview?: Outline; hover?: FacePick } {
  const { scopeKey, draftId, mode, elementMode, brushActive, chunkActive, loopCutActive } = draft
  const shapeId = shape?.id
  const geometry = shape?.geometry
  const hasBoxPreview = !!draft.boxPreview
  const latest = useRef({ draft, shape })
  const syncTool = useRef<((active: boolean) => void) | null>(null)
  const startFaceTool = useRef<((kind: MiningFaceTool) => void) | null>(null)
  const suppressContext = useRef(false)
  const [preview, setPreview] = useState<Outline>()
  const [hover, setHover] = useState<FacePick>()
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
    const edit = mode === 'edit'
    const otherTool = hasBoxPreview || brushActive || chunkActive
    const hoverAttribute = edit ? 'data-mining-face-hover' : 'data-mining-job-hover'
    let cursor: Point | undefined
    let clickStart: Point | undefined
    let hovered: FacePick | undefined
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
    const showHover = (hit?: FacePick): void => {
      if (hit?.shape === hovered?.shape && (!edit || hit?.face === hovered?.face)) return
      hovered = hit
      canvas.toggleAttribute(hoverAttribute, !!hit)
      setHover(hit)
    }
    const projection = (): ReturnType<typeof createMiningProjection> =>
      createMiningProjection(getScene().camera, canvas.getBoundingClientRect())
    const position = (event: MouseEvent): Point => {
      const bounds = canvas.getBoundingClientRect()
      return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
    }
    const pick = (
      point: Point,
      camera = projection()
    ): (FacePick & { distance: number }) | undefined => {
      let nearest: (FacePick & { distance: number }) | undefined
      for (const target of latest.current.draft.shapes) {
        const hit = pickMiningSurface(target.surface, camera, point)
        if (
          hit &&
          (!nearest ||
            hit.distance < nearest.distance ||
            (edit && hit.distance === nearest.distance && target.id === shapeId))
        ) {
          nearest = { ...hit, shape: target }
        }
      }
      return nearest
    }
    const pickSelectable = (point: Point): FacePick | undefined => {
      const view = projection()
      const hit = pick(point, view)
      if (!hit || edit) return hit
      const { scene, camera } = getScene()
      return turtlePrecedesMiningShape(scene, camera, view, point, hit.distance) ? undefined : hit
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
    const updateTransform = (): void => {
      if (!transform || !geometry || !cursor) return
      const view = projection()
      const previous = transform.command
      const { kind, start, guide, axis } = transform
      let command: MiningTransform
      let changed: boolean
      let description: string
      if (kind === 'scale-shape') {
        const factor = scaleFromPointer(view.screen(view.clip(guide.center)), start, cursor)
        if (previous?.kind === kind && previous.factor === factor && previous.axis === axis) return
        command = { kind, factor, axis }
        changed = factor !== 1
        description = `Scale ${factor.toFixed(2)}×${axis ? ` on ${axis.toUpperCase()}` : ''}`
      } else {
        const displacement =
          kind === 'move-shape' && !axis
            ? snappedShapeMove(view, getScene().camera, guide.center, start, cursor)
            : snappedExtrusion(view, guide, { x: cursor.x - start.x, y: cursor.y - start.y }, axis)
        if (
          previous &&
          'displacement' in previous &&
          viewportAxes.every((axis) => displacement[axis] === previous.displacement[axis])
        )
          return
        command =
          transform.kind === 'move-shape'
            ? { kind: transform.kind, displacement }
            : { kind: transform.kind, face: transform.face, displacement }
        changed = viewportAxes.some((axis) => displacement[axis] !== 0)
        description = `Grid move: ${displacement.x}, ${displacement.y}, ${displacement.z}`
      }
      transform.command = command
      outline = changed ? latest.current.draft.previewTransform(geometry, command) : undefined
      setPreview(outline)
      report(
        outline
          ? `${description} · Click to apply`
          : changed
            ? 'No valid grid change at this position.'
            : transformHint(kind)
      )
    }
    const transformHint = (kind: TransformTarget['kind']): string =>
      `${kind === 'scale-shape' ? 'Move to scale' : kind === 'extrude' ? 'Move to extrude' : 'Move to grab'} · X/Y/Z locks axis`
    const beginTransform = (
      target: TransformTarget,
      guide: ReturnType<typeof extrusionGuide>
    ): void => {
      const view = projection()
      transform = { ...target, start: cursor ?? view.screen(view.clip(guide.center)), guide }
      canvas.focus({ preventScroll: true })
      showHover()
      setOpen(true)
      canvas.setAttribute('data-mining-gesture', target.kind)
      report(transformHint(target.kind))
    }
    const update = (): void => {
      frame = 0
      if (loop) updateCut()
      else if (transform) updateTransform()
      else if (!otherTool && cursor) showHover(pickSelectable(cursor))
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
        suppressContext.current = navigating || loop || !!transform
        if (loop || transform) {
          if (!navigating) stop(event)
          cancel()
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
      } else if (transform && shapeId) {
        stop(event)
        updateTransform()
        if (outline && transform.command) commit({ ...transform.command, shapeId })
      } else if (!otherTool) clickStart = cursor
    }
    const click = (event: MouseEvent): void => {
      if (event.target !== canvas || !clickStart || event.button !== 0) return
      const point = position(event)
      const start = clickStart
      clickStart = undefined
      if (Math.hypot(point.x - start.x, point.y - start.y) > 4) return
      const hit = pickSelectable(point)
      if (!hit) return
      stop(event)
      latest.current.draft.onSelect(
        hit.shape.draftId,
        hit.shape.id,
        elementMode === 'face' ? hit.face : undefined
      )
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
      if (!edit || otherTool || elementMode !== 'cube' || event.buttons & 4) return
      const hit = pick(position(event))
      if (!hit || hit.shape.id !== shapeId) return
      stop(event)
      latest.current.draft.onShapeMenu({ x: event.clientX, y: event.clientY }, hit.shape, canvas)
    }
    const keydown = (event: KeyboardEvent): void => {
      if (event.target !== canvas || document.activeElement !== canvas || event.isComposing) return
      const key = event.key.toLowerCase()
      const state = latest.current.draft
      if (key === 'a' && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (hasBoxPreview || loop || transform) return
        stop(event)
        if (!event.repeat) {
          const bounds = canvas.getBoundingClientRect()
          state.onAddJobMenu(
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
        if (!edit && !state.canEnterEdit) return
        stop(event)
        if (!event.repeat) {
          if (loop || transform) cancel()
          state.onModeChange(edit ? 'object' : 'edit')
        }
        return
      }
      if (!edit) return
      if (key === 'z' && (event.ctrlKey || event.metaKey) && !event.altKey) {
        stop(event)
        if (!event.repeat && !open && !hasBoxPreview)
          state.onHistory(event.shiftKey ? 'redo' : 'undo')
        return
      }
      if (key === 'r' && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        if (otherTool || transform || !shapeId) return
        stop(event)
        if (!event.repeat && !loop && startCut()) state.onLoopCutChange(true)
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      if (key === 'escape' && (loop || transform || state.selectedFace !== undefined)) {
        stop(event)
        if (loop || transform) cancel()
        else state.onClearFace()
        return
      }
      const surface = latest.current.shape?.surface
      if (!surface || otherTool || loop) return
      if (transform) {
        if (key === 'x' || key === 'y' || key === 'z') {
          stop(event)
          transform.axis = key
          transform.command = undefined
          updateTransform()
        }
        return
      }
      const face = state.selectedFace
      if (elementMode === 'face' && face !== undefined && (key === 'e' || key === 'g')) {
        stop(event)
        startFaceTool.current?.(key === 'e' ? 'extrude' : 'move')
      } else if (elementMode === 'cube' && geometry && (key === 'g' || key === 's')) {
        const bounds = miningShapeBounds(geometry)
        if (!bounds) return
        stop(event)
        const { lower, upper } = bounds
        beginTransform(
          { kind: key === 'g' ? 'move-shape' : 'scale-shape' },
          {
            center: gridToWorld({
              x: (lower.x + upper.x) / 2,
              y: (lower.y + upper.y) / 2,
              z: (lower.z + upper.z) / 2
            })
          }
        )
      } else if (
        elementMode === 'cube' &&
        (key === 'contextmenu' || (key === 'f10' && event.shiftKey))
      ) {
        const shape = latest.current.shape
        if (!shape) return
        stop(event)
        const bounds = canvas.getBoundingClientRect()
        state.onShapeMenu(
          { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 },
          shape,
          canvas
        )
      }
    }
    const loseFocus = (): void => {
      leave()
      if (loop || transform) cancel()
    }
    startFaceTool.current = (kind) => {
      const { draft, shape } = latest.current
      const face = draft.selectedFace
      if (
        !edit ||
        !shape ||
        face === undefined ||
        elementMode !== 'face' ||
        otherTool ||
        loop ||
        transform
      )
        return
      const guide = extrusionGuide(shape.surface, { kind: 'face', index: face })
      beginTransform({ kind, face }, guide)
    }
    setHover(undefined)
    reset()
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
      startFaceTool.current = null
      if (loop) latest.current.draft.onLoopCutChange(false)
      setOpen(false)
      canvas.removeAttribute('data-mining-gesture')
      canvas.removeAttribute(hoverAttribute)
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
    draftId,
    elementMode,
    geometry,
    getScene,
    hasBoxPreview,
    mode,
    scopeKey,
    shapeId
  ])
  useLayoutEffect(() => {
    syncTool.current?.(loopCutActive)
  }, [loopCutActive])
  useLayoutEffect(() => {
    if (draft.requestedFaceTool) startFaceTool.current?.(draft.requestedFaceTool.tool)
  }, [draft.requestedFaceTool])
  return { preview, hover }
}
