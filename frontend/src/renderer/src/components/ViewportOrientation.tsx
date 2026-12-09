import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import type { CompassDirection } from '../lib/compass'
import { ViewportCompass } from './ViewportCompass'
import { ViewportIconMenu } from './ViewportIconMenu'
import type { ExplorationToolbarRefs } from './ViewportIconMenu'
import { ViewportClock } from './ViewportClock'
import { ViewportAppearanceMenu } from './ViewportAppearanceMenu'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { numpadView } from '../lib/compass'
import type { CameraNavigationRequest } from '../lib/cameraNavigation'
import { numpadNavigation } from '../lib/cameraNavigation'
import type { ViewportTool } from '../lib/chunkSelection'
import { keybindActions, matchesKeybind } from '../lib/keybinds'
import { MiningDisplayControl } from './MiningViewportControls'
import type { MiningViewportControls } from './MiningViewportControls'

/** Keep orientation controls inside the map even when the log/sidebar panes grow. */
export function ViewportOrientation({
  compass,
  onView,
  xyz,
  computers = [],
  status = 'connecting',
  onSelectTurtle,
  onGameTimeChange,
  active = true,
  onNavigate,
  frameHovered,
  orthographic = false,
  flying = false,
  onFlyToggle,
  tool = 'cursor',
  onToolChange,
  onAddCube,
  mining,
  viewDropdowns,
  explorationToolbar,
  quickBlockTools,
  onManualControl,
  manualActive,
  manualDisabled
}: {
  compass: RefObject<SVGSVGElement | null>
  onView: (direction: CompassDirection, toggleOpposite?: boolean) => void
  xyz: boolean
  computers?: ComputerData[]
  status?: StreamStatus
  onSelectTurtle?: (computer: ComputerData) => void
  onGameTimeChange?: (hours: number | null) => void
  active?: boolean
  onNavigate?: (request: CameraNavigationRequest) => void
  frameHovered?: RefObject<(() => boolean) | null>
  orthographic?: boolean
  flying?: boolean
  onFlyToggle?: () => void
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
  const container = useRef<HTMLDivElement>(null)
  const clockRow = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const miningControls = active && !manualActive ? mining : undefined
  useEffect(() => {
    if (!active) return
    const changeView = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return
      const action = keybindActions.find(
        (action) => action.id.startsWith('camera.') && matchesKeybind(action.id, event)
      )
      if (!action) return
      const binding = action.default
      const source = {
        code: binding.code,
        ctrlKey: binding.ctrl,
        altKey: binding.alt,
        shiftKey: binding.shift,
        metaKey: binding.meta
      }
      const direction = numpadView(source)
      const command = numpadNavigation(source)
      if (
        (!direction && (!command || !onNavigate)) ||
        document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')
      )
        return
      if (event.repeat && (!command || !['orbit', 'pan', 'zoom'].includes(command.type))) return
      const editable =
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'
      if (
        (event.target instanceof Element && event.target.closest(editable)) ||
        document.activeElement?.closest(editable)
      )
        return
      event.preventDefault()
      if (command?.type === 'frame' && command.selected && frameHovered?.current?.()) return
      if (onNavigate) {
        onNavigate({ type: 'begin' })
        onNavigate(direction ? { type: 'axis', direction } : command!)
      } else if (direction) onView(direction, false)
    }
    window.addEventListener('keydown', changeView)
    return () => window.removeEventListener('keydown', changeView)
  }, [active, onView, onNavigate, frameHovered])
  useLayoutEffect(() => {
    const parent = container.current!.parentElement!
    const measure = (): void => {
      const style = getComputedStyle(parent)
      const footer = parseFloat(style.getPropertyValue('--world-footer-height')) || 26
      const gizmo = parseFloat(style.getPropertyValue('--viewport-gizmo-size')) || 86
      const clockWidth = clockRow.current?.offsetWidth ?? 84
      // Four 32px buttons, gaps, padding and border make a 150px strip.
      setScale(
        Math.max(
          0,
          Math.min(
            1,
            (parent.clientHeight - footer - 20) / (gizmo + 8 + 150),
            (parent.clientWidth - 20) / (gizmo + 10 + clockWidth)
          )
        )
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    if (clockRow.current) observer.observe(clockRow.current)
    measure()
    return () => observer.disconnect()
  }, [])
  return (
    <>
      <div
        className="viewport-orientation"
        ref={container}
        style={{ transform: `scale(${scale})` }}
      >
        <div className="viewport-clock-row" ref={clockRow}>
          <ViewportAppearanceMenu />
          {miningControls && (miningControls.mode === 'mining' || miningControls.hasSelection) && (
            <MiningDisplayControl {...miningControls} />
          )}
          <ViewportClock
            computers={computers}
            status={status}
            onSelectTurtle={onSelectTurtle}
            onGameTimeChange={onGameTimeChange}
          />
        </div>
        <ViewportCompass compass={compass} onView={onView} xyz={xyz} />
        <ViewportIconMenu
          onNavigate={active ? onNavigate : undefined}
          orthographic={orthographic}
          flying={flying}
          onFlyToggle={active ? onFlyToggle : undefined}
        />
      </div>
      <ViewportIconMenu
        placement="left"
        onAddCube={onAddCube}
        mining={miningControls}
        viewDropdowns={viewDropdowns}
        explorationToolbar={explorationToolbar}
        quickBlockTools={quickBlockTools}
        onManualControl={onManualControl}
        manualActive={manualActive}
        manualDisabled={manualDisabled}
        tool={tool}
        onToolChange={active ? onToolChange : undefined}
      />
    </>
  )
}
