import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconCube, IconPick, IconRouteSquare2 } from '@tabler/icons-react'
import type { JobMode } from '../lib/viewportMode'

const jobs = [
  { mode: 'mining', label: 'Add Mining Job', icon: IconPick },
  { mode: 'pathfinding', label: 'Add Pathfinding Job', icon: IconRouteSquare2 },
  { mode: 'build', label: 'Add Build Job', icon: IconCube }
] as const

export function JobMenuItems({
  onAdd,
  canAdd,
  miningOnly = false
}: {
  onAdd: (mode: JobMode) => void
  canAdd: (mode: JobMode) => boolean
  miningOnly?: boolean
}): React.JSX.Element {
  return (
    <>
      {(miningOnly ? jobs.slice(0, 1) : jobs).map(({ mode, label, icon: Icon }) => (
        <DropdownMenu.Item
          key={mode}
          className="explorer-view-option"
          data-interaction-mode={mode}
          disabled={!canAdd(mode)}
          onSelect={() => onAdd(mode)}
        >
          <Icon className="viewport-mode-icon" size={18} aria-hidden="true" />
          <span>{label}</span>
        </DropdownMenu.Item>
      ))}
    </>
  )
}
