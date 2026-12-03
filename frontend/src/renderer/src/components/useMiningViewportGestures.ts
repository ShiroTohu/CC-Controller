import { useLayoutEffect, useRef, useState } from 'react'
import type { Camera } from 'three'
import {
  createMiningProjection,
  cutEdgeAxis,
  extrusionGuide,
  pickMiningElement,
  snappedExtrusion,
  viewportAxes
} from '../lib/miningViewport'
import type {
  MiningProjection,
  ViewportAxis,
  ViewportBox,
  ViewportElement,
  ViewportGeometry,
  ViewportMeshSurface,
  ViewportRun
} from '../lib/miningViewport'
import type { MinePoint } from '../lib/mineSelection'
import type {
  MiningElementMode,
  MiningViewportDisplay,
  MiningViewportMode
} from './MiningViewportControls'

export type MiningViewportEdit =
  | { kind: 'loop-cut'; shapeId: string; axis: ViewportAxis; cuts: number }
  | { kind: 'extrude'; shapeId: string; element: ViewportElement; displacement: MinePoint }
  | { kind: 'fill'; shapeId: string; vertices: readonly number[] }
  | { kind: 'remove-wire-tip'; shapeId: string; vertex: number }

export type MiningViewportShape = {
  id: string
  geometry: ViewportGeometry
  surface: ViewportMeshSurface
}

type Outline = Pick<ViewportMeshSurface, 'mesh' | 'edges'>
type CutPreview = { axis: ViewportAxis; slabs: readonly ViewportBox[] }

export type MiningViewportDraft = {
  scopeKey: string
  draftId: string | null
  mode: MiningViewportMode
  onModeChange: (mode: MiningViewportMode) => void
  display: MiningViewportDisplay
  shapes: readonly MiningViewportShape[]
  activeShapeId: string | null
  /** Only the current validated, committed geometry; omit while invalid or incomplete. */
  runs?: readonly ViewportRun[]
  boxPreview?: { surface: ViewportMeshSurface; replacesShapeId?: string }
  /** The current Paint, Keep, or sample tool owns block picks when true. */
  brushActive: boolean
  elementMode: MiningElementMode
  loopCutActive: boolean
  onLoopCutChange: (active: boolean) => void
  cutLimit: (geometry: ViewportGeometry, axis: ViewportAxis, shapeCount: number) => number
  previewCut: (
    geometry: ViewportGeometry,
    axis: ViewportAxis,
    cuts: number,
    shapeCount: number
  ) => readonly ViewportBox[]
  previewExtrusion: (
    geometry: ViewportGeometry,
    element: ViewportElement,
    displacement: MinePoint
  ) => Outline | undefined
  /** Apply through the draft's checked edit operation; return a message for rejected edits. */
  onEdit: (edit: MiningViewportEdit) => string | void
  onStatusChange?: (status: string) => void
  /** True while a Loop Cut or extrusion is open, even with no valid candidate yet. */
  onPreviewOpenChange?: (open: boolean) => void
}

type Point = { x: number; y: number }
type Extrusion = {
  element: ViewportElement
  start: Point
  guide: ReturnType<typeof extrusionGuide>
  axis?: ViewportAxis
  displacement?: MinePoint
}
type Candidate = { axis: ViewportAxis; cuts: number; max: number }
type GestureOverlays = {
  cut?: CutPreview
  extruded?: Outline
  selection: readonly ViewportElement[]
}

export function useMiningViewportGestures(
  canvas: HTMLCanvasElement,
  getCamera: () => Camera,
  draft: MiningViewportDraft,
  shape: MiningViewportShape | undefined
): GestureOverlays {
  const { scopeKey, draftId, mode, elementMode, brushActive, loopCutActive } = draft
  const geometry = shape?.geometry
  const shapeId = shape?.id
  const hasBoxPreview = !!draft.boxPreview
  const latest = useRef(draft)
  const surface = useRef(shape?.surface)
  const syncTool = useRef<((active: boolean) => void) | null>(null)
  const [selection, setSelection] = useState<ViewportElement[]>([])
  const [cut, setCut] = useState<CutPreview>()
  const [extruded, setExtruded] = useState<Outline>()
  useLayoutEffect(() => {
    latest.current = draft
    surface.current = shape?.surface
  })
  useLayoutEffect(() => {
    const container = canvas.parentElement
    if (!container) return
    const previous = {
      tabIndex: canvas.getAttribute('tabindex'),
      label: canvas.getAttribute('aria-label')
    }
    canvas.tabIndex = 0
    canvas.setAttribute('aria-label', 'Mining viewport')
    canvas.setAttribute('data-mining-canvas', '')
    const edit = mode === 'edit'
    const editable = edit && !!(draftId && shapeId && geometry) && !hasBoxPreview
    let elements: ViewportElement[] = []
    let cursor: Point | undefined
    let frame = 0
    let loop = false
    let cuts = 1
    let candidate: Candidate | undefined
    let extrusion: Extrusion | undefined
    let preview: Outline | undefined
    let previewOpen = false
    let suppressContextMenu = false
    let status = ''

    const report = (message: string): void => {
      if (message === status) return
      status = message
      latest.current.onStatusChange?.(message)
    }
    const select = (next: ViewportElement[]): void => {
      elements = next
      setSelection(next)
    }
    const projection = (): MiningProjection =>
      createMiningProjection(getCamera(), canvas.getBoundingClientRect())
    const position = (event: MouseEvent): Point => {
      const bounds = canvas.getBoundingClientRect()
      return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
    }
    const stop = (event: Event): void => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const setPreviewOpen = (open: boolean): void => {
      if (previewOpen === open) return
      previewOpen = open
      latest.current.onPreviewOpenChange?.(open)
    }
    const reset = (): void => {
      loop = false
      extrusion = undefined
      preview = undefined
      candidate = undefined
      cuts = 1
      canvas.removeAttribute('data-mining-gesture')
      setCut(undefined)
      setExtruded(undefined)
      setPreviewOpen(false)
      report('')
    }
    const cancel = (): void => {
      const wasLoop = loop
      reset()
      if (wasLoop) latest.current.onLoopCutChange(false)
    }
    const updateCut = (): Candidate | undefined => {
      if (!loop || !geometry || !surface.current) return undefined
      const edge = cursor && pickMiningElement(surface.current, projection(), cursor, 'edge')
      const axis =
        edge?.kind === 'edge' ? cutEdgeAxis(surface.current.mesh, edge.vertices) : undefined
      const state = latest.current
      const max = axis ? state.cutLimit(geometry, axis, state.shapes.length) : 0
      if (!axis || max < 1) {
        if (candidate) setCut(undefined)
        candidate = undefined
        report(
          axis
            ? `No cut available on ${axis.toUpperCase()} for this box.`
            : 'Aim at a visible box edge.'
        )
        return undefined
      }
      cuts = Math.min(cuts, max)
      if (candidate?.axis !== axis || candidate.cuts !== cuts || candidate.max !== max) {
        const slabs = state.previewCut(geometry, axis, cuts, state.shapes.length)
        setCut(slabs.length ? { axis, slabs } : undefined)
        candidate = slabs.length ? { axis, cuts, max } : undefined
      }
      report(
        candidate
          ? `${cuts} ${axis.toUpperCase()} ${cuts === 1 ? 'cut' : 'cuts'} · Wheel changes count · Click to apply`
          : 'No cut available.'
      )
      return candidate
    }
    const updateExtrusion = (): void => {
      if (!extrusion || !geometry || !cursor) return
      const { x, y } = cursor
      const displacement = snappedExtrusion(
        projection(),
        extrusion.guide,
        { x: x - extrusion.start.x, y: y - extrusion.start.y },
        extrusion.axis
      )
      const previous = extrusion.displacement
      if (previous && viewportAxes.every((axis) => displacement[axis] === previous[axis])) return
      extrusion.displacement = displacement
      const moved = viewportAxes.some((axis) => displacement[axis] !== 0)
      preview = moved
        ? latest.current.previewExtrusion(geometry, extrusion.element, displacement)
        : undefined
      setExtruded(preview)
      report(
        preview
          ? `Grid move: ${displacement.x}, ${displacement.y}, ${displacement.z} · Click to apply`
          : moved
            ? 'This element cannot be moved there.'
            : 'Move to extrude · X/Y/Z locks axis'
      )
    }
    const update = (): void => {
      frame = 0
      if (loop) updateCut()
      else if (extrusion) updateExtrusion()
    }
    const schedule = (): void => {
      if (!frame && (loop || extrusion)) frame = requestAnimationFrame(update)
    }
    const startCut = (): boolean => {
      let message = ''
      if (hasBoxPreview) message = 'Finish resizing before cutting.'
      else if (!editable) message = 'Select a box to cut.'
      else if (geometry.kind !== 'box') message = 'Loop Cut is available for boxes only.'
      else if (
        !viewportAxes.some((axis) =>
          latest.current.cutLimit(geometry, axis, latest.current.shapes.length)
        )
      )
        message = 'Loop Cut needs a multi-block axis and room for another shape.'
      if (message) {
        report(message)
        return false
      }
      reset()
      loop = true
      setPreviewOpen(true)
      canvas.setAttribute('data-mining-gesture', 'cut')
      canvas.focus({ preventScroll: true })
      updateCut()
      return true
    }
    syncTool.current = (active) => {
      if (active === loop) return
      if (active && edit) {
        if (!startCut()) latest.current.onLoopCutChange(false)
      } else if (loop) reset()
    }
    const commit = (command: MiningViewportEdit): void => {
      cancel()
      const message = latest.current.onEdit(command)
      if (message) report(message)
      else select([])
    }
    const down = (event: PointerEvent): void => {
      if (event.target !== canvas || !event.isPrimary) return
      if (event.button === 2) {
        suppressContextMenu = loop || !!extrusion
        if (suppressContextMenu) {
          stop(event)
          cancel()
        }
        return
      }
      if (event.button !== 0 || event.buttons & 4) return
      canvas.focus({ preventScroll: true })
      cursor = position(event)
      if (!editable || !surface.current) return
      if (loop) {
        stop(event)
        const target = updateCut()
        if (target) commit({ kind: 'loop-cut', shapeId, axis: target.axis, cuts: target.cuts })
      } else if (extrusion) {
        stop(event)
        updateExtrusion()
        const { element, displacement } = extrusion
        if (preview && displacement) commit({ kind: 'extrude', shapeId, element, displacement })
      } else if (!brushActive) {
        stop(event)
        const picked = pickMiningElement(surface.current, projection(), cursor, elementMode)
        if (event.shiftKey && picked?.kind === 'vertex') {
          const selected = elements.findIndex(
            (item) => item.kind === 'vertex' && item.index === picked.index
          )
          select(
            selected < 0 ? [...elements, picked] : elements.filter((_, index) => index !== selected)
          )
        } else select(picked ? [picked] : [])
        report(picked ? 'E to extrude · F fills ordered vertices' : '')
      }
    }
    const move = (event: PointerEvent): void => {
      if (event.target !== canvas) return
      if (event.buttons & 2 && (loop || extrusion)) {
        stop(event)
        suppressContextMenu = true
        cancel()
        return
      }
      cursor = position(event)
      schedule()
    }
    const leave = (): void => {
      cursor = undefined
      if (loop) updateCut()
    }
    const wheel = (event: WheelEvent): void => {
      if (event.target !== canvas || !loop) return
      cursor = position(event)
      const target = updateCut()
      if (!target) return
      stop(event)
      cuts = Math.max(1, Math.min(target.max, target.cuts - Math.sign(event.deltaY)))
      updateCut()
    }
    const contextMenu = (event: MouseEvent): void => {
      if (event.target !== canvas || (!suppressContextMenu && !loop && !extrusion)) return
      suppressContextMenu = false
      stop(event)
      cancel()
    }
    const keydown = (event: KeyboardEvent): void => {
      if (event.target !== canvas || document.activeElement !== canvas || event.isComposing) return
      const key = event.key.toLowerCase()
      if (key === 'tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        stop(event)
        if (!event.repeat) {
          cancel()
          latest.current.onModeChange(edit ? 'object' : 'edit')
        }
        return
      }
      if (!edit) return
      if (key === 'r' && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        stop(event)
        if (!event.repeat && !loop && startCut()) latest.current.onLoopCutChange(true)
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      if (key === 'escape' && (loop || extrusion || elements.length)) {
        stop(event)
        if (loop || extrusion) cancel()
        else {
          select([])
          report('')
        }
        return
      }
      if (!editable || loop || !surface.current || brushActive) return
      if (extrusion) {
        if (key === 'x' || key === 'y' || key === 'z') {
          stop(event)
          extrusion.axis = key
          extrusion.displacement = undefined
          updateExtrusion()
        }
        return
      }
      if (key === 'e' && elements.length === 1) {
        stop(event)
        const element = elements[0]
        const guide = extrusionGuide(surface.current, element)
        const camera = projection()
        const start = cursor ?? camera.screen(camera.clip(guide.center))
        extrusion = { element, start, guide }
        setPreviewOpen(true)
        canvas.setAttribute('data-mining-gesture', 'extrude')
        report('Move to extrude · X/Y/Z locks axis')
      } else if (key === 'f' && elementMode === 'vertex' && elements.length >= 3) {
        stop(event)
        const vertices = elements.flatMap((item) => (item.kind === 'vertex' ? [item.index] : []))
        commit({ kind: 'fill', shapeId, vertices })
      } else if ((key === 'delete' || key === 'backspace') && elements.length === 1) {
        const element = elements[0]
        const mesh = surface.current.mesh
        if (
          element.kind === 'vertex' &&
          mesh.wires?.some((edge) => edge.includes(element.index)) &&
          !mesh.faces.some((face) => face.vertices.includes(element.index))
        ) {
          stop(event)
          commit({ kind: 'remove-wire-tip', shapeId, vertex: element.index })
        }
      }
    }
    const loseFocus = (): void => {
      if (loop || extrusion) cancel()
    }
    select([])
    reset()
    container.addEventListener('pointerdown', down, true)
    container.addEventListener('pointermove', move, true)
    container.addEventListener('wheel', wheel, { capture: true, passive: false })
    container.addEventListener('contextmenu', contextMenu, true)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('pointercancel', loseFocus)
    canvas.addEventListener('keydown', keydown, true)
    canvas.addEventListener('blur', loseFocus)
    window.addEventListener('blur', loseFocus)
    return () => {
      cancelAnimationFrame(frame)
      syncTool.current = null
      if (loop) latest.current.onLoopCutChange(false)
      setPreviewOpen(false)
      canvas.removeAttribute('data-mining-gesture')
      canvas.removeAttribute('data-mining-canvas')
      if (previous.tabIndex === null) canvas.removeAttribute('tabindex')
      else canvas.setAttribute('tabindex', previous.tabIndex)
      if (previous.label === null) canvas.removeAttribute('aria-label')
      else canvas.setAttribute('aria-label', previous.label)
      if (status) latest.current.onStatusChange?.('')
      container.removeEventListener('pointerdown', down, true)
      container.removeEventListener('pointermove', move, true)
      container.removeEventListener('wheel', wheel, true)
      container.removeEventListener('contextmenu', contextMenu, true)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('pointercancel', loseFocus)
      canvas.removeEventListener('keydown', keydown, true)
      canvas.removeEventListener('blur', loseFocus)
      window.removeEventListener('blur', loseFocus)
    }
  }, [
    brushActive,
    canvas,
    draftId,
    elementMode,
    geometry,
    getCamera,
    hasBoxPreview,
    mode,
    scopeKey,
    shapeId
  ])
  useLayoutEffect(() => {
    syncTool.current?.(loopCutActive)
  }, [loopCutActive])
  return { cut, extruded, selection }
}
