import * as Tooltip from '@radix-ui/react-tooltip'
import { useContext } from 'react'
import type { ReactElement } from 'react'
import { FullscreenViewportContext } from '../hooks/useViewportFullscreen'

export function ExplorerTooltip({
  label,
  children,
  side = 'left'
}: {
  label: string
  children: ReactElement
  side?: 'top' | 'right' | 'bottom' | 'left'
}): React.JSX.Element {
  const fullscreenViewport = useContext(FullscreenViewportContext)
  return (
    <Tooltip.Provider delayDuration={350}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal container={fullscreenViewport}>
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
