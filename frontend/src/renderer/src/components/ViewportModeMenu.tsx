import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  IconCheck,
  IconChevronDown,
  IconCube,
  IconCubePlus,
  IconEdit,
  IconPick,
  IconPointer2,
  IconRouteSquare2
} from '@tabler/icons-react'
import { DropdownSurface } from './DropdownSurface'
import { FullscreenViewportContext } from '../hooks/useViewportFullscreen'
import { MODE_LABELS, VIEWPORT_MODES, viewportModeShortcut } from '../lib/viewportMode'
import type { InteractionMode, JobMode } from '../lib/viewportMode'
import '../assets/viewport-modes.css'

const modeIcons = {
  object: IconPointer2,
  mining: IconPick,
  build: IconCube,
  pathfinding: IconRouteSquare2
}
const dropdownIcons = { ...modeIcons, object: IconCube, mining: IconEdit, build: IconCubePlus }
const wheelKeys: Record<string, InteractionMode | undefined> = {
  ArrowUp: 'object',
  ArrowRight: 'mining',
  ArrowDown: 'build',
  ArrowLeft: 'pathfinding',
  Home: 'object',
  End: 'pathfinding'
}
type ViewportModeProps = {
  interactionMode: InteractionMode
  onModeChange: (mode: InteractionMode) => boolean
  enabled: boolean
}

type Point = { x: number; y: number }
type WheelAim = { mode: InteractionMode; angle: number }

function aimAt(wheel: HTMLDivElement, x: number, y: number): WheelAim | null {
  const bounds = wheel.getBoundingClientRect()
  const dx = x - (bounds.left + bounds.width / 2)
  const dy = y - (bounds.top + bounds.height / 2)
  if (Math.hypot(dx, dy) < 8) return null
  const angle = Math.atan2(dy, dx) * (180 / Math.PI)
  const sector = Math.round((angle + 90) / 90)
  return { mode: VIEWPORT_MODES[(sector + VIEWPORT_MODES.length) % VIEWPORT_MODES.length], angle }
}

export function ViewportModeDropdown({
  interactionMode,
  onModeChange,
  enabled,
  canEnter
}: ViewportModeProps & { canEnter: (mode: InteractionMode) => boolean }): React.JSX.Element {
  const ActiveIcon = dropdownIcons[interactionMode]
  const fullscreenViewport = useContext(FullscreenViewportContext)
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="viewport-mode-trigger"
          disabled={!enabled}
          aria-label={`Viewport mode: ${MODE_LABELS[interactionMode]}`}
        >
          <ActiveIcon aria-hidden="true" />
          {MODE_LABELS[interactionMode]} Mode
          <IconChevronDown aria-hidden="true" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={fullscreenViewport}>
        <DropdownSurface
          className="explorer-view-menu viewport-menu-content"
          align="start"
          collisionPadding={8}
          aria-label="Viewport mode choices"
        >
          <DropdownMenu.RadioGroup value={interactionMode}>
            {VIEWPORT_MODES.map((mode) => {
              const Icon = dropdownIcons[mode]
              return (
                <DropdownMenu.RadioItem
                  className="explorer-view-option"
                  key={mode}
                  value={mode}
                  data-interaction-mode={mode}
                  disabled={!canEnter(mode)}
                  onSelect={() => onModeChange(mode)}
                >
                  <Icon className="viewport-mode-icon" size={18} aria-hidden="true" />
                  <span>{MODE_LABELS[mode]} Mode</span>
                  <DropdownMenu.ItemIndicator className="dropdown-item-indicator">
                    <IconCheck size={16} aria-hidden="true" />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
              )
            })}
          </DropdownMenu.RadioGroup>
        </DropdownSurface>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

export function ViewportModeMenu({
  viewport,
  interactionMode,
  onModeChange,
  onAddJob,
  canAddJob,
  enabled,
  showPathfindingTools
}: ViewportModeProps & {
  viewport: RefObject<HTMLDivElement | null>
  onAddJob: (mode: JobMode) => void
  canAddJob: (mode: JobMode) => boolean
  showPathfindingTools: boolean
}): React.JSX.Element {
  const [position, setPosition] = useState<Point | null>(null)
  const [aim, setAim] = useState<WheelAim | null>(null)
  const open = position !== null
  const pointer = useRef<Point | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  const restore = useRef<HTMLElement | null>(null)
  const close = useCallback(() => setPosition(null), [])
  useLayoutEffect(() => {
    if (open || !restore.current) return
    const target = restore.current.isConnected ? restore.current : viewport.current
    restore.current = null
    target?.focus({ preventScroll: true })
  }, [open, viewport])
  const selectMode = (mode: InteractionMode): void => {
    if (mode === 'object') onModeChange(mode)
    else if (canAddJob(mode)) onAddJob(mode)
    close()
  }
  useEffect(() => {
    const scene = viewport.current
    if (!scene) return
    const remember = (event: PointerEvent): void => {
      if (event.pointerType !== 'touch') pointer.current = { x: event.clientX, y: event.clientY }
    }
    const clear = (): void => {
      pointer.current = null
    }
    scene.addEventListener('pointerenter', remember)
    scene.addEventListener('pointermove', remember, true)
    scene.addEventListener('pointerdown', remember, true)
    scene.addEventListener('pointerleave', clear)
    return () => {
      scene.removeEventListener('pointerenter', remember)
      scene.removeEventListener('pointermove', remember, true)
      scene.removeEventListener('pointerdown', remember, true)
      scene.removeEventListener('pointerleave', clear)
    }
  }, [viewport])
  useEffect(() => {
    if (!enabled) {
      setPosition(null)
      return
    }
    const scene = viewport.current
    if (!scene) return
    const keydown = (event: KeyboardEvent): void => {
      const target = event.target instanceof Element ? event.target : null
      const editing =
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'
      const blocked = !!document.querySelector(
        '[role="dialog"], [role="alertdialog"], [role="menu"]:not([data-viewport-mode-menu]), [role="listbox"]'
      )
      if (
        !viewportModeShortcut(
          event,
          !!target && scene.contains(target),
          !!target?.closest(editing),
          blocked
        )
      )
        return
      // Capture only this focused-viewport shortcut, never page/editor reload.
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat) return
      if (open) {
        close()
        return
      }

      restore.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : scene
      const bounds = scene.getBoundingClientRect()
      const point = pointer.current
      const inside =
        point &&
        point.x >= bounds.left &&
        point.x < bounds.right &&
        point.y >= bounds.top &&
        point.y < bounds.bottom
      setAim(null)
      setPosition(
        inside
          ? { x: point.x - bounds.left, y: point.y - bounds.top }
          : { x: bounds.width / 2, y: bounds.height / 2 }
      )
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  }, [enabled, viewport, open, close])
  useEffect(() => {
    if (open) menu.current?.focus({ preventScroll: true })
  }, [open])
  return (
    <>
      {(interactionMode === 'build' || (interactionMode === 'pathfinding' && !showPathfindingTools)) && (
        <div
          className="viewport-mode-toolbar"
          data-interaction-mode={interactionMode}
          role="toolbar"
          aria-label={`${MODE_LABELS[interactionMode]} mode tools`}
        >
          {interactionMode === 'pathfinding' ? (
            <span className="viewport-mode-note">
              Select a Pathfinding job to edit its region, or select a turtle to plan a route.
            </span>
          ) : (
            <span className="viewport-mode-note">Build planning tools</span>
          )}
        </div>
      )}
      {position && enabled && (
        <div
          className="viewport-mode-backdrop"
          onPointerDown={(event) => {
            event.stopPropagation()
            if (event.target === event.currentTarget) event.preventDefault()
          }}
          onPointerMove={(event) => {
            if (!menu.current) return
            const next = aimAt(menu.current, event.clientX, event.clientY)
            const choice =
              event.target instanceof Element
                ? event.target.closest<HTMLElement>('.viewport-mode-choice')
                : null
            const mode = VIEWPORT_MODES.find((mode) => mode === choice?.dataset.interactionMode)
            setAim(next && mode ? { ...next, mode } : next)
          }}
          onClick={(event) => {
            event.stopPropagation()
            if (aim) selectMode(aim.mode)
          }}
          onContextMenu={(event) => {
            event.preventDefault()
            event.stopPropagation()
            close()
          }}
        >
          <div
            className="viewport-mode-radial"
            ref={menu}
            role="menu"
            aria-label="Viewport actions"
            tabIndex={-1}
            data-viewport-mode-menu
            style={
              {
                '--mode-wheel-x': `${position.x}px`,
                '--mode-wheel-y': `${position.y}px`
              } as CSSProperties
            }
            onKeyDown={(event) => {
              event.stopPropagation()
              if (
                event.key === 'Escape' ||
                (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey)
              ) {
                event.preventDefault()
                close()
                return
              }
              const next = wheelKeys[event.key]
              if (next) {
                event.preventDefault()
                setAim({ mode: next, angle: VIEWPORT_MODES.indexOf(next) * 90 - 90 })
                event.currentTarget
                  .querySelector<HTMLButtonElement>(`[data-interaction-mode="${next}"]`)
                  ?.focus()
              }
            }}
          >
            <svg className="viewport-mode-donut" viewBox="0 0 56 56" aria-hidden="true">
              <circle className="viewport-mode-donut-border" cx="28" cy="28" r="22" />
              <circle className="viewport-mode-donut-track" cx="28" cy="28" r="22" />
              {aim && (
                <circle
                  className="viewport-mode-donut-arc"
                  cx="28"
                  cy="28"
                  r="22"
                  pathLength="360"
                  strokeDasharray="52 308"
                  transform={`rotate(${aim.angle - 26} 28 28)`}
                />
              )}
            </svg>
            {VIEWPORT_MODES.map((mode) => {
              const Icon = modeIcons[mode]
              return (
                <button
                  className="viewport-mode-choice"
                  key={mode}
                  type="button"
                  role="menuitem"
                  aria-disabled={mode !== 'object' && !canAddJob(mode)}
                  aria-label={mode === 'object' ? 'Object Mode' : `New ${MODE_LABELS[mode]} Job`}
                  data-interaction-mode={mode}
                  data-pointed={aim?.mode === mode || undefined}
                  tabIndex={mode === 'object' ? 0 : -1}
                  onClick={(event) => {
                    event.stopPropagation()
                    selectMode(mode)
                  }}
                >
                  <Icon className="viewport-mode-icon" size={16} stroke={1.5} aria-hidden="true" />
                  <span>{mode === 'object' ? 'Object' : `New ${MODE_LABELS[mode]}`}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </>
  )
}
