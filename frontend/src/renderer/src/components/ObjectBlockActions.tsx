import { useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconChevronDown, IconCubePlus, IconPick } from '@tabler/icons-react'
import type { QuickBlockTarget, QuickBuild } from '../hooks/useQuickBuild'
import type { BlockData } from './BlockData'
import { DropdownSurface } from './DropdownSurface'

export function ObjectBlockActions({
  quickBuild,
  mineDisabled,
  onMine
}: {
  quickBuild: QuickBuild
  mineDisabled: boolean
  onMine: (block: BlockData) => Promise<void>
}): React.JSX.Element {
  const { target, disabledReason, materials, status, close, dismissStatus, place } = quickBuild
  const [materialTarget, setMaterialTarget] = useState<QuickBlockTarget>()
  const choosingMaterial = !!target && target === materialTarget
  return (
    <>
      {target && (
        <DropdownMenu.Root open modal={false} onOpenChange={(open) => !open && close()}>
          <DropdownMenu.Trigger
            className="mining-shape-menu-anchor"
            style={{ left: target.x, top: target.y }}
            aria-label="Selected turtle block actions"
            tabIndex={-1}
          />
          <DropdownMenu.Portal>
            <DropdownSurface
              aria-label="Selected turtle block actions"
              className="explorer-view-menu"
              align="start"
              collisionPadding={8}
              onEscapeKeyDown={() => target.canvas.focus({ preventScroll: true })}
              onCloseAutoFocus={(event) => event.preventDefault()}
            >
              <DropdownMenu.Item
                className="explorer-view-option"
                disabled={mineDisabled}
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
