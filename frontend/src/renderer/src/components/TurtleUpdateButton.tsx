import { useRef, useState } from 'react'
import { IconDownload } from '@tabler/icons-react'
import type { ComputerData } from '../lib/worldState'
import { api } from '../lib/api'

// Row and panel buttons may target the same device at the same time.
const updatingComputerIds = new Set<number>()

export function TurtleUpdateButton({
  computers,
  ownerId,
  live,
  worldId,
  dimension,
  compact = false
}: {
  computers: ComputerData[]
  ownerId?: number
  live: boolean
  worldId: number
  dimension: string
  compact?: boolean
}): React.JSX.Element | null {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('')
  const pending = useRef(false)
  const requestedIds = useRef<number[]>([])
  const [accepted, setAccepted] = useState(false)
  const targets = computers.filter(
    (row) => ['turtle', 'gps'].includes(row.type) && row.update_available
  )
  if (!targets.length && !busy && !message) return null
  if (
    accepted &&
    !busy &&
    !targets.length &&
    live &&
    requestedIds.current.length &&
    requestedIds.current.every((id) =>
      computers.some((row) => row.id === id && row.online && row.update_control)
    )
  )
    return null
  const supported = targets.every((row) => row.update_control)
  const owned = targets.every((row) => row.owner_id === ownerId)
  const idle = targets.every((row) => row.online && row.program_status === 'idle')
  const reason = !owned
    ? 'Only device owners can install updates'
    : !supported
      ? 'Update this device manually once to enable website updates'
      : !live || !idle
        ? 'Pause the selected devices and wait for them to be online and idle'
        : targets.some((row) => row.type === 'gps')
          ? 'Update and reboot; GPS broadcasting briefly stops during reboot. Coordinates and credentials are preserved.'
          : 'Install controller update and reboot; maps and configuration are preserved'
  const update = async (): Promise<void> => {
    if (
      pending.current ||
      !live ||
      !owned ||
      !supported ||
      !idle ||
      targets.some((row) => updatingComputerIds.has(row.id))
    )
      return
    for (const row of targets) updatingComputerIds.add(row.id)
    pending.current = true
    setBusy(true)
    setMessage('')
    setAccepted(false)
    requestedIds.current = targets.map((row) => row.id)
    const results: string[] = []
    let successes = 0
    try {
      for (const row of targets) {
        try {
          const scope = new URLSearchParams({ world_id: String(worldId), dimension })
          await api(`/computers/${row.id}/update?${scope}`, 'POST')
          successes++
          results.push(`#${row.id}: update accepted; reconnects after installation`)
        } catch (error) {
          results.push(
            `#${row.id}: ${error instanceof Error ? error.message : 'Update unconfirmed; check the turtle before retrying'}`
          )
        }
      }
      setMessage(results.join(' · '))
      setAccepted(successes === targets.length)
    } finally {
      for (const row of targets) updatingComputerIds.delete(row.id)
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <div
      className={compact ? 'explorer-update-control' : 'turtle-update-control'}
      onPointerDown={compact ? (event) => event.stopPropagation() : undefined}
      onClick={compact ? (event) => event.stopPropagation() : undefined}
      onDoubleClick={compact ? (event) => event.stopPropagation() : undefined}
      onKeyDown={
        compact
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
            }
          : undefined
      }
    >
      <button
        type="button"
        className={
          compact ? 'device-update-available explorer-update-button' : 'turtle-update-button'
        }
        aria-label={
          compact
            ? `Update ${computers[0]?.type === 'gps' ? 'GPS host' : 'turtle'} #${computers[0]?.id}`
            : undefined
        }
        disabled={busy || !targets.length || !live || !owned || !supported || !idle}
        aria-busy={busy}
        title={
          busy
            ? 'Requesting update; waiting for acknowledgement'
            : compact && message
              ? message
              : !targets.length
                ? 'No updates currently reported; see the update result below'
                : reason
        }
        onClick={() => void update()}
      >
        <IconDownload size={compact ? 18 : 16} aria-hidden="true" />
        {!compact && `Update${targets.length > 1 ? ` (${targets.length})` : ''}`}
      </button>
      {message && (
        <p className={compact ? 'explorer-update-result' : undefined} role="status">
          {message}
        </p>
      )}
    </div>
  )
}
