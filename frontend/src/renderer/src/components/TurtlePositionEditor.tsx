import { useRef, useState } from 'react'
import * as Collapsible from '@radix-ui/react-collapsible'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { api } from '../lib/api'
import { useAuthRequest } from '../hooks/useAuthRequest'

type Lease = { status: string; session_id: string }

export function TurtlePositionEditor({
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
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [position, setPosition] = useState({
    x: String(computer.x),
    y: String(computer.y),
    z: String(computer.z),
    direction: computer.direction || 'north'
  })
  const request = useAuthRequest()
  const active = useRef({ computer, status, canControl })
  active.current = { computer, status, canControl }
  const unavailable = !canControl
    ? 'You do not have permission to control this turtle.'
    : status !== 'live' || !computer.online
      ? 'Turtle offline; corrections are not queued.'
      : !computer.manual_control
        ? 'Update the turtle controller to correct its position.'
        : computer.program_status !== 'idle'
          ? 'Pause the program and exit manual control before editing position.'
          : ''
  const endpoint = `/computers/${computer.id}/manual?${new URLSearchParams({ world_id: String(worldId), dimension })}`
  return (
    <Collapsible.Root
      className="turtle-position-editor"
      open={open}
      onOpenChange={(value) => {
        if (request.pending) return
        if (value) {
          setPosition({
            x: String(computer.x),
            y: String(computer.y),
            z: String(computer.z),
            direction: computer.direction || 'north'
          })
          setMessage('')
        }
        setOpen(value)
      }}
    >
      <Collapsible.Trigger type="button" disabled={request.pending}>
        Edit position
      </Collapsible.Trigger>
      <Collapsible.Content>
        <p>
          Correct stored coordinates and facing for drift/debugging. This does not move the turtle
          or relocate existing map blocks.
        </p>
        {unavailable && <p role="status">{unavailable}</p>}
        <form
          aria-label="Correct turtle position"
          onSubmit={(event) => {
            event.preventDefault()
            if (unavailable) return
            const corrected = {
              x: Number(position.x),
              y: Number(position.y),
              z: Number(position.z),
              direction: position.direction
            }
            void request.run(async () => {
              if (
                ![corrected.x, corrected.y, corrected.z].every(Number.isSafeInteger) ||
                Math.abs(corrected.x) > 30000000 ||
                Math.abs(corrected.z) > 30000000 ||
                Math.abs(corrected.y) > 2048
              )
                throw new Error('Enter whole-number coordinates within world bounds.')
              setMessage('')
              let token: string | undefined
              try {
                const lease = await api<Lease>(endpoint, 'POST', { action: 'begin' })
                token = lease.session_id
                if (lease.status !== 'ready')
                  throw new Error('Turtle did not confirm an idle state.')
                if (
                  !request.active() ||
                  !active.current.canControl ||
                  !active.current.computer.online ||
                  active.current.status !== 'live'
                )
                  return
                const result = await api<Lease>(endpoint, 'POST', {
                  action: 'calibrate',
                  session_id: token,
                  position: corrected
                })
                if (result.status !== 'ok')
                  throw new Error(
                    'Position correction was not confirmed. Check the reported position before trying again.'
                  )
                if (request.active())
                  setMessage('Position correction acknowledged. The program remains stopped.')
              } finally {
                if (token)
                  try {
                    await api(endpoint, 'POST', { action: 'end', session_id: token })
                  } catch {
                    if (request.active())
                      setMessage(
                        (current) =>
                          current +
                          ' Control release was not confirmed; wait 15 seconds before another action.'
                      )
                  }
              }
            })
          }}
        >
          <fieldset disabled={Boolean(unavailable) || request.pending}>
            <div className="position-coordinate-fields">
              {(['x', 'y', 'z'] as const).map((axis) => (
                <label key={axis}>
                  {axis.toUpperCase()}
                  <input
                    aria-label={`Corrected ${axis.toUpperCase()}`}
                    type="number"
                    step={1}
                    min={axis === 'y' ? -2048 : -30000000}
                    max={axis === 'y' ? 2048 : 30000000}
                    required
                    value={position[axis]}
                    onChange={(event) => {
                      const value = event.currentTarget.value
                      setPosition((current) => ({ ...current, [axis]: value }))
                    }}
                  />
                </label>
              ))}
            </div>
            <label>
              Facing
              <select
                aria-label="Corrected facing"
                value={position.direction}
                onChange={(event) => {
                  const value = event.currentTarget.value
                  setPosition((current) => ({ ...current, direction: value }))
                }}
              >
                {['north', 'east', 'south', 'west'].map((direction) => (
                  <option key={direction} value={direction}>
                    {direction}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit">{request.pending ? 'Applying…' : 'Apply correction'}</button>
          </fieldset>
        </form>
        {request.error && <p role="alert">{request.error}</p>}
        {message && <p role="status">{message}</p>}
      </Collapsible.Content>
    </Collapsible.Root>
  )
}
