import { useEffect, useRef, useState } from 'react'
import * as ScrollArea from '@radix-ui/react-scroll-area'
import type { ComputerData, TurtleLog } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'

export function TurtleDiagnostics({
  computers,
  logs,
  status,
  selectedId,
  onSelect,
  onFocus
}: {
  computers: ComputerData[]
  logs: TurtleLog[]
  status: StreamStatus
  selectedId: number | null
  onSelect: (id: number | null) => void
  onFocus: (computer: ComputerData) => void
}): React.JSX.Element {
  const viewport = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [now, setNow] = useState(Date.now())
  const [following, setFollowing] = useState(true)
  const visibleLogs = logs.filter(
    (entry) => selectedId === null || entry.computer_id === selectedId
  )
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (follow.current && viewport.current)
      viewport.current.scrollTop = viewport.current.scrollHeight
  }, [logs, selectedId])

  return (
    <aside className="turtle-diagnostics" aria-label="Turtle diagnostics">
      <header>
        <strong>Turtles</strong>
        <span className={`stream-status ${status}`}>{status}</span>
      </header>
      {status !== 'live' && (
        <p role="status">Live connection unavailable. Positions below are last known.</p>
      )}
      <div className="turtle-list">
        {!computers.length && <p>No turtles registered. Boot a turtle to connect.</p>}
        {computers.map((computer) => {
          const age = Math.max(0, Math.floor((now - Date.parse(computer.last_online)) / 1000))
          return (
            <article key={computer.id} className={selectedId === computer.id ? 'selected' : ''}>
              <button className="turtle-select" onClick={() => onSelect(computer.id)}>
                <strong>{computer.label || `Turtle ${computer.id}`}</strong>
                <span>
                  {status !== 'live' ? 'Unknown' : computer.online ? 'Online' : 'Offline'} · #
                  {computer.id}
                </span>
                <span>
                  {computer.x}, {computer.y}, {computer.z} · {computer.direction || '?'}
                </span>
                <span>Last seen {Number.isFinite(age) ? `${age}s ago` : 'unknown'}</span>
              </button>
              <button
                onClick={() => onFocus(computer)}
                aria-label={`Focus ${computer.label || computer.id}`}
              >
                Focus
              </button>
            </article>
          )
        })}
      </div>
      <header>
        <strong>{selectedId === null ? 'All logs' : `Logs · #${selectedId}`}</strong>
        <button onClick={() => onSelect(null)}>All turtles</button>
        <button
          onClick={() => {
            follow.current = true
            setFollowing(true)
            if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight
          }}
        >
          {following ? 'Following' : 'Latest ↓'}
        </button>
      </header>
      <ScrollArea.Root className="turtle-log-scroll" type="auto">
        <ScrollArea.Viewport
          ref={viewport}
          className="turtle-log-viewport"
          tabIndex={0}
          aria-label="Turtle log history"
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
      <small>Latest 200 received entries · history retained on server</small>
    </aside>
  )
}
