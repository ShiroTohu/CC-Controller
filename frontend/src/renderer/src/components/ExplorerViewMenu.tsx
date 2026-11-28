import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconCheck, IconListTree } from '@tabler/icons-react'
import { ExplorerTooltip } from './ExplorerTooltip'
import { DropdownSurface } from './DropdownSurface'

export function ExplorerViewMenu(): React.JSX.Element {
  return (
    <DropdownMenu.Root>
      <ExplorerTooltip label="Explorer view — Tree view">
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className="explorer-icon-button"
            data-explorer-view-trigger
            aria-label="Explorer view"
          >
            <IconListTree size={18} stroke={1.5} aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
      </ExplorerTooltip>
      <DropdownMenu.Portal>
        <DropdownSurface
          className="explorer-view-menu"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          aria-label="Explorer views"
        >
          <DropdownMenu.RadioGroup value="tree">
            <DropdownMenu.RadioItem className="explorer-view-option" value="tree">
              <IconListTree size={18} stroke={1.5} aria-hidden="true" />
              <span>Tree view</span>
              <DropdownMenu.ItemIndicator className="dropdown-item-indicator">
                <IconCheck size={16} aria-hidden="true" />
              </DropdownMenu.ItemIndicator>
            </DropdownMenu.RadioItem>
          </DropdownMenu.RadioGroup>
        </DropdownSurface>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
