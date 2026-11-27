import { useEffect, useState } from 'react'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'

export function TurtleDiagnostics({
  computers,
  status,
  selectedId,
  onSelect,
  onFocus
}: {
  computers: ComputerData[]
  status: StreamStatus
  selectedId: number | null
  onSelect: (id: number | null) => void
  onFocus: (computer: ComputerData) => void
}): React.JSX.Element {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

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
                {computer.exploration_status && <span>Planner: {computer.exploration_status}</span>}
                {computer.exploration_reason && <span>{computer.exploration_reason}</span>}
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
    </aside>
  )
}
