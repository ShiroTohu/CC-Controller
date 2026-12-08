import { useLayoutEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import { Vector2, Vector3 } from 'three'
import type { BlockData } from './BlockData'
import { createViewportPicker } from '../lib/blockPicking'
import { buildAdjacent } from '../lib/buildPlan'
import { VIEW_DISTANCE } from './WorldGrid'
import { MINE_AXES, MINE_BOUNDS } from '../lib/mineSelection'
import type { MinePoint } from '../lib/mineSelection'
import type { QuickBlockTarget } from '../hooks/useQuickBuild'
import type { useTurtleMiningWorkflow } from '../hooks/useTurtleMiningWorkflow'

type Workflow = ReturnType<typeof useTurtleMiningWorkflow>

/** Capture only a mapped-block click. Empty-space/shape menus still belong to the viewport. */
export function MiningBlockPicker({
  enabled,
  workflow,
  onQuickTarget
}: {
  enabled: boolean
  workflow: Workflow
  onQuickTarget?: (target: QuickBlockTarget) => void
}): null {
  const canvas = useThree((state) => state.gl.domElement)
  const get = useThree((state) => state.get)
  const latest = useRef({ workflow, onQuickTarget })
  useLayoutEffect(() => {
    latest.current = { workflow, onQuickTarget }
  })
  useLayoutEffect(() => {
    if (!enabled) return
    const picker = createViewportPicker(VIEW_DISTANCE)
    const container = canvas.closest('.viewport-scene')?.parentElement ?? canvas
    const normalized = new Vector2()
    const normal = new Vector3()
    let rightStart: { x: number; y: number; blocked: boolean } | undefined
    const pick = (event: MouseEvent, faceNormal?: Vector3): BlockData | undefined => {
      const bounds = canvas.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      normalized.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        1 - ((event.clientY - bounds.top) / bounds.height) * 2
      )
      const { scene, camera } = get()
      const hit = picker(scene, camera, normalized, faceNormal)
      return hit?.kind === 'block' ? hit.block : undefined
    }
    const context = (event: MouseEvent): void => {
      const start = rightStart
      rightStart = undefined
      const { workflow, onQuickTarget } = latest.current
      if (event.target !== canvas || workflow.picking || canvas.hasAttribute('data-mining-gesture'))
        return
      if (
        start &&
        (start.blocked || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4)
      )
        return
      const block = pick(event, onQuickTarget ? normal.set(0, 0, 0) : undefined)
      if (!block) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const target = { block, x: event.clientX, y: event.clientY }
      if (onQuickTarget)
        onQuickTarget({ ...target, adjacent: buildAdjacent(block, normal), canvas })
      else workflow.setMenu(target)
    }
    const down = (event: PointerEvent): void => {
      if (event.target !== canvas || event.button !== 2) return
      rightStart = {
        x: event.clientX,
        y: event.clientY,
        blocked: latest.current.workflow.picking || canvas.hasAttribute('data-mining-gesture')
      }
    }
    container.addEventListener('contextmenu', context, true)
    container.addEventListener('pointerdown', down, true)
    return () => {
      container.removeEventListener('contextmenu', context, true)
      container.removeEventListener('pointerdown', down, true)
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
            setPoint(event.currentTarget.checked ? { ...home, x: home.x + 1 } : undefined)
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
  disabled
}: {
  workflow: Workflow
  disabled: boolean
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
        disabled={disabled || !!workflow.error}
        onClick={() => void workflow.mine(menu.block)}
      >
        Mine
      </button>
    </div>
  )
}
