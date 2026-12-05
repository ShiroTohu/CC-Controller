import { useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { useThree } from '@react-three/fiber'
import { Box3, Vector2 } from 'three'
import { createViewportPicker } from '../lib/blockPicking'
import { miningShapeBounds } from '../lib/miningGeometry'
import {
  createMiningProjection,
  gridToWorld,
  pickMiningRegion,
  pickMiningShape
} from '../lib/miningViewport'
import type { ViewportRun } from '../lib/miningViewport'
import type { MiningViewportDraft } from './MiningViewport'
import type { BlockData } from './BlockData'
import { VIEW_DISTANCE } from './WorldGrid'

type FocusOptions = Pick<
  MiningViewportDraft,
  'shapes' | 'mode' | 'elementMode' | 'activeShapeId' | 'draftId'
> & {
  busy: boolean
  regions: readonly (readonly ViewportRun[])[]
  onBlock: (block: BlockData) => void
  onTurtle: (id: number) => void
  onBounds: (bounds: Box3) => void
}

/** Resolve the current pointer target on demand so camera or scene changes cannot leave a stale hit. */
export function ViewportHoverFocus({
  enabled,
  frameHovered,
  ...options
}: FocusOptions & {
  enabled: boolean
  frameHovered: RefObject<(() => boolean) | null>
}): null {
  const canvas = useThree((state) => state.gl.domElement)
  const get = useThree((state) => state.get)
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  })
  useLayoutEffect(() => {
    if (!enabled) return
    const pick = createViewportPicker(VIEW_DISTANCE)
    const normalized = new Vector2()
    let pointer: PointerEvent | undefined

    const frameAt = (clientX: number, clientY: number): boolean => {
      const state = latest.current
      if (state.busy || canvas.hasAttribute('data-mining-gesture')) return false
      const element = document.elementFromPoint(clientX, clientY)
      if (element !== canvas) {
        const label = element?.closest<HTMLButtonElement>('.turtle-label[data-turtle-id]:enabled')
        if (!label || !canvas.closest('.viewport-scene')?.contains(label)) return false
        state.onTurtle(Number(label.dataset.turtleId))
        return true
      }
      const bounds = canvas.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return false
      const point = { x: clientX - bounds.left, y: clientY - bounds.top }
      normalized.set((point.x / bounds.width) * 2 - 1, 1 - (point.y / bounds.height) * 2)
      const { scene, camera } = get()
      const projection = createMiningProjection(camera, bounds)
      const preferred = state.shapes.find(
        ({ id, draftId }) => id === state.activeShapeId && draftId === state.draftId
      )
      const shape = pickMiningShape(state.shapes, projection, point, preferred)
      const region = pickMiningRegion(state.regions, projection, point)
      const worldHit = pick(scene, camera, normalized)
      const miningDistance = Math.min(shape?.distance ?? Infinity, region?.distance ?? Infinity)
      if (
        worldHit?.kind === 'turtle' &&
        worldHit.id !== undefined &&
        (miningDistance === Infinity ||
          (state.mode === 'object' && worldHit.distance < miningDistance))
      ) {
        state.onTurtle(worldHit.id)
        return true
      }
      if (shape && (!region || shape.distance <= region.distance)) {
        if (state.elementMode !== 'cube') return false
        const shapeBounds = miningShapeBounds(shape.shape.geometry)
        if (!shapeBounds) return false
        state.onBounds(new Box3(gridToWorld(shapeBounds.lower), gridToWorld(shapeBounds.upper)))
        return true
      }
      if (region) {
        if (state.mode === 'mining' && state.elementMode !== 'cube') return false
        state.onBounds(region.bounds)
        return true
      }
      if (worldHit?.kind !== 'block') return false
      state.onBlock(worldHit.block)
      return true
    }

    const track = (event: PointerEvent): void => {
      pointer = event.pointerType === 'touch' || event.buttons ? undefined : event
    }
    const clear = (): void => {
      pointer = undefined
    }
    const leave = (event: PointerEvent): void => {
      if (!event.relatedTarget) clear()
    }
    const doubleClick = (event: MouseEvent): void => {
      if (event.button !== 0 || !frameAt(event.clientX, event.clientY)) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    frameHovered.current = () => !!pointer && frameAt(pointer.clientX, pointer.clientY)
    canvas.addEventListener('dblclick', doubleClick, true)
    for (const type of ['pointerover', 'pointermove', 'pointerdown', 'pointerup'] as const)
      window.addEventListener(type, track, true)
    window.addEventListener('pointerout', leave, true)
    window.addEventListener('pointercancel', clear, true)
    window.addEventListener('blur', clear)
    return () => {
      frameHovered.current = null
      canvas.removeEventListener('dblclick', doubleClick, true)
      for (const type of ['pointerover', 'pointermove', 'pointerdown', 'pointerup'] as const)
        window.removeEventListener(type, track, true)
      window.removeEventListener('pointerout', leave, true)
      window.removeEventListener('pointercancel', clear, true)
      window.removeEventListener('blur', clear)
    }
  }, [canvas, enabled, frameHovered, get])
  return null
}
