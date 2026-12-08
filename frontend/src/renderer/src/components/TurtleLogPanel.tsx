import { useEffect, useId, useRef, useState } from 'react'
import * as ScrollArea from '@radix-ui/react-scroll-area'
import type { ComputerData, TurtleLog } from '../lib/worldState'
import { TurtleTerminal } from './TurtleTerminal'
import type { TurtleTerminalScope } from './TurtleTerminal'

export function TurtleLogPanel({
  logs,
  computers,
  selectedId,
  selectedIds,
  onSelect,
  terminal
}: {
  logs: TurtleLog[]
  computers: ComputerData[]
  selectedId: number | null
  selectedIds?: number[]
  onSelect: (id: number | null) => void
  terminal?: TurtleTerminalScope
}): React.JSX.Element {
  const viewport = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [following, setFollowing] = useState(true)
  const [view, setView] = useState<'logs' | 'terminal'>('logs')
  const tabId = useId()
  const showingTerminal = !!terminal && view === 'terminal'
  const selected = computers.find((computer) => computer.id === selectedId)
  const ids = selectedIds ?? (selectedId === null ? [] : [selectedId])
  const selectionKey = ids.join(',')
  const visibleLogs = logs.filter((entry) => !ids.length || ids.includes(entry.computer_id))
  const turtle = selected?.type === 'turtle' && ids.length === 1 ? selected : undefined
  const device = selectedId === null ? '' : `#${selectedId}${selected?.label ? ` · ${selected.label}` : ''}`
  const logsTitle = ids.length > 1 ? `Logs · ${ids.length} selected devices`
    : device ? `Logs · ${device}` : 'All device logs'
  const terminalTitle = turtle ? `Terminal · ${device}` : 'Terminal'

  useEffect(() => {
    if (follow.current && viewport.current)
      viewport.current.scrollTop = viewport.current.scrollHeight
  }, [logs, selectionKey, showingTerminal])

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const resize = new ResizeObserver(() => {
      if (follow.current) element.scrollTop = element.scrollHeight
    })
    resize.observe(element)
    const content = element.querySelector('[role="log"]')
    if (content) resize.observe(content)
    return () => resize.disconnect()
  }, [])

  return (
    <section className="turtle-log-panel" aria-label="Device logs">
      <header>
        <strong>{showingTerminal ? terminalTitle : logsTitle}</strong>
        {terminal && (
          <div className="turtle-log-tabs" role="tablist" aria-label="Bottom panel"
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const next = event.key === 'Home' ? 'logs' : event.key === 'End' ? 'terminal'
                : showingTerminal ? 'logs' : 'terminal'
              setView(next)
              document.getElementById(`${tabId}-${next}`)?.focus()
            }}>
            {(['logs', 'terminal'] as const).map((tab) => (
              <button key={tab} type="button" role="tab" id={`${tabId}-${tab}`}
                aria-selected={view === tab} aria-controls={`${tabId}-${tab}-panel`}
                tabIndex={view === tab ? 0 : -1} onClick={() => setView(tab)}>
                {tab === 'logs' ? 'Logs' : 'Terminal'}
              </button>
            ))}
          </div>
        )}
        {!showingTerminal && <div className="turtle-log-actions">
          <button onClick={() => onSelect(null)}>All devices</button>
          <button
            onClick={() => {
              follow.current = true
              setFollowing(true)
              if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight
            }}
          >
            {following ? 'Following' : 'Latest ↓'}
          </button>
        </div>}
      </header>
      <ScrollArea.Root className="turtle-log-scroll" type="auto" hidden={showingTerminal}
        role={terminal ? 'tabpanel' : undefined} id={terminal ? `${tabId}-logs-panel` : undefined}
        aria-labelledby={terminal ? `${tabId}-logs` : undefined}>
        <ScrollArea.Viewport
          ref={viewport}
          className="turtle-log-viewport"
          tabIndex={0}
          aria-label="Device log history"
          onScroll={() => {
            const element = viewport.current
            if (!element) return
            follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24
            setFollowing(follow.current)
          }}
        >
          <div role="log" aria-live="off" className="turtle-logs">
            {!visibleLogs.length && <p>No recent logs.</p>}
            {visibleLogs.map((entry) => (
              <div key={entry.id} className={`log-${entry.level}`}>
                <time dateTime={entry.timestamp}>
                  {new Date(entry.timestamp).toLocaleTimeString()}
                </time>{' '}
                #{entry.computer_id} [{entry.level}] {entry.message}
              </div>
            ))}
          </div>
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar orientation="vertical" className="log-scrollbar">
          <ScrollArea.Thumb className="log-scroll-thumb" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>
      {terminal && (
        <div className="turtle-terminal" role="tabpanel" id={`${tabId}-terminal-panel`}
          aria-labelledby={`${tabId}-terminal`} hidden={!showingTerminal}>
          <TurtleTerminal key={`${terminal.key}:${selectionKey}`} scope={terminal} turtle={turtle} />
        </div>
      )}
    </section>
  )
}
