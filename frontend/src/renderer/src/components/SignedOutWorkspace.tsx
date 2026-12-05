import { useState } from 'react'
import { DeviceExplorer } from './DeviceExplorer'
import { LoginModal } from './LoginModal'
import { ResizableWorldLayout } from './ResizableWorldLayout'
import { TurtleLogPanel } from './TurtleLogPanel'
import { ViewportStatisticsFooter } from './ViewportStatistics'
import { ViewportToolbar } from './ViewportToolbar'
import type { Account, LoginOptions } from '../lib/api'
import type { WorkspaceProps } from '../lib/workspace'
import { WorkspaceEditor } from './WorkspaceEditor'
import { ViewportLoading } from './ViewportLoading'
import { TurtleFileTree } from './TurtleFileTree'
import { LogManager } from './LogManager'

const noop = (): void => {}

/** The normal panel shell, without a world subscription or WebGL scene. */
export function SignedOutWorkspace({
  options,
  loginOpen,
  onToggleLogin,
  onLoginOpenChange,
  onLogin,
  workspaceView = 'viewport',
  onWorkspaceViewChange,
  codeDraft = '',
  onCodeDraftChange
}: {
  options: LoginOptions
  loginOpen: boolean
  onToggleLogin: () => void
  onLoginOpenChange: (open: boolean) => void
  onLogin: (account: Account) => void
} & WorkspaceProps): React.JSX.Element {
  const [editorLoading, setEditorLoading] = useState(false)
  return (
    <main className="authenticated-app signed-out-workspace">
      <div className="authenticated-map">
        <ResizableWorldLayout
          filesActive={workspaceView === 'code-editor'}
          filesPanel={<TurtleFileTree active={workspaceView === 'code-editor'} />}
        >
          <div className="world-viewport" aria-label="Empty viewport">
            <ViewportToolbar
              onFocusExplorer={() => document.getElementById('device-explorer')?.focus()}
              onAccount={onToggleLogin}
              accountOpen={loginOpen}
              workspaceView={workspaceView}
              onWorkspaceViewChange={onWorkspaceViewChange}
            />
            <WorkspaceEditor
              active={workspaceView === 'code-editor'}
              code={codeDraft}
              onChange={(value) => onCodeDraftChange?.(value)}
              onLoadingChange={setEditorLoading}
            />
            <ViewportLoading loading={workspaceView === 'code-editor' && editorLoading} />
            <LogManager
              active={workspaceView === 'log-manager'}
              logs={[]}
              computers={[]}
              selectedId={null}
              onSelect={noop}
            />
          </div>
          <DeviceExplorer
            signedIn={false}
            computers={[]}
            status="connecting"
            selectedId={null}
            onSelect={noop}
            onFocus={noop}
          />
          <TurtleLogPanel logs={[]} computers={[]} selectedId={null} onSelect={noop} />
          <ViewportStatisticsFooter statistics={{ blocks: 0, turtles: 0, vertices: 0 }} />
        </ResizableWorldLayout>
      </div>
      <LoginModal
        open={loginOpen}
        onOpenChange={onLoginOpenChange}
        options={options}
        onLogin={onLogin}
      />
    </main>
  )
}
