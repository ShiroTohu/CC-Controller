import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useRef } from 'react'
import { IconFolderPlus, IconPlus, IconSatellite, IconTerminal2 } from '@tabler/icons-react'
import { ExplorerTooltip } from './ExplorerTooltip'
import { DropdownSurface } from './DropdownSurface'
import { JobMenuItems } from './JobMenuItems'
import type { ComponentProps } from 'react'

export function ExplorerAddMenu({
  disabled,
  onFolder,
  onDevice,
  onGps,
  jobs
}: {
  disabled: boolean
  onFolder: () => void
  onDevice?: () => void
  onGps?: () => void
  jobs?: ComponentProps<typeof JobMenuItems>
}): React.JSX.Element {
  const selected = useRef(false)
  return (
    <DropdownMenu.Root>
      <ExplorerTooltip label="Add to explorer">
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className="explorer-icon-button"
            aria-label="Add to explorer"
            disabled={disabled}
            data-explorer-add-trigger
          >
            <IconPlus size={18} stroke={1.5} aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
      </ExplorerTooltip>
      <DropdownMenu.Portal>
        <DropdownSurface
          className="explorer-view-menu"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          aria-label="Add to explorer"
          onCloseAutoFocus={(event) => {
            if (selected.current) {
              event.preventDefault()
              selected.current = false
            }
          }}
        >
          <DropdownMenu.Item
            className="explorer-view-option"
            onSelect={() => {
              selected.current = true
              onFolder()
            }}
          >
            <IconFolderPlus size={18} stroke={1.5} aria-hidden="true" />
            <span>Folder</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className="explorer-view-option"
            onSelect={() => {
              selected.current = true
              onDevice?.()
            }}
            disabled={!onDevice}
          >
            <IconTerminal2 size={18} stroke={1.5} aria-hidden="true" />
            <span>Add turtle</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className="explorer-view-option"
            onSelect={() => {
              selected.current = true
              onGps?.()
            }}
            disabled={!onGps}
          >
            <IconSatellite size={18} stroke={1.5} aria-hidden="true" />
            <span>GPS</span>
          </DropdownMenu.Item>
          {jobs && (
            <>
              <DropdownMenu.Separator className="viewport-menu-separator" />
              <JobMenuItems {...jobs} />
            </>
          )}
        </DropdownSurface>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
