import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { BoxGeometry, Matrix4, Vector2, Vector3 } from 'three'
import type { LineSegments } from 'three'
import type { BlockData } from './BlockData'
import type { ComputerData } from '../lib/worldState'
import { createBlockPicker, easeBlockOutline } from '../lib/blockPicking'
import { VIEW_DISTANCE } from './WorldGrid'

export function BlockHover({
  blocks,
  computers,
  tooltip,
  onFocus,
  active = true
}: {
  blocks: BlockData[]
  computers: ComputerData[]
  tooltip: RefObject<HTMLDivElement | null>
  active?: boolean
  onFocus?: (block: BlockData) => void
}): React.JSX.Element {
  const canvas = useThree((state) => state.gl.domElement)
  const get = useThree((state) => state.get)
  const outline = useRef<LineSegments>(null)
  const pointer = useRef({ inside: false, dragging: false, x: 0, y: 0, dirty: true })
  const elapsed = useRef(0)
  const lastCamera = useMemo(() => new Matrix4(), [])
  const normalized = useMemo(() => new Vector2(), [])
  const targetPosition = useMemo(() => new Vector3(), [])
  const pick = useMemo(() => createBlockPicker(VIEW_DISTANCE), [])
  const box = useMemo(() => new BoxGeometry(1.004, 1.004, 1.004), [])

  useEffect(() => () => box.dispose(), [box])
  useEffect(() => {
    if (!active || !onFocus) return
    const focus = (event: MouseEvent): void => {
      if (event.button !== 0) return
      const bounds = canvas.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      normalized.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        -((event.clientY - bounds.top) / bounds.height) * 2 + 1
      )
      const { scene, camera } = get()
      const block = pick(scene, camera, normalized)
      if (!block) return
      event.preventDefault()
      event.stopImmediatePropagation()
      onFocus(block)
    }
    canvas.addEventListener('dblclick', focus, true)
    return () => canvas.removeEventListener('dblclick', focus, true)
  }, [active, canvas, get, normalized, onFocus, pick])
  useEffect(() => {
    pointer.current.dirty = true
  }, [blocks, computers])
  useEffect(() => {
    const hide = () => {
      if (outline.current) outline.current.visible = false
      if (tooltip.current) tooltip.current.hidden = true
    }
    if (!active) {
      pointer.current.inside = false
      hide()
      return
    }
    const move = (event: PointerEvent) => {
      const state = pointer.current
      state.x = event.clientX
      state.y = event.clientY
      state.inside = event.pointerType !== 'touch'
      state.dragging = event.buttons !== 0
      state.dirty = true
      if (!state.inside || state.dragging) hide()
    }
    const leave = () => {
      pointer.current.inside = false
      hide()
    }
    const track = (event: PointerEvent) => {
      if (event.target === canvas) move(event)
      else leave()
    }
    canvas.addEventListener('pointerenter', move)
    // Observe before captured navigation consumes the canvas event.
    window.addEventListener('pointermove', track, true)
    window.addEventListener('pointerdown', track, true)
    window.addEventListener('pointerup', track, true)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('pointercancel', leave)
    return () => {
      canvas.removeEventListener('pointerenter', move)
      window.removeEventListener('pointermove', track, true)
      window.removeEventListener('pointerdown', track, true)
      window.removeEventListener('pointerup', track, true)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('pointercancel', leave)
      hide()
    }
  }, [canvas, tooltip, active])

  useFrame((_, delta) => {
    if (outline.current?.visible) {
      // Frame-rate-independent easing, with no overshoot into neighboring blocks.
      easeBlockOutline(outline.current.position, targetPosition, delta)
    }
  })

  useFrame(({ scene, camera }, delta) => {
    elapsed.current += delta
    const state = pointer.current
    const label = tooltip.current
    const edges = outline.current
    if (!state.inside || state.dragging || !label || !edges || elapsed.current < 1 / 30) return
    camera.updateMatrixWorld()
    if (!state.dirty && lastCamera.equals(camera.matrixWorld) && elapsed.current < 0.25) return
    elapsed.current = 0
    state.dirty = false
    lastCamera.copy(camera.matrixWorld)
    const bounds = canvas.getBoundingClientRect()
    const x = state.x - bounds.left
    const y = state.y - bounds.top
    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) {
      edges.visible = false
      label.hidden = true
      return
    }
    normalized.set((x / bounds.width) * 2 - 1, -(y / bounds.height) * 2 + 1)
    const block = pick(scene, camera, normalized)
    const alreadyVisible = edges.visible
    edges.visible = !!block
    label.hidden = !block
    if (!block) return
    targetPosition.set(block.x, block.y, block.z)
    if (!alreadyVisible) edges.position.copy(targetPosition)
    const properties = Object.entries(block.state ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, value]) => `${name}=${value}`)
    const text = properties.length ? `${block.name}\n${properties.join(' · ')}` : block.name
    if (label.textContent !== text) label.textContent = text
    const left = Math.max(8, Math.min(x + 14, bounds.width - label.offsetWidth - 8))
    const top = Math.max(
      8,
      y + 14 + label.offsetHeight > bounds.height - 8 ? y - label.offsetHeight - 14 : y + 14
    )
    label.style.transform = `translate(${left}px, ${top}px)`
    label.dataset.block = `${block.x},${block.y},${block.z}`
  })

  return (
    <lineSegments ref={outline} visible={false} renderOrder={1} raycast={() => null}>
      <edgesGeometry args={[box]} />
      <lineBasicMaterial color="#ffffff" depthWrite={false} toneMapped={false} />
    </lineSegments>
  )
}
