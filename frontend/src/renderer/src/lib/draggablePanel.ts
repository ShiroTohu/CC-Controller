/** Drag only the supplied header, preserving its normal click behaviour. */
export function draggablePanel(panel: HTMLElement, header: HTMLElement): () => void {
  let drag: { id: number; x: number; y: number; left: number; top: number } | null = null
  let moved = false
  let positioned = false
  let suppressClick = false
  const position = (left: number, top: number): void => {
    panel.style.position = 'fixed'
    panel.style.left = `${Math.max(0, Math.min(left, window.innerWidth - panel.offsetWidth))}px`
    panel.style.top = `${Math.max(0, Math.min(top, window.innerHeight - header.offsetHeight))}px`
    positioned = true
  }
  const down = (event: PointerEvent): void => {
    if (event.button !== 0 || !event.isPrimary || drag) return
    const rect = panel.getBoundingClientRect()
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: rect.left,
      top: rect.top
    }
    moved = false
    suppressClick = false
    header.setPointerCapture(event.pointerId)
  }
  const move = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.id) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!moved && Math.hypot(dx, dy) < 4) return
    moved = true
    position(drag.left + dx, drag.top + dy)
    event.preventDefault()
  }
  const end = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.id) return
    suppressClick = moved
    drag = null
    if (header.hasPointerCapture(event.pointerId)) header.releasePointerCapture(event.pointerId)
  }
  const click = (event: MouseEvent): void => {
    if (!suppressClick || event.detail === 0) return
    suppressClick = false
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const resize = (): void => {
    if (!positioned) return
    const rect = panel.getBoundingClientRect()
    position(rect.left, rect.top)
  }
  header.classList.add('settings-drag-handle')
  header.addEventListener('pointerdown', down)
  header.addEventListener('pointermove', move)
  header.addEventListener('pointerup', end)
  header.addEventListener('pointercancel', end)
  header.addEventListener('lostpointercapture', end)
  header.addEventListener('click', click, true)
  window.addEventListener('resize', resize)
  return () => {
    if (drag && header.hasPointerCapture(drag.id)) header.releasePointerCapture(drag.id)
    header.classList.remove('settings-drag-handle')
    header.removeEventListener('pointerdown', down)
    header.removeEventListener('pointermove', move)
    header.removeEventListener('pointerup', end)
    header.removeEventListener('pointercancel', end)
    header.removeEventListener('lostpointercapture', end)
    header.removeEventListener('click', click, true)
    window.removeEventListener('resize', resize)
  }
}
