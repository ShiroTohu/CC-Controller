import { useState } from 'react'
import type { ReactNode } from 'react'
import * as ToggleGroup from '@radix-ui/react-toggle-group'
import { ViewportAccountControls } from './ViewportAccountControls'
import { ViewportMenus } from './ViewportMenus'
import type { ViewportMenuProps } from './ViewportMenus'
import type { WorkspaceView } from '../lib/workspace'
import { ExplorerTooltip } from './ExplorerTooltip'
import { useKeybinds } from '../hooks/useKeybinds'
import { bindingLabel, getBinding } from '../lib/keybinds'

/** File/Edit/View on the left, optional tools, and the account face on the right. */
export function ViewportToolbar({
  children,
  accountId,
  accountUsername,
  workspaceView,
  onWorkspaceViewChange,
  onLogout,
  ...menus
}: ViewportMenuProps & {
  children?: ReactNode
  accountId?: number
  accountUsername?: string
  workspaceView?: WorkspaceView
  onWorkspaceViewChange?: (view: WorkspaceView) => void
  onLogout?: () => void
}): React.JSX.Element {
  const [workspace, setWorkspace] = useState<WorkspaceView>('viewport')
  useKeybinds()
  return (
    <div
      className="viewport-toolbar"
      role="toolbar"
      aria-label="Viewport tools"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <ViewportMenus
        key={`${accountId}:${menus.worldId}:${menus.dimension}`}
        accountId={accountId}
        {...menus}
      />
      <span className="viewport-toolbar-divider" role="separator" aria-orientation="vertical" />
      <ToggleGroup.Root
        type="single"
        className="viewport-workspace-switch"
        aria-label="Workspace view"
        aria-keyshortcuts={['workspace.previous', 'workspace.next']
          .map((id) => bindingLabel(getBinding(id)).replaceAll(' ', '').replace('Ctrl', 'Control'))
          .join(' ')}
        value={workspaceView ?? workspace}
        onValueChange={(value) => {
          if (value === 'viewport' || value === 'code-editor' || value === 'log-manager') {
            setWorkspace(value)
            onWorkspaceViewChange?.(value)
          }
        }}
      >
        <ExplorerTooltip label="Show in active viewport" side="bottom">
          <ToggleGroup.Item value="viewport" data-workspace-view="viewport">
            Viewport
          </ToggleGroup.Item>
        </ExplorerTooltip>
        <ExplorerTooltip label="Show in active viewport" side="bottom">
          <ToggleGroup.Item value="code-editor" data-workspace-view="code-editor">
            Code editor
          </ToggleGroup.Item>
        </ExplorerTooltip>
        <ExplorerTooltip label="Show in active viewport" side="bottom">
          <ToggleGroup.Item value="log-manager" data-workspace-view="log-manager">
            Log manager
          </ToggleGroup.Item>
        </ExplorerTooltip>
      </ToggleGroup.Root>
      {children}
      <ViewportAccountControls
        accountId={accountId}
        accountUsername={accountUsername}
        open={menus.accountOpen || false}
        onOpen={menus.onAccount}
        onLogout={onLogout}
      />
    </div>
  )
}
