import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BatchMineAssignment, BatchMineSaved, useMiningJobs } from '../hooks/useMiningJobs'
import { api, APIError, getCsrfToken } from '../lib/api'
import { deviceName } from '../lib/devicePresentation'
import {
  createMineSelection,
  formatMinePoint,
  minePointKey,
  validMinePoint
} from '../lib/mineSelection'
import type { MinePoint, MiningDraft } from '../lib/mineSelection'
import type { MiningAccessPreview } from '../lib/miningAccess'
import { miningShapeBounds, validateMiningGeometry } from '../lib/miningGeometry'
import { canRemoveMiningJob } from '../lib/miningJobActions'
import type { ComputerData } from '../lib/worldState'
import type { BlockSource } from '../lib/blockStore'
import { MineReviewSelection } from './MiningJobsPanel'

type Area = ReturnType<typeof createMineSelection> & { draft: MiningDraft }
type ReadyTurtle = { id: number; name: string; home: MinePoint }
type Suggestion = { draft: MiningDraft } & (
  | { turtle: ReadyTurtle; moves: number }
  | { message: string }
)

function distanceToArea(home: MinePoint, draft: MiningDraft): number {
  return Math.min(
    ...draft.shapes.map(({ geometry }) => {
      const bounds = miningShapeBounds(geometry)
      if (!bounds) return Infinity
      const { lower, upper } = bounds
      return (
        Math.max(0, lower.x - home.x, home.x - upper.x) +
        Math.max(0, lower.y - home.y, home.y - upper.y) +
        Math.max(0, lower.z - home.z, home.z - upper.z)
      )
    })
  )
}

function hasSameHome(a: MinePoint | undefined, b: MinePoint): boolean {
  return !!a && minePointKey(a) === minePointKey(b)
}

export function MiningBatchAssignment({
  drafts,
  service,
  turtles,
  live,
  selectedId,
  blocks,
  scope,
  world,
  dimension,
  onSaved
}: {
  drafts: readonly MiningDraft[]
  service: ReturnType<typeof useMiningJobs>
  turtles: ComputerData[]
  live: boolean
  selectedId: number | null
  blocks: BlockSource
  scope: string
  world: string
  dimension: string
  onSaved: (saved: BatchMineSaved[]) => void
}): React.JSX.Element {
  const [choices, setChoices] = useState<ReadonlyMap<string, number>>(() => new Map())
  const [review, setReview] = useState<BatchMineAssignment[] | null>(null)
  const [checking, setChecking] = useState<string>()
  const [suggestion, setSuggestion] = useState<Suggestion>()
  const suggestionRequest = useRef<object | null>(null)
  const reviewHeading = useRef<HTMLElement>(null)
  const areas = useMemo(
    () =>
      drafts.map((draft) => ({
        draft,
        ...createMineSelection(draft, validateMiningGeometry(draft.shapes, draft.keep))
      })),
    [drafts]
  )
  const busyTurtles = new Set(
    (service.jobs ?? [])
      .filter(({ status }) => !canRemoveMiningJob(status))
      .map(({ computer_id }) => computer_id)
  )
  const roster = (service.candidates ?? []).map((candidate) => {
    const id = candidate.computer_id
    const turtle = turtles.find((device) => device.id === id)
    const position = turtle && { x: turtle.x, y: turtle.y, z: turtle.z }
    const reason =
      (!candidate.ready && (candidate.reason || 'Unavailable for mining.')) ||
      (busyTurtles.has(id) && 'Already has an unfinished mining job.') ||
      ((!live || !turtle?.online || !position || !validMinePoint(position)) &&
        'Waiting for a valid live position.') ||
      ''
    return {
      id,
      name: turtle ? `${deviceName(turtle)} (#${id})` : `Turtle #${id}`,
      reason,
      home: reason ? undefined : position
    }
  })
  const ready = new Map<number, ReadyTurtle>(
    roster.flatMap(({ id, name, home }) =>
      home && !service.candidateError ? [[id, { id, name, home }]] : []
    )
  )
  const claimed = new Map<number, MiningDraft>()
  const assignments: BatchMineAssignment[] = []
  for (const { draft, selection } of areas) {
    const id = choices.get(draft.id)
    if (id === undefined) continue
    const turtle = ready.get(id)
    if (turtle && selection && !claimed.has(id)) {
      assignments.push({
        draft,
        request: { kind: 'mine', computer_id: id, expected_home: turtle.home, selection }
      })
    }
    claimed.set(id, draft)
  }
  const assignedCount = areas.filter(({ draft }) => choices.has(draft.id)).length
  const allReady = assignedCount > 0 && assignments.length === assignedCount
  const isValid = ({ draft, request }: BatchMineAssignment): boolean =>
    drafts.includes(draft) &&
    choices.get(draft.id) === request.computer_id &&
    claimed.get(request.computer_id) === draft &&
    hasSameHome(ready.get(request.computer_id)?.home, request.expected_home)

  const reviewStale = review?.some((assignment) => !isValid(assignment))
  const latest = useRef<{
    scope: string
    drafts: typeof drafts
    review: typeof review
    isValid: typeof isValid
  } | null>(null)
  useLayoutEffect(() => {
    latest.current = { scope, drafts, review, isValid }
    return () => {
      latest.current = null
    }
  })
  useLayoutEffect(() => {
    if (review) reviewHeading.current?.focus()
  }, [review])

  const choose = (draft: MiningDraft, id: number | null): void => {
    setChoices((previous) => {
      if (id !== null && drafts.some((other) => other !== draft && previous.get(other.id) === id))
        return previous
      const next = new Map(previous)
      if (id === null) next.delete(draft.id)
      else next.set(draft.id, id)
      return next
    })
    setReview(null)
  }
  const suggest = async ({ draft, selection }: Area): Promise<void> => {
    if (!selection || suggestionRequest.current || service.pending) return
    const request = {}
    const csrfToken = getCsrfToken()
    if (!csrfToken) {
      setSuggestion({ draft, message: 'Sign in to check mapped approaches.' })
      return
    }
    suggestionRequest.current = request
    setChecking(draft.id)
    setSuggestion(undefined)
    const current = (): boolean =>
      latest.current?.scope === scope &&
      latest.current.drafts.includes(draft) &&
      getCsrfToken() === csrfToken
    try {
      const shortlist = [...ready.values()]
        .filter(({ id }) => !claimed.has(id) || claimed.get(id) === draft)
        .sort(
          (a, b) =>
            Number(b.id === selectedId) - Number(a.id === selectedId) ||
            distanceToArea(a.home, draft) - distanceToArea(b.home, draft) ||
            a.id - b.id
        )
      // Each preview probes a live turtle and uses the controller's rate-limited planner.
      for (const turtle of shortlist.slice(0, 3)) {
        if (!current()) return
        try {
          const { air_only } = await api<MiningAccessPreview>(
            `/mining/access-preview?${scope}`,
            'POST',
            { computer_id: turtle.id, expected_home: turtle.home, selection },
            { csrfToken }
          )
          if (!current()) return
          if (air_only && air_only.ore_targets > 0 && air_only.host_rock_digs === 0) {
            setSuggestion({ draft, turtle, moves: air_only.moves })
            return
          }
        } catch (error) {
          if (!(error instanceof APIError) || error.status !== 409) throw error
        }
      }
      if (current())
        setSuggestion({
          draft,
          message: shortlist.length
            ? 'No mapped air approach found for the turtles checked.'
            : 'No available turtle to check.'
        })
    } catch (error) {
      if (current())
        setSuggestion({
          draft,
          message: error instanceof Error ? error.message : 'Could not check mapped approaches.'
        })
    } finally {
      suggestionRequest.current = null
      if (latest.current?.scope === scope) setChecking(undefined)
    }
  }
  const confirm = async (): Promise<void> => {
    if (!review || reviewStale) return
    const saved = await service.startBatch(
      review,
      (assignment) => latest.current?.review === review && latest.current.isValid(assignment)
    )
    if (!saved) return
    if (latest.current?.review === review) setReview(null)
    if (saved.length) onSaved(saved)
  }

  return (
    <section className="mining-jobs" aria-label="Assign turtles to mining areas">
      <header>
        <strong>Assign turtles to mining areas</strong>
      </header>
      <p>
        Choose a different turtle for each area you want to start. Unassigned areas stay editable.
      </p>
      {service.candidateError ? (
        <p role="alert">Could not check turtle eligibility: {service.candidateError}</p>
      ) : !service.candidates ? (
        <p>Checking turtle eligibility…</p>
      ) : !roster.length ? (
        <p>No mining candidates in this world and dimension.</p>
      ) : null}
      {areas.map((area) => {
        const { draft, selection, error } = area
        const id = choices.get(draft.id)
        const selected = roster.find((row) => row.id === id)
        const hint = suggestion?.draft === draft ? suggestion : undefined
        return (
          <fieldset className="mining-job" key={draft.id}>
            <legend>{draft.name}</legend>
            {error && <p>{error}</p>}
            <label>
              Named turtle
              <select
                value={id ?? ''}
                disabled={!selection || service.pending || !!checking || !roster.length}
                onChange={(event) =>
                  choose(draft, event.target.value ? Number(event.target.value) : null)
                }
              >
                <option value="">Unassigned</option>
                {id !== undefined && !selected && (
                  <option value={id} disabled>
                    Turtle #{id} · Unavailable
                  </option>
                )}
                {roster.map((turtle) => {
                  const taken = claimed.get(turtle.id)
                  const unavailable =
                    turtle.reason || (taken && taken !== draft ? `Assigned to ${taken.name}` : '')
                  return (
                    <option
                      key={turtle.id}
                      value={turtle.id}
                      disabled={!!unavailable || !!service.candidateError}
                    >
                      {turtle.name} · {unavailable || 'Ready'}
                    </option>
                  )
                })}
              </select>
            </label>
            {id !== undefined && !ready.has(id) && (
              <small>{selected?.reason || 'The assigned turtle is unavailable.'}</small>
            )}
            <button
              type="button"
              disabled={!selection || !ready.size || !!checking || service.pending}
              onClick={() => void suggest(area)}
            >
              {checking === draft.id ? 'Checking approach…' : 'Suggest turtle'}
            </button>
            {hint &&
              ('message' in hint ? (
                <small role="status">{hint.message}</small>
              ) : hasSameHome(ready.get(hint.turtle.id)?.home, hint.turtle.home) &&
                (!claimed.has(hint.turtle.id) || claimed.get(hint.turtle.id) === draft) ? (
                <div>
                  <small>
                    Mapped air approach to a target · {hint.moves} estimated round-trip moves.
                  </small>
                  <button
                    type="button"
                    disabled={service.pending}
                    onClick={() => choose(draft, hint.turtle.id)}
                  >
                    Use {hint.turtle.name}
                  </button>
                </div>
              ) : (
                <small>The suggested turtle moved or is unavailable. Check again.</small>
              ))}
          </fieldset>
        )
      })}
      <button
        type="button"
        disabled={!allReady || service.pending || !!checking}
        onClick={() =>
          setReview(
            assignments.map(({ draft, request }) => ({ draft, request: structuredClone(request) }))
          )
        }
      >
        Review assignments
      </button>
      {review && (
        <section
          ref={reviewHeading}
          tabIndex={-1}
          className="mining-review"
          aria-label="Review batch Mine jobs"
        >
          <strong>
            Review {review.length} Mine {review.length === 1 ? 'job' : 'jobs'}
          </strong>
          <p>
            {world} · {dimension}. These jobs use existing air and authorized target digs. No access
            corridors are approved.
          </p>
          {review.map(({ draft, request }) => (
            <details key={draft.id}>
              <summary>
                {draft.name} ·{' '}
                {roster.find(({ id }) => id === request.computer_id)?.name ??
                  `Turtle #${request.computer_id}`}
              </summary>
              <p>Home: {formatMinePoint(request.expected_home)}</p>
              <MineReviewSelection selection={request.selection} blocks={blocks} />
            </details>
          ))}
          {reviewStale && (
            <p role="alert">An area or turtle changed. Review the assignments again.</p>
          )}
          <button
            type="button"
            disabled={service.pending || !!checking || reviewStale}
            onClick={() => void confirm()}
          >
            Confirm and start {review.length} {review.length === 1 ? 'job' : 'jobs'}
          </button>
        </section>
      )}
    </section>
  )
}
