import { useEffect, useRef, useState } from 'react'
import * as ScrollArea from '@radix-ui/react-scroll-area'
import type { ComputerData, TurtleLog } from '../lib/worldState'

export function TurtleLogPanel({
  logs,
  computers,
  selectedId,
  selectedIds,
  onSelect
}: {
  logs: TurtleLog[]
  computers: ComputerData[]
  selectedId: number | null
  selectedIds?: number[]
  onSelect: (id: number | null) => void
}): React.JSX.Element {
  const viewport = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [following, setFollowing] = useState(true)
  const selected = computers.find((computer) => computer.id === selectedId)
  const ids = selectedIds ?? (selectedId === null ? [] : [selectedId])
  const selectionKey = ids.join(',')
  const visibleLogs = logs.filter((entry) => !ids.length || ids.includes(entry.computer_id))

  useEffect(() => {
    if (follow.current && viewport.current)
      viewport.current.scrollTop = viewport.current.scrollHeight
  }, [logs, selectionKey])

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
        <strong>
          {ids.length > 1
            ? `Logs · ${ids.length} selected devices`
            : selectedId === null
              ? 'All device logs'
              : `Logs · #${selectedId}${selected?.label ? ` · ${selected.label}` : ''}`}
        </strong>
        <div className="turtle-log-actions">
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
        </div>
      </header>
      <ScrollArea.Root className="turtle-log-scroll" type="auto">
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
    </section>
  )
}
