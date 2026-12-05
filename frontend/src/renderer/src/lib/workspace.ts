export type WorkspaceView = 'viewport' | 'code-editor' | 'log-manager'

export interface WorkspaceProps {
  workspaceView?: WorkspaceView
  onWorkspaceViewChange?: (view: WorkspaceView) => void
  codeDraft?: string
  onCodeDraftChange?: (code: string) => void
}
