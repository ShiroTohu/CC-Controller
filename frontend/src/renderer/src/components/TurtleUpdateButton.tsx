import { IconDownload } from '@tabler/icons-react'
import type { ComputerData } from '../lib/worldState'
import { controllerUpdateBlocker, hasControllerUpdate, useControllerUpdates } from '../hooks/useControllerUpdates'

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
  const scope = { ownerId, live, worldId, dimension }
  const { result, update } = useControllerUpdates(scope)
  const { busy = false, error = '', ids = [], accepted = false } = result ?? {}
  const targets = computers.filter(hasControllerUpdate)
  const waitingForReconnect =
    accepted &&
    (!live ||
      ids.some((id) => !computers.some((row) => row.id === id && row.online && row.update_control)))
  if (!targets.length && !busy && !error && !waitingForReconnect) return null

  const blockers = targets.map((row) => controllerUpdateBlocker(row, scope))
  const ready = blockers.some((reason) => !reason)
  const reason = ready
    ? targets.some((row) => row.type === 'gps')
      ? 'Update and reboot; GPS broadcasting briefly stops during reboot. Coordinates and credentials are preserved.'
      : 'Install controller update and reboot; maps and configuration are preserved'
    : blockers[0] ||
      (waitingForReconnect
        ? 'Waiting for the controller to reconnect'
        : 'No updates currently reported; see the update error below')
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
        disabled={busy || !ready}
        aria-busy={busy}
        title={
          busy ? 'Requesting update; waiting for acknowledgement' : (compact && error) || reason
        }
        onClick={() => void update(targets)}
      >
        <IconDownload size={compact ? 18 : 16} aria-hidden="true" />
        {!compact && `Update${targets.length > 1 ? ` (${targets.length})` : ''}`}
      </button>
      {error && (
        <p className={compact ? 'explorer-update-result' : undefined} role="status">
          {error}
        </p>
      )}
    </div>
  )
}
