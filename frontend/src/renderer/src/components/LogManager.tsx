import { useState } from 'react'
import type { ComponentProps } from 'react'
import { TurtleLogPanel } from './TurtleLogPanel'

/** View-only access to the existing account/world-scoped live log buffer. */
export function LogManager({
  active,
  logs,
  ...panel
}: ComponentProps<typeof TurtleLogPanel> & { active: boolean }): React.JSX.Element | null {
  const [search, setSearch] = useState('')
  const [level, setLevel] = useState('all')
  if (!active) return null
  const query = search.trim().toLowerCase()
  const filtered = logs.filter(
    (entry) =>
      (level === 'all' || entry.level === level) &&
      (!query || `${entry.message} #${entry.computer_id}`.toLowerCase().includes(query))
  )
  return (
    <section className="log-manager-workspace" aria-label="Log manager">
      <header className="log-manager-filters">
        <strong>Log manager</strong>
        <input
          type="search"
          aria-label="Search logs"
          placeholder="Search messages or device IDs…"
          maxLength={200}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        <select
          aria-label="Log level"
          value={level}
          onChange={(event) => setLevel(event.currentTarget.value)}
        >
          <option value="all">All levels</option>
          <option value="debug">Debug</option>
          <option value="info">Info</option>
          <option value="warning">Warning</option>
          <option value="error">Error</option>
        </select>
      </header>
      <TurtleLogPanel {...panel} logs={filtered} />
    </section>
  )
}
