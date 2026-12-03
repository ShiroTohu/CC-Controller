import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { formatMinePoint, minePointKey } from '../lib/mineSelection'
import { corridorApprovalError } from '../lib/miningAccess'
import type { AccessCorridor, AccessEstimate, MiningAccessPreview } from '../lib/miningAccess'
import type { MiningConfirmation } from '../hooks/useMiningJobs'

/** Mounted only for the exact, still-current Mine review. */
export function MiningAccessReview({
  review,
  scope,
  disabled,
  onConfirm
}: {
  review: Extract<MiningConfirmation, { kind: 'mine' }>
  scope: string
  disabled: boolean
  onConfirm: (corridor?: AccessCorridor) => void
}): React.JSX.Element {
  const [enabled, setEnabled] = useState(false)
  const [preview, setPreview] = useState<MiningAccessPreview>()
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  useEffect(
    () => () => {
      generation.current++
    },
    []
  )
  const corridor = preview?.corridor
  const approvalError = corridor ? corridorApprovalError(corridor, review.selection.keep) : ''
  const validApproval =
    enabled && approved && !approvalError && !!preview?.with_corridor && !!corridor

  const previewAccess = async (): Promise<void> => {
    const version = ++generation.current
    setPreview(undefined)
    setApproved(false)
    setError('')
    setBusy(true)
    try {
      const { computer_id, expected_home, selection } = review
      const result = await api<MiningAccessPreview>(`/mining/access-preview?${scope}`, 'POST', {
        computer_id,
        expected_home,
        selection
      })
      if (generation.current === version) setPreview(result)
    } catch (failure) {
      if (generation.current === version)
        setError(failure instanceof Error ? failure.message : 'Could not preview access routes.')
    } finally {
      if (generation.current === version) setBusy(false)
    }
  }
  return (
    <section className="mining-access-review" aria-label="Optional access corridor">
      <label className="mining-access-opt-in">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => {
            generation.current++
            setEnabled(event.currentTarget.checked)
            setPreview(undefined)
            setApproved(false)
            setError('')
            setBusy(false)
          }}
        />
        Allow access tunnels
      </label>
      <small>
        {validApproval
          ? 'This exact corridor is approved for this draft. Confirm and start separately to create a job.'
          : 'No access digs are approved. You can confirm a job that uses only safe air and space cleared by authorized target digs.'}
      </small>
      {enabled && (
        <button type="button" disabled={busy || disabled} onClick={() => void previewAccess()}>
          {busy ? 'Estimating access…' : 'Preview access routes'}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {preview && (
        <>
          <div className="mining-route-estimates">
            <RouteEstimate label="Air-only route" estimate={preview.air_only} />
            <RouteEstimate label="Route with corridor" estimate={preview.with_corridor} />
          </div>
          {corridor && (
            <>
              <details open>
                <summary>
                  Exact corridor: {corridor.cells.length} cells · access dig budget:{' '}
                  {corridor.dig_budget}
                </summary>
                <small>
                  Only the listed host type at each coordinate may be dug. Air cells must stay
                  clear; kept and protected blocks still override access.
                </small>
                <ol className="mining-items mining-corridor-cells">
                  {corridor.cells.map((cell, index) => (
                    <li key={`${minePointKey(cell)}:${index}`}>
                      {formatMinePoint(cell)} · {cell.block_type}
                    </li>
                  ))}
                </ol>
              </details>
              {approvalError && <p role="alert">{approvalError}</p>}
              <button
                type="button"
                disabled={disabled || !!approvalError || !preview.with_corridor}
                onClick={() => setApproved(!approved)}
              >
                {validApproval ? 'Revoke corridor approval' : 'Approve corridor'}
              </button>
            </>
          )}
        </>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => onConfirm(validApproval ? corridor : undefined)}
      >
        {validApproval ? 'Confirm and start with approved corridor' : 'Confirm and start'}
      </button>
    </section>
  )
}

function RouteEstimate({
  label,
  estimate
}: {
  label: string
  estimate: AccessEstimate | null
}): React.JSX.Element {
  return (
    <div>
      <strong>{label}</strong>
      <p>
        {estimate
          ? `${estimate.ore_targets} targets · ${estimate.moves} moves · host-rock digs: ${estimate.host_rock_digs}`
          : 'No estimate available.'}
      </p>
    </div>
  )
}
