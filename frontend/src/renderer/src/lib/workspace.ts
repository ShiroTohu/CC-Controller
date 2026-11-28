export type WorkspaceView = 'viewport' | 'code-editor'

export interface WorkspaceProps {
  workspaceView?: WorkspaceView
  onWorkspaceViewChange?: (view: WorkspaceView) => void
  codeDraft?: string
  onCodeDraftChange?: (code: string) => void
}
