import { useEffect, useRef, useState } from 'react'
import type { MiningRecoveryAction } from '../hooks/useMiningJobs'
import { api, APIError } from '../lib/api'
import { formatMinePoint } from '../lib/mineSelection'

export function MiningRecoveryControls({
  jobId,
  scope,
  disabled,
  onAbandon
}: {
  jobId: number
  scope: string
  disabled: boolean
  onAbandon: (action: MiningRecoveryAction) => void
}): React.JSX.Element {
  const [action, setAction] = useState<MiningRecoveryAction>()
  const [checking, setChecking] = useState(false)
  const [message, setMessage] = useState('')
  const request = useRef<object | null>(null)
  useEffect(
    () => () => {
      request.current = null
    },
    []
  )

  const check = async (): Promise<void> => {
    if (disabled || request.current) return
    const ticket = {}
    request.current = ticket
    setChecking(true)
    setAction(undefined)
    setMessage('')
    try {
      const { job_token, action_token, sequence, kind, target } = await api<MiningRecoveryAction>(
        `/mining/jobs/${jobId}/reconcile?${scope}`
      )
      if (request.current === ticket) setAction({ job_token, action_token, sequence, kind, target })
    } catch (error) {
      if (request.current !== ticket) return
      setMessage(
        error instanceof APIError && error.status === 409
          ? 'No uncertain action to resolve for this job.'
          : `Could not check recovery: ${error instanceof Error ? error.message : 'Request failed.'}`
      )
    } finally {
      if (request.current === ticket) {
        request.current = null
        setChecking(false)
      }
    }
  }

  return (
    <section aria-label={`Recovery for job ${jobId}`}>
      <button type="button" disabled={disabled || checking} onClick={() => void check()}>
        {checking ? 'Checking recovery…' : 'Check recovery'}
      </button>
      {message && <p role="status">{message}</p>}
      {action && (
        <div className="mining-review">
          <p>
            Uncertain action: {action.kind.replaceAll('_', ' ')}
            {action.target && ` at ${formatMinePoint(action.target)}`}.
          </p>
          <p>
            The outcome is unknown. Abandoning this action means it will not be retried. The server
            must verify that the updated controller has no action in flight before it accepts the
            abandonment.
          </p>
          <div className="mining-actions">
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setAction(undefined)
                onAbandon(action)
              }}
            >
              Abandon uncertain action
            </button>
            <button type="button" onClick={() => setAction(undefined)}>
              Close recovery
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
