import type { ReactNode } from 'react'
import { MinecraftProfileButton } from './MinecraftProfileButton'

/** Fixed overlay strip; children can supply future viewport actions. */
export function ViewportToolbar({
  children,
  accountId,
  accountUsername
}: {
  children?: ReactNode
  accountId?: number
  accountUsername?: string
}): React.JSX.Element {
  return (
    <div
      className="viewport-toolbar"
      role="toolbar"
      aria-label="Viewport tools"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      {children}
      <MinecraftProfileButton
        key={accountId || 0}
        accountId={accountId}
        accountUsername={accountUsername}
      />
    </div>
  )
}
