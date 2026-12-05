import { useEffect, useRef, useState } from 'react'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { api } from '../lib/api'

type ProgramResponse = { status: 'accepted' | 'already_running' | 'pausing' | 'idle' }

export function ProgramControls({
  computer,
  status,
  canControl,
  worldId,
  dimension
}: {
  computer: ComputerData
  status: StreamStatus
  canControl: boolean
  worldId: number
  dimension: string
}): React.JSX.Element {
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const generation = useRef(0)
  const inFlight = useRef(false)
  useEffect(
    () => () => {
      generation.current++
    },
    []
  )
  const unavailable =
    computer.program_status === 'manual'
      ? 'Exit manual control before running a program.'
      : status !== 'live' || !computer.online
        ? 'Turtle offline; commands are not queued.'
        : !canControl
          ? 'You do not have permission to control this turtle.'
          : !computer.program_control
            ? 'Update the turtle controller to enable remote programs.'
            : ''
  const request = async (action: 'start' | 'pause'): Promise<void> => {
    if (inFlight.current || unavailable) return
    inFlight.current = true
    const current = ++generation.current
    setPending(true)
    setMessage('Waiting for turtle acknowledgement…')
    try {
      const query = new URLSearchParams({ world_id: String(worldId), dimension })
      const result = await api<ProgramResponse>(
        `/computers/${computer.id}/program?${query}`,
        'POST',
        { program: 'explorer', action }
      )
      if (current === generation.current)
        setMessage(
          {
            accepted: 'Explorer start accepted by turtle.',
            already_running: 'Explorer is already running.',
            pausing: 'Pausing safely after the current action…',
            idle: 'Explorer is not running.'
          }[result.status]
        )
    } catch (error) {
      if (current === generation.current)
        setMessage(error instanceof Error ? error.message : 'Could not confirm program request.')
    } finally {
      inFlight.current = false
      if (current === generation.current) setPending(false)
    }
  }
  return (
    <section className="turtle-program-controls" aria-label="Run turtle program">
      <label>
        Run program
        <select
          aria-label="Program"
          disabled={Boolean(unavailable) || pending}
          defaultValue="explorer"
        >
          <option value="explorer">World explorer</option>
        </select>
      </label>
      <div className="program-actions">
        <button
          type="button"
          onClick={() => void request('start')}
          disabled={
            Boolean(unavailable) ||
            pending ||
            ['exploring', 'pausing', 'busy', 'manual'].includes(computer.program_status || '')
          }
        >
          Run
        </button>
        <button
          type="button"
          onClick={() => void request('pause')}
          disabled={
            Boolean(unavailable) ||
            pending ||
            computer.program_status === 'idle' ||
            computer.program_status === 'busy' ||
            computer.program_status === 'manual'
          }
        >
          Pause
        </button>
        <span>{computer.program_status || 'Unknown state'}</span>
      </div>
      <p role="status">{unavailable || message}</p>
    </section>
  )
}
