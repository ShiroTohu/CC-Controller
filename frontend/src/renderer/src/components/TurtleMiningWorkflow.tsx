import { useLayoutEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import { Vector2 } from 'three'
import type { BlockData } from './BlockData'
import { createViewportPicker } from '../lib/blockPicking'
import { VIEW_DISTANCE } from './WorldGrid'
import { MINE_AXES, MINE_BOUNDS } from '../lib/mineSelection'
import type { MinePoint } from '../lib/mineSelection'
import type { useTurtleMiningWorkflow } from '../hooks/useTurtleMiningWorkflow'

type Workflow = ReturnType<typeof useTurtleMiningWorkflow>

/** Capture only a mapped-block click. Empty-space/shape menus still belong to the viewport. */
export function MiningBlockPicker({
  enabled,
  workflow
}: {
  enabled: boolean
  workflow: Workflow
}): null {
  const canvas = useThree((state) => state.gl.domElement)
  const get = useThree((state) => state.get)
  const latest = useRef(workflow)
  useLayoutEffect(() => {
    latest.current = workflow
  })
  useLayoutEffect(() => {
    if (!enabled) return
    const picker = createViewportPicker(VIEW_DISTANCE)
    const container = canvas.closest('.viewport-scene')?.parentElement ?? canvas
    const normalized = new Vector2()
    let rightStart: { x: number; y: number } | undefined
    const pick = (event: MouseEvent): BlockData | undefined => {
      const bounds = canvas.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      normalized.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        1 - ((event.clientY - bounds.top) / bounds.height) * 2
      )
      const { scene, camera } = get()
      const hit = picker(scene, camera, normalized)
      return hit?.kind === 'block' ? hit.block : undefined
    }
    const context = (event: MouseEvent): void => {
      if (event.target !== canvas || canvas.hasAttribute('data-mining-gesture')) return
      if (rightStart && Math.hypot(event.clientX - rightStart.x, event.clientY - rightStart.y) > 4)
        return
      const block = pick(event)
      if (!block) return
      event.preventDefault()
      event.stopImmediatePropagation()
      latest.current.setMenu({ block, x: event.clientX, y: event.clientY })
    }
    const click = (event: PointerEvent): void => {
      if (event.target !== canvas) return
      if (event.button === 2) rightStart = { x: event.clientX, y: event.clientY }
      if (!latest.current.picking || event.button !== 0) return
      const block = pick(event)
      if (!block) return
      event.preventDefault()
      event.stopImmediatePropagation()
      latest.current.pick(block)
    }
    container.addEventListener('contextmenu', context, true)
    container.addEventListener('pointerdown', click, true)
    return () => {
      container.removeEventListener('contextmenu', context, true)
      container.removeEventListener('pointerdown', click, true)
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
        Coordinates may be unmapped. Unload on completion and for inventory space. Used for new
        jobs; apply explicitly below to change a paused job. Original supplies, including fuel and
        gear, stay on board. Inaccessible or full containers pause the job.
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
