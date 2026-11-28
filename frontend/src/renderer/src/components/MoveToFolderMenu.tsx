import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconFolder, IconFolderSymlink } from '@tabler/icons-react'
import { DropdownSurface } from './DropdownSurface'
import type { ExplorerFolder } from '../hooks/useExplorerFolders'

export function MoveToFolderMenu({ folders, count, disabled, onMove }: {
  folders: ExplorerFolder[]
  count: number
  disabled: boolean
  onMove: (folderId: number | null) => void
}): React.JSX.Element {
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <button type="button" className="move-to-folder-trigger" disabled={disabled || !count} aria-label="Move selected devices to folder">
        <IconFolderSymlink size={16} aria-hidden="true" />Move to folder
      </button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownSurface className="explorer-view-menu" aria-label="Move selected devices" side="bottom" align="start" sideOffset={6} collisionPadding={8}>
        <DropdownMenu.Item className="explorer-view-option" onSelect={() => onMove(null)}>
          <IconFolder size={18} aria-hidden="true" /><span>Devices (root)</span>
        </DropdownMenu.Item>
        {folders.map((folder) => <DropdownMenu.Item key={folder.id} className="explorer-view-option" onSelect={() => onMove(folder.id)}>
          <IconFolder size={18} aria-hidden="true" /><span>{folder.name}</span>
        </DropdownMenu.Item>)}
      </DropdownSurface>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>
}
