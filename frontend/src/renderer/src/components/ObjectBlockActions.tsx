import { useContext, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconChevronDown, IconCubePlus, IconPick } from '@tabler/icons-react'
import type { QuickBlockTarget, QuickBlockTool, QuickBuild } from '../hooks/useQuickBuild'
import { FullscreenViewportContext } from '../hooks/useViewportFullscreen'
import type { BlockData } from './BlockData'
import { DropdownSurface } from './DropdownSurface'

const quickTools = [
  { action: 'mine', mode: 'mining', label: 'Mine', icon: IconPick, hint: 'Mine — pick a block' },
  { action: 'build', mode: 'build', label: 'Build', icon: IconCubePlus, hint: 'Build — pick a block face' }
] as const

export function ObjectBlockTools({
  activeTool,
  unavailable,
  onChoose
}: {
  activeTool?: QuickBlockTool
  unavailable: Record<QuickBlockTool, string>
  onChoose: (action: QuickBlockTool) => void
}): React.JSX.Element {
  return (
    <>
      {quickTools.map(({ action, mode, label, icon: Icon, hint }) => (
        <button
          key={action}
          type="button"
          className="viewport-quick-block-tool"
          data-interaction-mode={mode}
          aria-label={label}
          title={unavailable[action] || hint}
          disabled={!!unavailable[action]}
          aria-pressed={activeTool === action}
          onClick={() => onChoose(action)}
        >
          <Icon aria-hidden="true" />
        </button>
      ))}
    </>
  )
}

export function ObjectBlockActions({
  quickBuild,
  mineUnavailable,
  onMine
}: {
  quickBuild: QuickBuild
  mineUnavailable: string
  onMine: (block: BlockData) => Promise<void>
}): React.JSX.Element {
  const fullscreenViewport = useContext(FullscreenViewportContext)
  const { target, disabledReason, materials, status, close, dismissStatus, place } = quickBuild
  const [materialTarget, setMaterialTarget] = useState<QuickBlockTarget>()
  const choosingMaterial = target?.buildOnly || (!!target && target === materialTarget)
  const menuLabel = target?.buildOnly ? 'Build inventory material' : 'Selected turtle block actions'
  return (
    <>
      {target && (
        <DropdownMenu.Root open modal={false} onOpenChange={(open) => !open && close()}>
          <DropdownMenu.Trigger
            className="mining-shape-menu-anchor"
            style={{ left: target.x, top: target.y }}
            aria-label={menuLabel}
            tabIndex={-1}
          />
          <DropdownMenu.Portal container={fullscreenViewport}>
            <DropdownSurface
              aria-label={menuLabel}
              className="explorer-view-menu"
              align="start"
              collisionPadding={8}
              onEscapeKeyDown={() => target.canvas.focus({ preventScroll: true })}
              onCloseAutoFocus={(event) => event.preventDefault()}
            >
              {!target.buildOnly && (
                <>
                  <DropdownMenu.Item
                    className="explorer-view-option"
                    disabled={!!mineUnavailable}
                    title={mineUnavailable || undefined}
                    onSelect={() => {
                      void onMine(target.block)
                      target.canvas.focus({ preventScroll: true })
                    }}
                  >
                    <IconPick size={18} aria-hidden="true" />
                    <span>Mine</span>
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className="explorer-view-option"
                    aria-expanded={choosingMaterial}
                    onSelect={(event) => {
                      event.preventDefault()
                      setMaterialTarget(choosingMaterial ? undefined : target)
                    }}
                  >
                    <IconCubePlus size={18} aria-hidden="true" />
                    <span>Build</span>
                    <IconChevronDown size={16} aria-hidden="true" />
                  </DropdownMenu.Item>
                </>
              )}
              {choosingMaterial && (
                <DropdownMenu.Group aria-label="Build inventory material">
                  <DropdownMenu.Label style={{ padding: '6px 8px', lineHeight: 1.35 }}>
                    {disabledReason ||
                      (target.adjacent &&
                        `Place at ${target.adjacent.x}, ${target.adjacent.y}, ${target.adjacent.z}`)}
                  </DropdownMenu.Label>
                  {!disabledReason &&
                    [...materials].map(([name, count]) => (
                      <DropdownMenu.Item
                        key={name}
                        className="explorer-view-option"
                        onSelect={() => {
                          void place(name)
                          target.canvas.focus({ preventScroll: true })
                        }}
                      >
                        <IconCubePlus size={18} aria-hidden="true" />
                        <span>
                          {name} ×{count}
                        </span>
                      </DropdownMenu.Item>
                    ))}
                </DropdownMenu.Group>
              )}
            </DropdownSurface>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
      {status && (
        <section className="manual-control-status" aria-label="Quick Build status">
          <p role={status.failed ? 'alert' : 'status'}>{status.message}</p>
          <button type="button" onClick={dismissStatus}>
            Dismiss
          </button>
        </section>
      )}
    </>
  )
}
