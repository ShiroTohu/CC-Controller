import { lazy, Suspense, useEffect, useState } from 'react'
import type { OpenTurtleFile } from '../hooks/useTurtleFile'

const CodeEditor = lazy(() => import('./CodeEditor'))

function EditorLoading({
  onLoadingChange
}: {
  onLoadingChange?: (loading: boolean) => void
}): null {
  useEffect(() => {
    onLoadingChange?.(true)
    return () => onLoadingChange?.(false)
  }, [onLoadingChange])
  return null
}

/** Load CodeMirror on first use, then keep its selection/undo history across view switches. */
export function WorkspaceEditor({
  active,
  code,
  onChange,
  onLoadingChange,
  file,
  onCloseFile,
  onChangeFile,
  onSaveFile,
  savingFile,
  openingFile,
  saveError
}: {
  active: boolean
  code: string
  onChange: (code: string) => void
  onLoadingChange?: (loading: boolean) => void
  file?: OpenTurtleFile
  onCloseFile?: () => void
  onChangeFile?: (content: string) => void
  onSaveFile?: () => void
  savingFile?: boolean
  openingFile?: boolean
  saveError?: string
}): React.JSX.Element {
  const [opened, setOpened] = useState(active)
  useEffect(() => {
    if (active) setOpened(true)
  }, [active])
  return (
    <section
      className="code-editor-workspace"
      aria-label="Code editor workspace"
      hidden={!active}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      {(opened || active) && (
        <Suspense fallback={<EditorLoading onLoadingChange={onLoadingChange} />}>
          <div className="code-editor-document" hidden={!!file}>
            <CodeEditor code={code} onChange={onChange} />
          </div>
          {file && (
            <div className="code-editor-document">
              <CodeEditor
                key={file.id}
                path={file.path}
                code={file.content}
                onChange={onChangeFile ?? (() => {})}
                onCloseFile={onCloseFile}
                onSave={file.editable ? onSaveFile : undefined}
                dirty={file.content !== file.savedContent}
                saving={savingFile}
                opening={openingFile}
                saveError={saveError}
              />
            </div>
          )}
        </Suspense>
      )}
    </section>
  )
}
