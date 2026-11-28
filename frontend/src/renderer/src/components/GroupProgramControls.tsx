import { useState } from 'react'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { api } from '../lib/api'
import { useAuthRequest } from '../hooks/useAuthRequest'

type Result = { computer_id: number; status: string; detail?: string }
const outcomes: Record<string, string> = {
  accepted: 'Start accepted',
  already_running: 'Already running',
  pausing: 'Pausing safely',
  idle: 'Not running'
}

export function GroupProgramControls({
  computers,
  status,
  canControl,
  worldId,
  dimension
}: {
  computers: ComputerData[]
  status: StreamStatus
  canControl: (computer: ComputerData) => boolean
  worldId: number
  dimension: string
}): React.JSX.Element {
  const request = useAuthRequest()
  const [results, setResults] = useState<Result[]>([])
  const unavailable =
    computers.length > 50
      ? 'Select at most 50 turtles for one group command.'
      : status !== 'live' || computers.some((row) => !row.online)
        ? 'All selected turtles must be online; commands are not queued.'
        : computers.some((row) => !canControl(row))
          ? 'You need control permission for every selected turtle.'
          : computers.some((row) => !row.program_control)
            ? 'Update every selected turtle controller to enable shared program controls.'
            : ''
  const busy = computers.some((row) => row.program_status === 'busy')
  const runBlocked =
    busy ||
    computers.some((row) => row.program_status === 'pausing') ||
    computers.every((row) => row.program_status === 'exploring')
  const pauseBlocked = busy || computers.every((row) => row.program_status === 'idle')
  const states = new Set(computers.map((row) => row.program_status || 'Unknown'))
  const command = (action: 'start' | 'pause'): void => {
    if (unavailable || (action === 'start' ? runBlocked : pauseBlocked)) return
    void request.run(async () => {
      setResults([])
      const query = new URLSearchParams({ world_id: String(worldId), dimension })
      const response = await api<{ results: Result[] }>(
        `/computers/program-batch?${query}`,
        'POST',
        {
          computer_ids: computers.map((row) => row.id),
          program: 'explorer',
          action
        }
      )
      if (request.active()) setResults(response.results)
    })
  }
  return (
    <section className="turtle-program-controls" aria-label="Run selected turtle programs">
      <label>
        Run program
        <select
          aria-label="Program"
          disabled={!!unavailable || request.pending}
          defaultValue="explorer"
        >
          <option value="explorer">World explorer</option>
        </select>
      </label>
      <div className="program-actions">
        <button
          type="button"
          disabled={!!unavailable || request.pending || runBlocked}
          onClick={() => command('start')}
        >
          Run all
        </button>
        <button
          type="button"
          disabled={!!unavailable || request.pending || pauseBlocked}
          onClick={() => command('pause')}
        >
          Pause all
        </button>
        <span>{states.size === 1 ? [...states][0] : 'Mixed states'}</span>
      </div>
      {unavailable && <p role="status">{unavailable}</p>}
      {busy && !unavailable && <p role="status">A selected turtle is busy with another action.</p>}
      {request.pending && (
        <p role="status">Waiting for acknowledgements from {computers.length} turtles…</p>
      )}
      {request.error && <p role="alert">{request.error}</p>}
      {!!results.length && (
        <div role="status" className="group-program-results">
          <strong>
            {results.filter((result) => result.status !== 'error').length}/{results.length}{' '}
            acknowledged
          </strong>
          <ul>
            {results.map((result) => (
              <li key={result.computer_id}>
                #{result.computer_id}{' '}
                {computers.find((row) => row.id === result.computer_id)?.label || ''}:{' '}
                {result.detail || outcomes[result.status] || result.status}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p>
        Applies to this selection at click time. Changing selection does not cancel requests already
        sent.
      </p>
    </section>
  )
}
