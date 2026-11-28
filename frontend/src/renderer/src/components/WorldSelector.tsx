import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconCheck, IconCube } from '@tabler/icons-react'
import type { Account } from '../lib/api'
import { DropdownSurface } from './DropdownSurface'

export function WorldSelector({
  worlds = [],
  worldId = 0,
  onSelect,
  contentClassName = ''
}: {
  worlds?: Account['worlds']
  worldId?: number
  onSelect?: (id: number) => void
  contentClassName?: string
}): React.JSX.Element {
  const selected = worlds.find((world) => world.id === worldId)
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="world-selector-trigger"
          data-world-selector
          aria-label="Select world"
          title={selected?.name || 'World selection requires login'}
          disabled={!worlds.length || !onSelect}
        >
          <IconCube size={16} stroke={1.5} aria-hidden="true" />
          <span>{selected?.name || 'World'}</span>
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownSurface
          className={`explorer-view-menu viewport-menu-content ${contentClassName}`}
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={8}
          aria-label="Worlds"
        >
          <DropdownMenu.RadioGroup
            value={String(worldId)}
            onValueChange={(value) => {
              const id = Number(value)
              if (worlds.some((world) => world.id === id)) onSelect?.(id)
            }}
          >
            {worlds.map((world) => (
              <DropdownMenu.RadioItem
                key={world.id}
                className="explorer-view-option"
                value={String(world.id)}
              >
                <IconCube size={18} stroke={1.5} aria-hidden="true" />
                <span>{world.name}</span>
                <DropdownMenu.ItemIndicator className="dropdown-item-indicator">
                  <IconCheck size={16} aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownSurface>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
