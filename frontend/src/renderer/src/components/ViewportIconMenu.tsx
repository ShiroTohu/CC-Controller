import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, Ref } from 'react'
import {
  IconPointer2,
  IconZoomIn,
  IconArrowsMove,
  IconPerspective,
  IconCompass,
  IconDeviceGamepad3,
  IconMaximize,
  IconMinimize,
  IconRouteSquare2
} from '@tabler/icons-react'
import type { CameraNavigationRequest } from '../lib/cameraNavigation'
import type { ViewportTool } from '../lib/chunkSelection'
import { bindingLabel, getBinding } from '../lib/keybinds'
import { useKeybinds } from '../hooks/useKeybinds'
import { MiningChunkActions, MiningEditTools, MiningElementControl } from './MiningViewportControls'
import type { MiningViewportControls } from './MiningViewportControls'

export type ExplorationToolbarRefs = {
  elements: Ref<HTMLDivElement>
  tools: Ref<HTMLDivElement>
}

/** Camera navigation on the right; reserved editing tools on the left. */
export function ViewportIconMenu({
  placement = 'gizmo',
  onNavigate,
  orthographic = false,
  flying = false,
  onFlyToggle,
  fullscreen = false,
  onFullscreenToggle,
  tool = 'cursor',
  onToolChange,
  onAddCube,
  mining,
  viewDropdowns,
  explorationToolbar,
  quickBlockTools,
  onManualControl,
  manualActive = false,
  manualDisabled = false
}: {
  placement?: 'gizmo' | 'left'
  onNavigate?: (request: CameraNavigationRequest) => void
  orthographic?: boolean
  flying?: boolean
  onFlyToggle?: () => void
  fullscreen?: boolean
  onFullscreenToggle?: () => void
  tool?: ViewportTool
  onToolChange?: (tool: ViewportTool) => void
  onAddCube?: () => void
  mining?: MiningViewportControls
  viewDropdowns?: ReactNode
  explorationToolbar?: ExplorationToolbarRefs
  quickBlockTools?: ReactNode
  onManualControl?: () => void
  manualActive?: boolean
  manualDisabled?: boolean
}): React.JSX.Element {
  const [focused, setFocused] = useState(0)
  useKeybinds()
  const root = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const drag = useRef<{
    pointerId: number
    index: number
    x: number
    y: number
    button: HTMLButtonElement
  } | null>(null)
  const finishDrag = useCallback(() => {
    const current = drag.current
    drag.current = null
    if (current?.button.hasPointerCapture(current.pointerId))
      current.button.releasePointerCapture(current.pointerId)
  }, [])
  const enabled = placement === 'gizmo' && !!onNavigate
  const miningControls = placement === 'left' && !manualActive ? mining : undefined
  useEffect(() => {
    if (!enabled) finishDrag()
    window.addEventListener('blur', finishDrag)
    return () => {
      finishDrag()
      window.removeEventListener('blur', finishDrag)
    }
  }, [enabled, finishDrag])
  const tools =
    placement === 'left'
      ? [{ label: 'Cursor', icon: IconPointer2 }]
      : [
          { label: 'Zoom', icon: IconZoomIn },
          { label: 'Pan', icon: IconArrowsMove },
          { label: 'Orthographic view', icon: IconPerspective },
          { label: 'Fly camera', icon: IconCompass }
        ]
  const fullscreenLabel = fullscreen ? 'Exit viewport fullscreen' : 'Fullscreen viewport'
  const FullscreenIcon = fullscreen ? IconMinimize : IconMaximize
  const fullscreenIndex = tools.length
  const focusedIndex =
    (focused === 3 && !onFlyToggle) || (focused === fullscreenIndex && !onFullscreenToggle)
      ? 0
      : focused
  useLayoutEffect(() => {
    if (placement !== 'left') return
    const element = root.current!
    const parent = element.parentElement!
    const measure = (): void => {
      const style = getComputedStyle(parent)
      const footer = parseFloat(style.getPropertyValue('--world-footer-height') || '26')
      setScale(
        Math.max(
          0,
          Math.min(
            1,
            (parent.clientHeight - footer - 20) / element.offsetHeight,
            (parent.clientWidth - 20) / element.offsetWidth
          )
        )
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [placement])
  return (
    <div
      className={`viewport-icon-menu${placement === 'left' ? ' viewport-icon-menu-left' : ''}`}
      ref={root}
      style={placement === 'left' ? { transform: `scale(${scale})` } : undefined}
      role="toolbar"
      aria-label={placement === 'left' ? 'Viewport tools' : 'Camera navigation'}
      aria-orientation="vertical"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.code.startsWith('Numpad')) return
        const buttons = Array.from(event.currentTarget.querySelectorAll('button')).filter(
          (button) => !button.disabled
        )
        const index = buttons.indexOf(event.target as HTMLButtonElement)
        if (index < 0) return
        const next =
          event.key === 'ArrowDown'
            ? (index + 1) % buttons.length
            : event.key === 'ArrowUp'
              ? (index + buttons.length - 1) % buttons.length
              : event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? buttons.length - 1
                  : null
        if (next === null) return
        event.preventDefault()
        event.stopPropagation()
        buttons[next].focus()
      }}
    >
      {placement === 'left' && viewDropdowns && (
        <div className="viewport-mode-row" role="group" aria-label="Viewport mode and selection">
          {viewDropdowns}
          {miningControls?.mode === 'mining' && <MiningElementControl {...miningControls} />}
          {explorationToolbar && (
            <div className="viewport-exploration-elements" ref={explorationToolbar.elements} />
          )}
        </div>
      )}
      {tools.map(({ label, icon: Icon }, index) => (
        <button
          key={index}
          type="button"
          aria-label={label}
          disabled={label === 'Fly camera' && !onFlyToggle}
          aria-disabled={placement === 'gizmo' && !enabled ? true : undefined}
          aria-pressed={
            placement === 'left'
              ? !explorationToolbar && !manualActive && tool === 'cursor'
              : index === 2
                ? orthographic
                : index === 3
                  ? flying
                  : undefined
          }
          data-navigation-tool={
            placement === 'gizmo' ? ['zoom', 'pan', 'projection', 'fly'][index] : undefined
          }
          title={
            placement === 'gizmo'
              ? [
                  'Drag up/down to zoom; Enter zooms in, Shift+Enter zooms out',
                  'Drag to pan; Shift+arrow keys pan',
                  orthographic ? 'Switch to perspective view' : 'Switch to orthographic view',
                  onFlyToggle
                    ? 'Fly camera — WASD to move, Space/Shift to rise or descend, click to look, Esc to exit'
                    : 'Use Cursor mode outside mining or manual turtle control to fly'
                ][index]
              : `Cursor (${bindingLabel(getBinding('tool.cursor'))}) — click to select; drag a rectangle; Shift-drag to add; double-click a block to focus`
          }
          tabIndex={focusedIndex === index ? 0 : -1}
          onFocus={() => setFocused(index)}
          onBlur={finishDrag}
          onPointerDown={(event) => {
            event.stopPropagation()
            if (!enabled || index >= 2 || event.button !== 0) return
            event.preventDefault()
            event.currentTarget.focus({ preventScroll: true })
            finishDrag()
            drag.current = {
              pointerId: event.pointerId,
              index,
              x: event.clientX,
              y: event.clientY,
              button: event.currentTarget
            }
            event.currentTarget.setPointerCapture(event.pointerId)
            onNavigate?.({ type: 'begin' })
          }}
          onPointerMove={(event) => {
            const current = drag.current
            if (!current || current.pointerId !== event.pointerId) return
            event.preventDefault()
            event.stopPropagation()
            const dx = event.clientX - current.x,
              dy = event.clientY - current.y
            current.x = event.clientX
            current.y = event.clientY
            onNavigate?.(current.index === 0 ? { type: 'zoom', dy } : { type: 'pan', dx, dy })
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          onClick={(event) => {
            if (placement === 'left') {
              onToolChange?.('cursor')
              return
            }
            if (!enabled) return
            if (index === 3) onFlyToggle?.()
            else if (index === 2) onNavigate?.({ type: 'projection' })
            else if (index === 0 && event.detail === 0) {
              onNavigate?.({ type: 'begin' })
              onNavigate?.({ type: 'zoom', dy: event.shiftKey ? 30 : -30 })
            }
          }}
          onKeyDown={(event) => {
            if (event.code.startsWith('Numpad')) return
            if (event.key === 'Escape' && drag.current) {
              event.preventDefault()
              event.stopPropagation()
              finishDrag()
              return
            }
            if (!enabled || index >= 2 || !event.shiftKey || !event.key.startsWith('Arrow')) return
            event.preventDefault()
            event.stopPropagation()
            onNavigate?.({ type: 'begin' })
            const dx = event.key === 'ArrowLeft' ? -20 : event.key === 'ArrowRight' ? 20 : 0
            const dy = event.key === 'ArrowUp' ? -20 : event.key === 'ArrowDown' ? 20 : 0
            onNavigate?.(index === 0 ? { type: 'zoom', dy } : { type: 'pan', dx, dy })
          }}
        >
          <Icon size={20} stroke={1.5} aria-hidden="true" focusable="false" />
        </button>
      ))}
      {placement === 'gizmo' && onFullscreenToggle && (
        <button
          type="button"
          className="viewport-fullscreen-toggle"
          tabIndex={focusedIndex === fullscreenIndex ? 0 : -1}
          aria-label={fullscreenLabel}
          title={fullscreenLabel}
          onClick={onFullscreenToggle}
          onFocus={() => setFocused(fullscreenIndex)}
        >
          <FullscreenIcon size={20} stroke={1.5} aria-hidden="true" focusable="false" />
        </button>
      )}
      {placement === 'left' &&
        (tool === 'mine' || miningControls?.hasSelection) &&
        !manualActive && <MiningEditTools controls={miningControls} legacyAddCube={onAddCube} />}
      {miningControls?.jobAction && (
        <div className="viewport-mining-action" ref={miningControls.jobAction} />
      )}
      {placement === 'left' && explorationToolbar && (
        <div className="viewport-exploration-tools" ref={explorationToolbar.tools} />
      )}
      {placement === 'left' && onManualControl && (
        <div className="viewport-turtle-tools" role="group" aria-label="Turtle tools">
          <button
            type="button"
            aria-label="Route"
            aria-pressed={tool === 'route' && !manualActive}
            title="Route — place waypoints; Enter confirms; routes continue after leaving this tool"
            disabled={!onToolChange}
            onClick={() => onToolChange?.('route')}
          >
            <IconRouteSquare2 size={28} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Manual control"
            title={
              manualActive
                ? 'Exit manual control — program stays stopped'
                : manualDisabled
                  ? 'Manual control needs an online turtle, control permission, and an updated controller'
                  : 'Manual control — W/S move, A/D turn, Space up, Shift down'
            }
            aria-pressed={manualActive}
            disabled={manualDisabled && !manualActive}
            onClick={onManualControl}
          >
            <IconDeviceGamepad3 size={28} aria-hidden="true" />
          </button>
          {quickBlockTools}
        </div>
      )}
      {miningControls && <MiningChunkActions {...miningControls} />}
    </div>
  )
}
