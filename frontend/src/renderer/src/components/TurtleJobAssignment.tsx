import { useId, useState } from 'react'
import { useAuthRequest } from '../hooks/useAuthRequest'
import type { JobMode } from '../lib/viewportMode'
import '../assets/turtle-job-assignment.css'

export type TurtleAssignmentJob = {
  id: string | number
  kind: JobMode
  name: string
  assignedTurtleIds: readonly number[]
  /** Reason assignment changes are unavailable for this job. */
  unavailable?: string
}

export type TurtleJobAssignment = {
  jobs: readonly TurtleAssignmentJob[]
  pending?: boolean
  unavailable?: string
  /** Records an assignment. Starting the job is a separate action. */
  onAssign: (job: TurtleAssignmentJob, turtleId: number) => void | Promise<void>
  onAssignMany?: (job: TurtleAssignmentJob, turtleIds: readonly number[]) => Promise<void>
  onUnassign?: (job: TurtleAssignmentJob, turtleId: number) => void | Promise<void>
}

const kindLabels: Record<JobMode, string> = {
  mining: 'Mine',
  build: 'Build',
  pathfinding: 'Pathfinding'
}

function jobKey(job: TurtleAssignmentJob): string {
  return JSON.stringify([job.kind, job.id])
}

function jobLabel(job: TurtleAssignmentJob): string {
  return `${kindLabels[job.kind]} · ${job.name}`
}

export function TurtleJobAssignmentPanel({
  turtleIds,
  assignment,
  unavailable
}: {
  turtleIds: readonly number[]
  assignment?: TurtleJobAssignment
  unavailable?: string
}): React.JSX.Element {
  const selectId = useId()
  const noticeId = useId()
  const [choice, setChoice] = useState('')
  const request = useAuthRequest()
  const multiple = turtleIds.length > 1
  const jobs = (assignment?.jobs ?? []).filter((job) => !multiple || job.kind === 'pathfinding')
  const assignedToSelection = (job: TurtleAssignmentJob): boolean =>
    turtleIds.every((id) => job.assignedTurtleIds.includes(id))
  const assigned = jobs.filter(assignedToSelection)
  const candidates = jobs.filter((job) => !assignedToSelection(job))
  const selected = candidates.find((job) => jobKey(job) === choice)
  const blocked = unavailable || assignment?.unavailable
  const pending = request.pending || assignment?.pending
  const notice =
    blocked ||
    (pending && 'Saving job assignment…') ||
    (choice && !selected && 'The chosen job is no longer available to assign in this view.') ||
    selected?.unavailable ||
    (!selected && request.message) ||
    (!jobs.length && (multiple ? 'No shared Pathfinding jobs in this world and dimension.'
      : 'No Mine, Build, or Pathfinding jobs in this world and dimension.')) ||
    (!candidates.length && (multiple ? 'These turtles are already assigned to every available Pathfinding job.'
      : 'This turtle is assigned to every job in this world and dimension.'))

  const changeAssignment = (job: TurtleAssignmentJob, action: 'assign' | 'unassign'): void => {
    if (!assignment || !turtleIds.length || blocked || pending || job.unavailable) return
    void request.run(
      async () => {
        if (action === 'unassign') await assignment.onUnassign?.(job, turtleIds[0])
        else if (multiple) await assignment.onAssignMany?.(job, turtleIds)
        else await assignment.onAssign(job, turtleIds[0])
        if (action === 'assign' && request.active()) setChoice('')
      },
      action === 'assign' ? `Assigned to ${job.name}.` : `Unassigned from ${job.name}.`
    )
  }

  return (
    <section className="turtle-job-assignment" aria-label="Job assignments">
      <label htmlFor={selectId}>Assign to</label>
      <div className="turtle-job-assignment-picker">
        <select
          id={selectId}
          value={selected ? choice : ''}
          aria-describedby={notice ? noticeId : undefined}
          disabled={!!blocked || !!pending || !candidates.length}
          onChange={(event) => setChoice(event.currentTarget.value)}
        >
          <option value="">{multiple ? 'Choose a shared Pathfinding job' : 'Choose an existing job'}</option>
          {candidates.map((job) => (
            <option key={jobKey(job)} value={jobKey(job)}>
              {jobLabel(job)}
              {job.unavailable ? ' (unavailable)' : ''}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!selected || !!selected.unavailable || !!blocked || !!pending}
          onClick={() => {
            if (selected) changeAssignment(selected, 'assign')
          }}
        >
          {multiple ? 'Assign all' : 'Assign'}
        </button>
      </div>
      {notice && (
        <p id={noticeId} role="status">
          {notice}
        </p>
      )}
      {request.error && <p role="alert">{request.error}</p>}
      {!!assigned.length && (
        <details>
          <summary>
            {assigned.length === 1
              ? `Assigned: ${jobLabel(assigned[0])}`
              : `${assigned.length} assigned jobs`}
          </summary>
          <ul>
            {assigned.map((job) => (
              <li key={jobKey(job)}>
                <span>{jobLabel(job)}</span>
                {!multiple && assignment?.onUnassign && (
                  <button
                    type="button"
                    aria-label={`Unassign from ${jobLabel(job)}`}
                    disabled={!!blocked || !!pending || !!job.unavailable}
                    onClick={() => changeAssignment(job, 'unassign')}
                  >
                    Unassign
                  </button>
                )}
                {!multiple && assignment?.onUnassign && job.unavailable && <small>{job.unavailable}</small>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
