import { useEffect, useState } from 'react'
import { GpsLayoutPreview } from './GpsLayoutPreview'
import { useAuthRequest } from '../hooks/useAuthRequest'
import { api } from '../lib/api'
import type { ComputerData } from '../lib/worldState'
import type { GPSRole, GPSRotation } from '../lib/gpsLayout'

export function GpsRotationPanel({
  computer,
  computers,
  worldId,
  dimension,
  ownerId,
  onConfirmed
}: {
  computer: ComputerData
  computers: ComputerData[]
  worldId?: number
  dimension: string
  ownerId?: number
  onConfirmed?: () => void
}): React.JSX.Element {
  const request = useAuthRequest()
  const [rotation, setRotation] = useState<GPSRotation>(computer.gps_rotation || 0)
  const [submitted, setSubmitted] = useState<number>()
  const hosts = computers.filter(
    (c) =>
      c.type === 'gps' &&
      !!computer.gps_setup_id &&
      c.gps_setup_id === computer.gps_setup_id &&
      c.owner_id === computer.owner_id
  )
  const connected = hosts
    .filter((c) => c.online)
    .map((c) => c.gps_role)
    .filter((r): r is GPSRole => !!r)
  const revision = computer.gps_revision || 0
  const applied =
    revision > 0 &&
    hosts.length === 4 &&
    hosts.every((c) => !c.gps_pending && c.gps_applied_revision === revision)
  const busy =
    request.pending ||
    hosts.some((c) => c.gps_pending) ||
    (submitted !== undefined && revision < submitted)
  const canSubmit =
    hosts.length === 4 &&
    connected.length === 4 &&
    hosts.every((c) => c.gps_config_control) &&
    (ownerId === undefined || ownerId === computer.owner_id)
  useEffect(() => {
    setRotation(computer.gps_rotation || 0)
  }, [computer.gps_rotation])
  useEffect(() => {
    if (submitted !== undefined && revision >= submitted && applied) onConfirmed?.()
  }, [submitted, revision, applied, onConfirmed])
  return (
    <section className="gps-rotation-panel" aria-label="GPS rotation settings">
      <h3>Verify computer rotation</h3>
      <GpsLayoutPreview
        rotation={rotation}
        center={computer.gps_center}
        connectedRoles={connected}
        onRotate={() => setRotation(((rotation + 90) % 360) as GPSRotation)}
        rotationDisabled={busy}
      />
      {busy && (
        <p role="status">
          Applying rotation ·{' '}
          {hosts.filter((c) => c.gps_applied_revision === (submitted ?? revision)).length} of 4
          confirmed
        </p>
      )}
      {!canSubmit && <p>Connect and update all four GPS computers to change rotation.</p>}
      {request.error && <p role="alert">{request.error}</p>}
      <div className="enrollment-modal-actions">
        <button
          type="button"
          className="gps-confirm-rotation"
          disabled={!canSubmit || busy}
          onClick={() => {
            void request.run(async () => {
              const query = new URLSearchParams({ world_id: String(worldId), dimension })
              const result = await api<{ revision: number }>(
                `/computers/${computer.id}/gps-rotation?${query}`,
                'POST',
                { rotation, expected_revision: revision }
              )
              if (request.active()) setSubmitted(result.revision)
            })
          }}
        >
          {busy ? 'Applying…' : 'Confirm rotation'}
        </button>
        {applied && !busy && (
          <span className="gps-host-ready" role="status">
            Rotation confirmed
          </span>
        )}
      </div>
    </section>
  )
}
