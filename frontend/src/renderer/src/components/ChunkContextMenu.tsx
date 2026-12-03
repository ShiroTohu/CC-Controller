import { forwardRef } from 'react'
import type { HTMLAttributes } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'

// Open on capture, before OrbitControls suppresses the canvas's native context menu.
const ContextSurface = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function ContextSurface({ onContextMenu, ...props }, ref) {
    return <div {...props} ref={ref} onContextMenuCapture={onContextMenu} />
  }
)

export function ChunkContextMenu({
  enabled,
  onSearch,
  onQuarry,
  children,
  ...surface
}: {
  enabled: boolean
  onSearch?: () => void
  onQuarry?: () => void
} & HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        asChild
        disabled={!enabled}
        onContextMenu={(event) => {
          if (!(event.target instanceof HTMLCanvasElement) || event.buttons & 4)
            event.preventDefault()
        }}
      >
        <ContextSurface {...surface}>{children}</ContextSurface>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="explorer-view-menu" aria-label="Chunk actions">
          <ContextMenu.Item
            className="explorer-view-option"
            disabled={!onSearch}
            onSelect={onSearch}
          >
            Search
          </ContextMenu.Item>
          <ContextMenu.Item
            className="explorer-view-option"
            disabled={!onQuarry}
            onSelect={onQuarry}
          >
            Quarry
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
