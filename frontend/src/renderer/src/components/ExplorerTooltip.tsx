import * as Tooltip from '@radix-ui/react-tooltip'
import type { ReactElement } from 'react'

export function ExplorerTooltip({
  label,
  children,
  side = 'left'
}: {
  label: string
  children: ReactElement
  side?: 'top' | 'right' | 'bottom' | 'left'
}): React.JSX.Element {
  return (
    <Tooltip.Provider delayDuration={350}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            className="explorer-tooltip"
            side={side}
            sideOffset={6}
            collisionPadding={8}
          >
            {label}
            <Tooltip.Arrow />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  )
}
