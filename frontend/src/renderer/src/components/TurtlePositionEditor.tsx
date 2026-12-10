import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { IconCompass, IconLock, IconLockOpen } from '@tabler/icons-react'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { api } from '../lib/api'
import { useAuthRequest } from '../hooks/useAuthRequest'
import { CopyInput } from './CopyInput'
import { MiningPanelSection } from './MiningPanelSection'
import '../assets/mining-focus-panel.css'
import '../assets/turtle-details-panel.css'

type Position = Pick<ComputerData, 'x' | 'y' | 'z' | 'direction'>
type ManualResult = { status: string; session_id: string; position?: Position | null }
type PositionDraft = { x: string; y: string; z: string; direction: string; submitted: boolean }
const axes = ['x', 'y', 'z'] as const
const axisLimits = { x: 30000000, y: 2048, z: 30000000 }
const directions = ['north', 'east', 'south', 'west']

function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z && a.direction === b.direction
}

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
  const [draft, setDraft] = useState<PositionDraft | null>(null)
  const [confirmed, setConfirmed] = useState<{ before: Position; position: Position } | null>(null)
  const [message, setMessage] = useState('')
  const firstCoordinate = useRef<HTMLInputElement>(null)
  const lock = useRef<HTMLButtonElement>(null)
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

  // An acknowledgement can arrive before the world stream renders the corrected pose.
  const waitingForTelemetry = !!confirmed && samePosition(confirmed.before, computer)
  const position = waitingForTelemetry ? confirmed.position : computer
  useEffect(() => {
    if (confirmed && !waitingForTelemetry) setConfirmed(null)
  }, [waitingForTelemetry, confirmed])
  useEffect(() => {
    if (unavailable && !request.pending) setDraft(null)
  }, [unavailable, request.pending])

  const editing = draft !== null
  useLayoutEffect(() => {
    if (editing) {
      firstCoordinate.current?.focus()
      firstCoordinate.current?.select()
    }
  }, [editing])

  const direction = draft?.direction ?? position.direction
  const directionValue = direction && directions.includes(direction) ? direction : ''
  const lockLabel = request.pending
    ? 'Applying correction…'
    : editing
      ? 'Apply correction and lock position'
      : 'Unlock position'
  const blocked = !!unavailable || request.pending
  const lockTitle =
    (!request.pending && unavailable) || (editing && !blocked ? `${lockLabel} (Esc to cancel)` : lockLabel)
  const LockIcon = editing ? IconLockOpen : IconLock

  const unlock = (): void => {
    setMessage('')
    setDraft({
      x: String(position.x),
      y: String(position.y),
      z: String(position.z),
      direction: directionValue || 'north',
      submitted: false
    })
  }
  const apply = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (!draft || unavailable || request.pending) return
    const corrected = {
      x: Number(draft.x),
      y: Number(draft.y),
      z: Number(draft.z),
      direction: draft.direction
    }
    if (samePosition(corrected, position)) {
      setDraft(null)
      return
    }
    setDraft({ ...draft, submitted: true })
    setMessage('')
    void request.run(async () => {
      if (
        !axes.every(
          (axis) =>
            draft[axis].trim() &&
            Number.isSafeInteger(corrected[axis]) &&
            Math.abs(corrected[axis]) <= axisLimits[axis]
        )
      )
        throw new Error('Enter whole-number coordinates within world bounds.')

      let token: string | undefined
      try {
        const lease = await api<ManualResult>(endpoint, 'POST', { action: 'begin' })
        token = lease.session_id
        if (lease.status !== 'ready') throw new Error('Turtle did not confirm an idle state.')
        const latest = active.current
        if (
          !request.active() ||
          !latest.canControl ||
          !latest.computer.online ||
          !latest.computer.manual_control ||
          latest.status !== 'live'
        )
          return
        const result = await api<ManualResult>(endpoint, 'POST', {
          action: 'calibrate',
          session_id: token,
          position: corrected
        })
        if (result.status !== 'ok')
          throw new Error(
            'Position correction was not confirmed. Check the reported position before trying again.'
          )
        if (request.active()) {
          setConfirmed({ before: latest.computer, position: result.position ?? corrected })
          setDraft(null)
          setMessage('Position correction acknowledged. The program remains stopped.')
        }
      } finally {
        if (token) {
          try {
            await api(endpoint, 'POST', { action: 'end', session_id: token })
          } catch {
            if (request.active())
              setMessage((current) =>
                `${current} Control release was not confirmed; wait 15 seconds before another action.`.trim()
              )
          }
        }
      }
    })
  }

  return (
    <div
      className="turtle-position-editor"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !editing || request.pending) return
        event.preventDefault()
        event.stopPropagation()
        setDraft(null)
        setMessage('')
        lock.current?.focus()
      }}
    >
      <MiningPanelSection
        title="Position"
        summary={
          <span className="position-summary">
            {position.x}, {position.y}, {position.z}
          </span>
        }
        defaultOpen
      >
        <form
          className="position-row"
          aria-label="Turtle position"
          data-editing={editing}
          onSubmit={apply}
        >
          <div className="position-coordinate-fields">
            {axes.map((axis) => (
              <label key={axis}>
                {axis.toUpperCase()}
                <input
                  ref={axis === 'x' ? firstCoordinate : undefined}
                  aria-label={`${axis.toUpperCase()} coordinate`}
                  title={`${axis.toUpperCase()}: ${draft?.[axis] ?? position[axis]}`}
                  type="number"
                  step={1}
                  min={-axisLimits[axis]}
                  max={axisLimits[axis]}
                  required={editing}
                  readOnly={!editing || blocked}
                  tabIndex={editing ? undefined : -1}
                  value={draft?.[axis] ?? position[axis]}
                  onChange={(event) => {
                    const value = event.currentTarget.value
                    setDraft((current) => current && { ...current, [axis]: value })
                  }}
                />
              </label>
            ))}
          </div>
          <label className="position-direction" title={directionValue || 'Unknown direction'}>
            <IconCompass size={14} aria-hidden="true" />
            <select
              aria-label="Direction"
              disabled={!editing || blocked}
              value={directionValue}
              onChange={(event) => {
                const direction = event.currentTarget.value
                setDraft((current) => current && { ...current, direction })
              }}
            >
              {!directionValue && (
                <option value="" aria-label="Unknown direction">
                  ?
                </option>
              )}
              {directions.map((direction) => (
                <option key={direction} value={direction} aria-label={direction}>
                  {direction[0].toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <button
            ref={lock}
            type={editing ? 'submit' : 'button'}
            className="position-lock"
            aria-label={lockLabel}
            title={lockTitle}
            disabled={blocked}
            onClick={(event) => {
              if (!editing) {
                event.preventDefault()
                unlock()
              }
            }}
          >
            <LockIcon size={16} aria-hidden="true" />
          </button>
        </form>
        {editing && !blocked && (
          <small>Correct stored coordinates only. Esc to cancel.</small>
        )}
        {unavailable && !request.pending && <small role="status">{unavailable}</small>}
        {draft?.submitted && request.error && <small role="alert">{request.error}</small>}
        {message && <small role="status">{message}</small>}
        <div className="turtle-teleport-command">
          <CopyInput
            label="Teleport to turtle"
            value={`/tp @s ${position.x} ${position.y} ${position.z}`}
            title="Run in Minecraft in the turtle's dimension."
          />
        </div>
      </MiningPanelSection>
    </div>
  )
}
