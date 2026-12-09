import { useLayoutEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import { Vector2, Vector3 } from 'three'
import type { BlockData } from './BlockData'
import { createViewportPicker } from '../lib/blockPicking'
import { buildAdjacent } from '../lib/buildPlan'
import { VIEW_DISTANCE } from './WorldGrid'
import { MINE_AXES, MINE_BOUNDS } from '../lib/mineSelection'
import type { MinePoint } from '../lib/mineSelection'
import type { QuickBlockTarget, QuickBlockTool } from '../hooks/useQuickBuild'
import type { useTurtleMiningWorkflow } from '../hooks/useTurtleMiningWorkflow'

type Workflow = ReturnType<typeof useTurtleMiningWorkflow>

/** Resolve toolbar picks and the right-click shortcut against mapped terrain. */
export function MiningBlockPicker({
  enabled,
  workflow,
  onQuickTarget,
  quickPick
}: {
  enabled: boolean
  workflow: Workflow
  onQuickTarget?: (target: QuickBlockTarget) => void
  quickPick?: {
    tool: QuickBlockTool
    onPick: (target: QuickBlockTarget) => void
    onCancel: () => void
  }
}): null {
  const canvas = useThree((state) => state.gl.domElement)
  const get = useThree((state) => state.get)
  const latest = useRef({ workflow, onQuickTarget, quickPick })
  useLayoutEffect(() => {
    latest.current = { workflow, onQuickTarget, quickPick }
  })
  useLayoutEffect(() => {
    if (!enabled) return
    const picker = createViewportPicker(VIEW_DISTANCE)
    const container = canvas.closest('.viewport-scene')?.parentElement ?? canvas
    const normalized = new Vector2()
    const normal = new Vector3()
    let rightStart: { x: number; y: number; blocked: boolean } | undefined
    let leftStart: { x: number; y: number; pointerId: number; tool: QuickBlockTool } | undefined
    const clearLeft = (): void => { leftStart = undefined }
    const moved = (start: { x: number; y: number }, event: MouseEvent): boolean =>
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4
    const consume = (event: Event): void => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const pick = (event: MouseEvent, faceNormal?: Vector3): ReturnType<typeof picker> => {
      const bounds = canvas.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return null
      normalized.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        1 - ((event.clientY - bounds.top) / bounds.height) * 2
      )
      const { scene, camera } = get()
      return picker(scene, camera, normalized, faceNormal)
    }
    const targetFor = (block: BlockData, event: MouseEvent): QuickBlockTarget => ({
      block, x: event.clientX, y: event.clientY, adjacent: buildAdjacent(block, normal), canvas
    })
    const click = (event: MouseEvent): void => {
      const start = leftStart
      clearLeft()
      const { quickPick, workflow } = latest.current
      if (!start || quickPick?.tool !== start.tool || event.button !== 0 || event.target !== canvas ||
          event.shiftKey || event.ctrlKey || event.metaKey || event.altKey ||
          moved(start, event) || workflow.picking || canvas.hasAttribute('data-mining-gesture'))
        return
      const hit = pick(event, normal.set(0, 0, 0))
      if (hit?.kind === 'turtle') return
      // Keep an empty-space click from clearing the turtle selection mid-pick.
      consume(event)
      if (hit?.kind === 'block') quickPick.onPick(targetFor(hit.block, event))
    }
    const context = (event: MouseEvent): void => {
      const start = rightStart
      rightStart = undefined
      const { workflow, onQuickTarget, quickPick } = latest.current
      if (event.target !== canvas || workflow.picking || canvas.hasAttribute('data-mining-gesture'))
        return
      if (start && (start.blocked || moved(start, event))) return
      if (quickPick) {
        consume(event)
        quickPick.onCancel()
        return
      }
      const hit = pick(event, onQuickTarget ? normal.set(0, 0, 0) : undefined)
      if (hit?.kind !== 'block') return
      consume(event)
      if (onQuickTarget) onQuickTarget(targetFor(hit.block, event))
      else workflow.setMenu({ block: hit.block, x: event.clientX, y: event.clientY })
    }
    const down = (event: PointerEvent): void => {
      clearLeft()
      if (event.target !== canvas) return
      const { workflow, quickPick } = latest.current
      const blocked = workflow.picking || canvas.hasAttribute('data-mining-gesture')
      if (event.button === 2) {
        rightStart = { x: event.clientX, y: event.clientY, blocked }
      } else if (event.button === 0 && event.isPrimary && quickPick && !blocked &&
                 !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        leftStart = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, tool: quickPick.tool }
      }
    }
    const move = (event: PointerEvent): void => {
      if (leftStart?.pointerId === event.pointerId && moved(leftStart, event)) clearLeft()
    }
    const key = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !latest.current.quickPick ||
          !canvas.closest('.viewport-scene')?.contains(document.activeElement)) return
      consume(event)
      latest.current.quickPick.onCancel()
    }
    container.addEventListener('contextmenu', context, true)
    container.addEventListener('pointerdown', down, true)
    container.addEventListener('click', click, true)
    container.addEventListener('keydown', key, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointercancel', clearLeft, true)
    window.addEventListener('blur', clearLeft)
    return () => {
      container.removeEventListener('contextmenu', context, true)
      container.removeEventListener('pointerdown', down, true)
      container.removeEventListener('click', click, true)
      container.removeEventListener('keydown', key, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointercancel', clearLeft, true)
      window.removeEventListener('blur', clearLeft)
    }
  }, [canvas, enabled, get])
  return null
}

export function MiningDepositFields({
  workflow,
  home
}: {
  workflow: Workflow
  home: MinePoint
}): React.JSX.Element {
  const { point, setPoint, error, picking, setPicking } = workflow
  return (
    <fieldset className="mining-cube-editor">
      <legend>Deposit container</legend>
      <label>
        <input
          type="checkbox"
          checked={!!point}
          onChange={(event) =>
            setPoint(
              event.currentTarget.checked ? { x: home.x + 1, y: home.y, z: home.z } : undefined
            )
          }
        />
        Unload mined resources at a container
      </label>
      <button
        type="button"
        style={{ background: '#1767c2', color: 'white' }}
        aria-pressed={picking}
        onClick={() => setPicking(!picking)}
      >
        {picking ? 'Cancel deposit picker' : 'Set deposit point'}
      </button>
      {picking && <p role="status">Click the mapped container, or enter its coordinates below.</p>}
      {point && (
        <div className="mining-axes">
          {MINE_AXES.map((axis) => (
            <label key={axis}>
              Deposit {axis.toUpperCase()}
              <input
                type="number"
                step={1}
                min={MINE_BOUNDS[axis].min}
                max={MINE_BOUNDS[axis].max}
                value={Number.isFinite(point[axis]) ? point[axis] : ''}
                onChange={(event) =>
                  setPoint({ ...point, [axis]: event.currentTarget.valueAsNumber })
                }
              />
            </label>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <small>
        Click the blue cube and press G to move the deposit point. Coordinates may be unmapped.
        Moving the cube or editing XYZ sets the deposit for new jobs. A running job keeps its
        assigned deposit; pause it and apply explicitly below to change it. Original supplies,
        including fuel and gear, stay on board. Inaccessible or full containers pause the job.
      </small>
    </fieldset>
  )
}

export function MiningBlockMenu({
  workflow,
  unavailable
}: {
  workflow: Workflow
  unavailable: string
}): React.JSX.Element | null {
  const { menu, setMenu } = workflow
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!menu) return
    button.current?.focus()
    const close = (): void => setMenu(undefined)
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', key)
    }
  }, [menu, setMenu])
  if (!menu) return null
  return (
    <div
      className="explorer-view-menu"
      role="menu"
      aria-label="Selected turtle block actions"
      style={{ position: 'fixed', left: menu.x, top: menu.y, zIndex: 1000 }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        ref={button}
        type="button"
        role="menuitem"
        className="explorer-view-option"
        disabled={!!unavailable}
        title={unavailable || undefined}
        onClick={() => void workflow.mine(menu.block)}
      >
        Mine
      </button>
    </div>
  )
}
