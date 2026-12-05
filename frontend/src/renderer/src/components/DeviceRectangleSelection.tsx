import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { useThree } from '@react-three/fiber'
import type { ComputerData } from '../lib/worldState'
import {
  mergeRectangleSelection,
  rectangleDeviceIds,
  selectionRectangle
} from '../lib/rectangleSelection'

/** Mouse/pen box selection; touch and middle-button camera navigation retain their bindings. */
export function DeviceRectangleSelection({
  enabled,
  computers,
  selectedIds,
  onSelect,
  rectangle
}: {
  enabled: boolean
  computers: ComputerData[]
  selectedIds: number[]
  onSelect: (ids: number[]) => void
  rectangle: RefObject<HTMLDivElement | null>
}): null {
  const canvas = useThree((state) => state.gl.domElement)
  const get = useThree((state) => state.get)
  const latest = useRef({ computers, selectedIds })
  latest.current = { computers, selectedIds }
  useEffect(() => {
    const overlay = rectangle.current
    if (overlay) overlay.hidden = true
    if (!enabled) return
    let stroke: {
      id: number
      x: number
      y: number
      active: boolean
      additive: boolean
      selected: number[]
    } | null = null
    let suppressClick = false
    const finish = (): void => {
      const previous = stroke
      stroke = null
      if (previous?.active) suppressClick = true
      if (overlay) overlay.hidden = true
      if (previous && canvas.hasPointerCapture(previous.id))
        canvas.releasePointerCapture(previous.id)
    }
    const down = (event: PointerEvent): void => {
      if (event.button !== 0 || event.buttons !== 1) {
        finish()
        return
      }
      if (event.target !== canvas || event.pointerType === 'touch') return
      finish()
      suppressClick = false
      stroke = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        active: false,
        additive: event.shiftKey,
        selected: [...latest.current.selectedIds]
      }
    }
    const move = (event: PointerEvent): void => {
      if (!stroke || event.pointerId !== stroke.id) return
      if (event.buttons !== 1) {
        finish()
        return
      }
      if (!stroke.active && Math.hypot(event.clientX - stroke.x, event.clientY - stroke.y) < 5)
        return
      if (!stroke.active) {
        stroke.active = true
        canvas.setPointerCapture(event.pointerId)
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      const area = selectionRectangle(
        stroke,
        { x: event.clientX, y: event.clientY },
        canvas.getBoundingClientRect()
      )
      if (overlay) {
        const parent = overlay.parentElement!.getBoundingClientRect()
        overlay.hidden = false
        overlay.style.transform = `translate(${area.left - parent.left}px, ${area.top - parent.top}px)`
        overlay.style.width = `${area.right - area.left}px`
        overlay.style.height = `${area.bottom - area.top}px`
      }
    }
    const up = (event: PointerEvent): void => {
      if (!stroke || event.pointerId !== stroke.id || event.button !== 0) return
      if (stroke.active) {
        event.preventDefault()
        event.stopImmediatePropagation()
        const bounds = canvas.getBoundingClientRect()
        const area = selectionRectangle(stroke, { x: event.clientX, y: event.clientY }, bounds)
        const hits = rectangleDeviceIds(latest.current.computers, get().camera, bounds, area)
        onSelect(mergeRectangleSelection(stroke.selected, hits, stroke.additive))
      }
      finish()
    }
    const click = (event: MouseEvent): void => {
      if (!suppressClick || event.target !== canvas) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const key = (event: KeyboardEvent): void => {
      if (stroke && event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        finish()
      }
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', finish, true)
    window.addEventListener('blur', finish)
    window.addEventListener('keydown', key, true)
    window.addEventListener('click', click, true)
    window.addEventListener('dblclick', click, true)
    canvas.addEventListener('lostpointercapture', finish)
    return () => {
      finish()
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', finish, true)
      window.removeEventListener('blur', finish)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('click', click, true)
      window.removeEventListener('dblclick', click, true)
      canvas.removeEventListener('lostpointercapture', finish)
    }
  }, [enabled, canvas, get, onSelect, rectangle])
  return null
}
