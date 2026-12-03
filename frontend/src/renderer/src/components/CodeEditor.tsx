import { useMemo } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { EditorView } from '@codemirror/view'
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { lua } from '@codemirror/legacy-modes/mode/lua'
import { tags } from '@lezer/highlight'
import { useTheme } from '../hooks/useTheme'
import { CodeFileIcon } from './CodeFileIcon'

const extensions = [
  StreamLanguage.define(lua),
  EditorView.lineWrapping,
  EditorView.contentAttributes.of({
    'aria-label': 'Lua code editor',
    spellcheck: 'false',
    tabindex: '0'
  }),
  syntaxHighlighting(
    HighlightStyle.define([
      { tag: tags.keyword, color: 'var(--accent)' },
      { tag: tags.string, color: 'var(--success)' },
      { tag: [tags.number, tags.bool], color: 'var(--warning)' },
      { tag: tags.comment, color: 'var(--muted)', fontStyle: 'italic' },
      { tag: tags.invalid, color: 'var(--error)' }
    ])
  )
]

export default function CodeEditor({
  code,
  onChange,
  path,
  onCloseFile,
  onSave,
  dirty,
  saving,
  opening,
  saveError
}: {
  code: string
  onChange: (code: string) => void
  path?: string
  onCloseFile?: () => void
  onSave?: () => void
  dirty?: boolean
  saving?: boolean
  opening?: boolean
  saveError?: string
}): React.JSX.Element {
  const { theme } = useTheme()
  const editorTheme = useMemo(
    () =>
      EditorView.theme(
        {
          '&': { height: '100%', color: 'var(--fg)', backgroundColor: 'var(--app-bg)' },
          '&.cm-focused': { outline: 'none' },
          '.cm-content': { caretColor: 'var(--fg)' },
          '.cm-content:focus-visible': { outline: 'none' },
          '.cm-scroller': { fontFamily: 'monospace', overflow: 'auto' },
          '.cm-gutters': {
            color: 'var(--muted)',
            backgroundColor: 'var(--surface-bg)',
            borderRight: '1px solid var(--border)'
          },
          '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--hover-bg)' },
          '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--fg)' },
          '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
            backgroundColor: 'var(--selection)'
          },
          '.cm-tooltip': {
            backgroundColor: 'var(--panel-bg)',
            color: 'var(--fg)',
            border: '1px solid var(--border-strong)'
          },
          '.cm-searchMatch': {
            backgroundColor: 'var(--selection)',
            outline: '1px solid var(--accent)'
          }
        },
        { dark: theme !== 'kanagawa-lotus' }
      ),
    [theme]
  )
  const filename = path || 'untitled.lua'
  const readOnly = !!path && (!onSave || !!opening)
  return (
    <div className="code-editor-root">
      <header className="code-editor-header">
        <strong>
          <CodeFileIcon path={filename} />
          {filename}
        </strong>
        <span>
          {path
            ? onSave
              ? dirty
                ? 'Turtle file · unsaved changes'
                : 'Turtle file'
              : 'Turtle file · read-only'
            : 'Local scratchpad · not saved or sent to a turtle'}
        </span>
        {onSave && (
          <button type="button" onClick={onSave} disabled={!dirty || saving || opening}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        )}
        {path && (
          <button type="button" onClick={onCloseFile} disabled={saving}>
            Back to scratchpad
          </button>
        )}
      </header>
      {saveError && (
        <p className="turtle-files-message" role="alert">
          {saveError}
        </p>
      )}
      <div className="code-editor-host">
        <CodeMirror
          value={code}
          readOnly={readOnly}
          editable={!readOnly}
          autoFocus={!!path}
          onChange={onChange}
          height="100%"
          style={{ height: '100%' }}
          theme={editorTheme}
          extensions={extensions}
          indentWithTab={false}
          placeholder="-- Write ComputerCraft Lua here…"
        />
      </div>
    </div>
  )
}
