import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode, RefObject } from 'react'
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
import { MODE_LABELS, VIEWPORT_MODES, viewportModeShortcut } from '../lib/viewportMode'
import type { InteractionMode } from '../lib/viewportMode'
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
// The north segment of a 320 × 320 ring, rotated for the other three modes.
const wheelSegment = 'M55 47.4 A154 154 0 0 1 265 47.4 L202.3 114.65 A62 62 0 0 0 117.7 114.65 Z'

type ViewportModeProps = {
  interactionMode: InteractionMode
  onModeChange: (mode: InteractionMode) => boolean
  enabled: boolean
}

type Point = { x: number; y: number }

export function ViewportModeDropdown({
  interactionMode,
  onModeChange,
  enabled,
  canEnterMining
}: ViewportModeProps & { canEnterMining: boolean }): React.JSX.Element {
  const ActiveIcon = dropdownIcons[interactionMode]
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
      <DropdownMenu.Portal>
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
                  disabled={mode === 'mining' && !canEnterMining}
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
  enabled,
  selectedTurtle,
  children
}: ViewportModeProps & {
  viewport: RefObject<HTMLDivElement | null>
  selectedTurtle?: number
  children?: ReactNode
}): React.JSX.Element {
  const [position, setPosition] = useState<Point | null>(null)
  const open = position !== null
  const pointer = useRef<Point | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  const restore = useRef<HTMLElement | null>(null)
  const close = useCallback(() => {
    setPosition(null)
    restore.current?.focus({ preventScroll: true })
  }, [])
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
    if (open) menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus()
  }, [open])
  return (
    <>
      {(interactionMode === 'pathfinding' || interactionMode === 'build') && (
        <div
          className="viewport-mode-toolbar"
          data-interaction-mode={interactionMode}
          role="toolbar"
          aria-label={`${MODE_LABELS[interactionMode]} mode tools`}
        >
          {interactionMode === 'pathfinding' ? (
            <span className="viewport-mode-note">
              {selectedTurtle
                ? `Route · #${selectedTurtle} · Place checkpoints; Enter to confirm.`
                : 'Select a turtle to plan a route.'}
            </span>
          ) : (
            <span className="viewport-mode-note">Build planning tools</span>
          )}
          {children}
        </div>
      )}
      {position && enabled && (
        <div
          className="viewport-mode-backdrop"
          onPointerDown={(event) => {
            event.stopPropagation()
            if (event.target === event.currentTarget) close()
          }}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div
            className="viewport-mode-radial"
            ref={menu}
            role="menu"
            aria-label="Viewport modes"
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
                event.currentTarget
                  .querySelector<HTMLButtonElement>(`[data-interaction-mode="${next}"]`)
                  ?.focus()
              }
            }}
          >
            <div className="viewport-mode-center" aria-hidden="true">
              <strong>Viewport mode</strong>
              <small>Esc to close</small>
            </div>
            {VIEWPORT_MODES.map((mode, index) => {
              const Icon = modeIcons[mode]
              return (
                <button
                  className="viewport-mode-sector"
                  key={mode}
                  type="button"
                  role="menuitemradio"
                  aria-checked={interactionMode === mode}
                  data-interaction-mode={mode}
                  tabIndex={interactionMode === mode ? 0 : -1}
                  onClick={() => {
                    // On rejection restore the canvas so existing validation hints remain usable.
                    onModeChange(mode)
                    close()
                  }}
                >
                  <svg viewBox="0 0 320 320" aria-hidden="true">
                    <path d={wheelSegment} transform={`rotate(${index * 90} 160 160)`} />
                  </svg>
                  <span className="viewport-mode-sector-label">
                    <Icon className="viewport-mode-icon" aria-hidden="true" />
                    {MODE_LABELS[mode]}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </>
  )
}
