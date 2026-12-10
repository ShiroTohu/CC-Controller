import type { ReactNode } from 'react'
import type { MiningJob } from '../hooks/useMiningJobs'

export function JobProgress({
  label,
  countLabel,
  done,
  total,
  children
}: {
  label: string
  countLabel: string
  done: number
  total: number
  children?: ReactNode
}): React.JSX.Element {
  const completed = Math.min(done, total)
  const percent = total ? Math.floor((100 * completed) / total) : 0
  return (
    <section className="mining-focus-progress" aria-label={label}>
      <div className="mining-focus-progress-label">
        <span>
          <strong>{completed.toLocaleString()}</strong> / {total.toLocaleString()} blocks
        </span>
        <strong>{percent}%</strong>
      </div>
      <progress aria-label={countLabel} max={Math.max(1, total)} value={completed} />
      {children}
    </section>
  )
}

export function MiningJobProgress({
  job
}: {
  job: Pick<MiningJob, 'mined' | 'skipped' | 'total'>
}): React.JSX.Element {
  return (
    <JobProgress
      label="Mining progress"
      countLabel="Resolved blocks"
      done={job.mined + job.skipped}
      total={job.total}
    >
      {!!job.skipped && (
        <small>
          {job.mined.toLocaleString()} mined · {job.skipped.toLocaleString()} skipped
        </small>
      )}
    </JobProgress>
  )
}
