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
  onCloseFile
}: {
  active: boolean
  code: string
  onChange: (code: string) => void
  onLoadingChange?: (loading: boolean) => void
  file?: OpenTurtleFile
  onCloseFile?: () => void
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
                key={file.path}
                path={file.path}
                code={file.content}
                onChange={() => {}}
                onCloseFile={onCloseFile}
              />
            </div>
          )}
        </Suspense>
      )}
    </section>
  )
}
