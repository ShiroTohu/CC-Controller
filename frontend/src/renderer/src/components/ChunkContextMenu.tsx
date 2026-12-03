import { forwardRef } from 'react'
import type { HTMLAttributes } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'

// Open on capture, before OrbitControls suppresses the canvas's native context menu.
const ContextSurface = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function ContextSurface({ onContextMenu, ...props }, ref) {
    return <div {...props} ref={ref} onContextMenuCapture={onContextMenu} />
  }
)

/** Planning placeholders only: neither action sends jobs or server commands. */
export function ChunkContextMenu({
  enabled,
  children,
  ...surface
}: { enabled: boolean } & HTMLAttributes<HTMLDivElement>): React.JSX.Element {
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
          <ContextMenu.Item className="explorer-view-option" disabled>
            Search
          </ContextMenu.Item>
          <ContextMenu.Item className="explorer-view-option" disabled>
            Quarry
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
