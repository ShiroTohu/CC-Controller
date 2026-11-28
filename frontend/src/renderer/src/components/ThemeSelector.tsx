import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { IconCheck, IconPalette } from '@tabler/icons-react'
import { ExplorerTooltip } from './ExplorerTooltip'
import { THEMES } from '../lib/theme'
import { useTheme } from '../hooks/useTheme'
import { DropdownSurface } from './DropdownSurface'

export function ThemeSelector(): React.JSX.Element {
  const { theme, setTheme } = useTheme()
  return (
    <DropdownMenu.Root>
      <ExplorerTooltip label="Choose theme">
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className="theme-selector-trigger"
            data-theme-selector
            aria-label="Choose theme"
          >
            <IconPalette size={16} stroke={1.5} aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
      </ExplorerTooltip>
      <DropdownMenu.Portal>
        <DropdownSurface
          className="explorer-view-menu"
          aria-label="Themes"
          side="top"
          align="end"
          sideOffset={6}
          collisionPadding={8}
        >
          <DropdownMenu.RadioGroup
            value={theme}
            onValueChange={(value) => {
              const selected = THEMES.find((item) => item.id === value)
              if (selected) setTheme(selected.id)
            }}
          >
            {THEMES.map((item) => (
              <DropdownMenu.RadioItem
                key={item.id}
                value={item.id}
                className="explorer-view-option"
              >
                <IconPalette size={18} stroke={1.5} aria-hidden="true" />
                <span>{item.name}</span>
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
