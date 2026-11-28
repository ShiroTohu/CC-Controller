import type { ReactNode } from 'react'

/** Fixed overlay strip; children can supply future viewport actions. */
export function ViewportToolbar({ children }: { children?: ReactNode }): React.JSX.Element {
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
    </div>
  )
}
