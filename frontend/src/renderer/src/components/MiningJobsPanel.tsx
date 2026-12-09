import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  IconArchive,
  IconPick,
  IconPlayerPause,
  IconPlayerPlay,
  IconTerminal2
} from '@tabler/icons-react'
import type { BlockSource } from '../lib/blockStore'
import { MiningFootprint } from './MiningAreaFields'
import { MiningAccessReview } from './MiningAccessReview'
import { MiningRecoveryControls } from './MiningRecoveryControls'
import { MiningPanelSection } from './MiningPanelSection'
import { miningJobName } from '../hooks/useMiningJobs'
import { FullscreenViewportContext } from '../hooks/useViewportFullscreen'
import type {
  MiningConfirmation,
  MiningConfirmed,
  MiningDraftForReview,
  MiningJob,
  QuarryEntry,
  useMiningJobs
} from '../hooks/useMiningJobs'
import { deviceName } from '../lib/devicePresentation'
import { areaCellCount, areaVolumeError } from '../lib/miningArea'
import type { MiningDraftRevision, QuarryPlan } from '../lib/miningArea'
import {
  assessMineSelection,
  formatMinePoint,
  MINE_AXES,
  MINE_LIMITS,
  minePointKey,
  validBlockId,
  validMinePoint
} from '../lib/mineSelection'
import type { MinePoint, MineSelection } from '../lib/mineSelection'
import type { ComputerData } from '../lib/worldState'
import { commonMiningActions, miningActionLabels } from '../lib/miningJobActions'
import '../assets/mining-focus-panel.css'

const turtleName = (computer: ComputerData | undefined, id: number): string =>
  computer ? `${deviceName(computer)} (#${id})` : `Turtle #${id}`

interface DraftAssignment {
  draftId: string
  choices: readonly ComputerData[]
  disabled: boolean
  onChange: (id?: number) => void
}

interface DepositEditor {
  turtleId: number
  name: string
  point?: MinePoint
  error: string
  picking: boolean
  fields: ReactNode
}

function TurtleReadiness({
  computer,
  live
}: {
  computer?: ComputerData
  live: boolean
}): React.JSX.Element {
  const gear = live ? computer?.equipped : undefined
  const inventory = live ? computer?.inventory : undefined
  const fuel = live ? computer?.fuel : undefined
  const locks = live ? computer?.equipment_locks : undefined
  return (
    <ul className="mining-items">
      <li>Fuel: {typeof fuel === 'number' ? fuel.toLocaleString() : (fuel ?? 'Unknown')}</li>
      <li>
        Free inventory slots:{' '}
        {inventory ? Math.max(0, 16 - Object.keys(inventory).length) : 'Unknown'}
      </li>
      {(['left', 'right'] as const).map((side) => (
        <li key={side}>
          {side === 'left' ? 'Left' : 'Right'}: {gear ? (gear[side] ?? 'Empty') : 'Unknown'}
          {' · '}
          {locks?.[side] === undefined ? 'Lock unknown' : locks[side] ? 'Locked' : 'Unlocked'}
        </li>
      ))}
    </ul>
  )
}

export function MiningJobsPanel({
  service,
  selectedJobs,
  draft,
  draftName,
  blocks,
  turtles,
  live,
  selectedId,
  assignment,
  depositPoint,
  depositError,
  depositEditor,
  world,
  dimension,
  scope,
  open,
  onOpen,
  viewportAction,
  isDraftCurrent,
  onConfirmed,
  children
}: {
  service: ReturnType<typeof useMiningJobs>
  selectedJobs: readonly MiningJob[]
  draft?: MiningDraftForReview
  draftName?: string
  blocks: BlockSource
  turtles: ComputerData[]
  live: boolean
  selectedId: number | null
  assignment?: DraftAssignment
  depositPoint?: MinePoint
  depositError?: string
  depositEditor?: DepositEditor
  world: string
  dimension: string
  scope: string
  open: boolean
  onOpen: () => void
  viewportAction?: HTMLDivElement | null
  isDraftCurrent?: () => boolean
  onConfirmed?: (result: MiningConfirmed) => void
  children?: ReactNode
}): React.JSX.Element {
  const fullscreenViewport = useContext(FullscreenViewportContext)
  const [reviewSnapshot, setReview] = useState<{
    request: MiningConfirmation
    scope: string
    id: number
    draft?: MiningDraftRevision
    name?: string
    source: MineSelection | QuarryPlan
  } | null>(null)
  const nextReviewId = useRef(0)
  const activeReview = useRef<object | null>(null)
  const review = reviewSnapshot?.request
  const reviewElement = useRef<HTMLElement>(null)
  const selection = draft?.kind === 'mine' ? draft.selection : undefined
  const mineError = useMemo(
    () => (selection ? assessMineSelection(selection, blocks).error : ''),
    [selection, blocks]
  )
  const quarry = draft?.kind === 'quarry' ? draft.plan : undefined
  const metadata = (review?.kind ?? draft?.kind) === 'quarry' ? 'Quarry' : 'Mine'
  const policyInvalid =
    quarry &&
    Object.values(quarry.block_policy).some(
      (types) => types.length > MINE_LIMITS.points || types.some((type) => !validBlockId(type))
    )
  const draftError =
    depositError ||
    draft?.geometryError ||
    (quarry
      ? areaVolumeError(quarry) ||
        (policyInvalid
          ? `Each Quarry type list allows up to ${MINE_LIMITS.points} valid block IDs.`
          : '')
      : mineError)
  const previewOpen = !!draft?.previewOpen
  const {
    candidates,
    jobError,
    candidateError,
    actionError,
    pending,
    refreshing,
    refresh,
    previewQuarryEntry,
    start,
    control,
    abandon
  } = service
  const assignedId = selectedId
  const candidate = candidates?.find((row) => row.computer_id === assignedId)
  const turtle = turtles.find((row) => row.id === assignedId)
  const home = turtle ? { x: turtle.x, y: turtle.y, z: turtle.z } : null
  const haveLivePose = live && turtle?.online && home && validMinePoint(home)
  const available = !!(candidate?.ready && !candidateError && haveLivePose)
  const reviewChanged =
    reviewSnapshot &&
    (previewOpen ||
      !!draft?.geometryError ||
      reviewSnapshot.scope !== scope ||
      reviewSnapshot.request.kind !== draft?.kind ||
      reviewSnapshot.request.computer_id !== assignedId ||
      JSON.stringify(reviewSnapshot.request.deposit_point) !== JSON.stringify(depositPoint) ||
      reviewSnapshot.draft?.id !== draft?.draft?.id ||
      reviewSnapshot.draft?.revision !== draft?.draft?.revision ||
      (reviewSnapshot.request.kind === 'mine'
        ? !reviewSnapshot.draft && reviewSnapshot.source !== selection
        : reviewSnapshot.source !== quarry))
  const homeChanged = review && (!home || minePointKey(review.expected_home) !== minePointKey(home))
  useLayoutEffect(() => {
    const lease = open && reviewSnapshot && !reviewChanged && !homeChanged && available ? {} : null
    activeReview.current = lease
    return () => {
      activeReview.current = null
    }
  }, [open, reviewSnapshot, reviewChanged, homeChanged, available])
  useLayoutEffect(() => {
    if (!open || previewOpen) setReview(null)
  }, [open, previewOpen])
  const confirm = async (request: MiningConfirmation, id: number): Promise<void> => {
    const lease = activeReview.current
    if (!lease || reviewSnapshot?.id !== id) return
    const isCurrent = (): boolean => activeReview.current === lease && (isDraftCurrent?.() ?? true)
    const result = await start(request, { draft: reviewSnapshot.draft, isCurrent })
    if (result && isCurrent()) {
      setReview((current) => (current?.id === id ? null : current))
      onConfirmed?.(result)
    }
  }
  const canReview = !!(draft && available && !draftError && !previewOpen && !pending)
  const beginReview = (): void => {
    if (!draft || !canReview || !candidate || !home || !(isDraftCurrent?.() ?? true)) return
    const assigned = {
      computer_id: candidate.computer_id,
      expected_home: home,
      ...(draft.name ? { name: draft.name } : {}),
      ...(depositPoint ? { deposit_point: { ...depositPoint } } : {})
    }
    if (!open || fullscreenViewport) onOpen()
    setReview({
      request:
        draft.kind === 'quarry'
          ? { ...assigned, kind: 'quarry', plan: structuredClone(draft.plan) }
          : { ...assigned, kind: 'mine', selection: structuredClone(draft.selection) },
      source: draft.kind === 'quarry' ? draft.plan : draft.selection,
      draft: draft.draft && { ...draft.draft },
      name: draft.name,
      scope,
      id: ++nextReviewId.current
    })
  }
  const actions = commonMiningActions(selectedJobs)
  const jobAction = actions.find((action) => action !== 'cancel')
  const controlBlocked = pending || !!jobError
  const primary = draft
    ? {
        action: 'start',
        label: review
          ? 'Review current draft again'
          : draft.kind === 'quarry'
            ? 'Start quarry'
            : 'Start mining',
        disabled: !canReview,
        run: beginReview
      }
    : jobAction && {
        action: jobAction,
        label: miningActionLabels[jobAction],
        disabled: controlBlocked,
        run: () => void control(selectedJobs, jobAction)
      }
  const PrimaryIcon = primary && primary.action === 'pause' ? IconPlayerPause : IconPlayerPlay
  const focusedJob = selectedJobs.length === 1 ? selectedJobs[0] : undefined
  const draftDepositEditor =
    depositEditor && draftName !== undefined && depositEditor.turtleId === assignedId
      ? depositEditor
      : undefined
  const jobDepositEditor =
    depositEditor && !draftDepositEditor && focusedJob?.computer_id === depositEditor.turtleId
      ? depositEditor
      : undefined
  const jobTurtle = focusedJob && turtles.find(({ id }) => id === focusedJob.computer_id)
  const heading =
    draftName ??
    (focusedJob && miningJobName(focusedJob)) ??
    (selectedJobs.length > 1 ? `${selectedJobs.length} mining jobs` : 'Mining jobs')
  const status =
    draftName !== undefined
      ? canReview || review
        ? 'ready'
        : 'draft'
      : focusedJob?.status.toLowerCase()
  const headingTurtle =
    draftName !== undefined
      ? assignedId === null
        ? 'Unassigned'
        : turtleName(turtle, assignedId)
      : focusedJob && turtleName(jobTurtle, focusedJob.computer_id)
  const secondaryControls = draft && selectedJobs.length > 0 && (
    <div className="mining-actions">
      {actions.map((action) => (
        <button
          key={action}
          type="button"
          disabled={controlBlocked}
          onClick={() => void control(selectedJobs, action)}
        >
          {miningActionLabels[action]}
        </button>
      ))}
    </div>
  )
  useEffect(() => {
    if (review && !fullscreenViewport) reviewElement.current?.focus()
  }, [review, fullscreenViewport])

  return (
    <section className="mining-focus-panel" aria-label="Mining assignment and jobs">
      <header className="mining-focus-header">
        <span className="mining-focus-label">
          <IconPick size={16} aria-hidden="true" /> Mining
        </span>
        <div className="mining-focus-heading">
          <h2 title={heading}>{heading}</h2>
          {status && (
            <span className="mining-focus-status" data-status={status}>
              {status}
            </span>
          )}
        </div>
        {headingTurtle && (
          <p className="mining-focus-turtle">
            <IconTerminal2 size={16} stroke={1.5} aria-hidden="true" /> {headingTurtle}
          </p>
        )}
      </header>
      {open && (
        <div
          className="mining-focus-body"
          role="region"
          aria-label="Mining job details"
          tabIndex={0}
        >
          {focusedJob && <MiningJobProgress job={focusedJob} />}
          {pending && <span role="status">Waiting for the server…</span>}
          {actionError && (
            <p role="alert" style={{ whiteSpace: 'pre-line' }}>
              {actionError}
            </p>
          )}
          {jobError && <p role="alert">Could not refresh mining jobs: {jobError}</p>}
          {draft && review && (
            <section
              ref={reviewElement}
              tabIndex={-1}
              className="mining-review"
              aria-label={`Review ${metadata} job`}
            >
              <strong>Confirm {metadata} job</strong>
              {reviewSnapshot.name && <p>Draft: {reviewSnapshot.name}</p>}
              <p>
                {turtleName(
                  turtles.find((item) => item.id === review.computer_id),
                  review.computer_id
                )}
                {' · '}
                {world} · {dimension}
              </p>
              <p>Home: {formatMinePoint(review.expected_home)}</p>
              {review.deposit_point && (
                <p>Deposit container: {formatMinePoint(review.deposit_point)}</p>
              )}
              <MiningPanelSection title="Mining rules">
                <p>
                  Return through verified safe space only. The server rechecks live blocks and gear
                  before work.
                </p>
                <p>
                  Fluids, turtles, other devices, containers and protected blocks may not be dug.
                </p>
                {review.deposit_point && (
                  <p>Unload mined resources on completion and when inventory space is needed.</p>
                )}
                <p>
                  A block that changes after inspection can be dug as a different type. Avoid
                  concurrent world edits in the work area.
                </p>
              </MiningPanelSection>
              {review.kind === 'quarry' ? (
                <>
                  <QuarryReview plan={review.plan} />
                  {available && !reviewChanged && !homeChanged && (
                    <QuarryEntryPreview
                      key={reviewSnapshot.id}
                      review={review}
                      loadPreview={previewQuarryEntry}
                      isDraftCurrent={isDraftCurrent}
                      disabled={pending}
                      onConfirm={() => void confirm(review, reviewSnapshot.id)}
                    />
                  )}
                </>
              ) : (
                <MineReviewSelection selection={review.selection} blocks={blocks} />
              )}
              {reviewChanged && (
                <p role="alert">The draft or assignment changed. Review it again.</p>
              )}
              {homeChanged && (
                <p role="alert">The turtle moved or its pose is missing. Review its new home.</p>
              )}
              {review.kind === 'mine' && available && !reviewChanged && !homeChanged ? (
                <MiningAccessReview
                  key={reviewSnapshot.id}
                  review={review}
                  scope={scope}
                  disabled={pending}
                  onConfirm={(confirmed_access) =>
                    void confirm({ ...review, confirmed_access }, reviewSnapshot.id)
                  }
                />
              ) : !available || reviewChanged || homeChanged ? (
                <button type="button" disabled>
                  Confirm and start
                </button>
              ) : null}
              <div className="mining-actions">
                <button type="button" onClick={() => setReview(null)}>
                  Back to draft
                </button>
              </div>
            </section>
          )}
          {draftName !== undefined && (
            <>
              {previewOpen && <small>Finish or discard the geometry preview before review.</small>}
              {draftError && <small>{draftError}</small>}
              <MiningDepositSection
                point={depositPoint}
                dimension={dimension}
                reveal={draftDepositEditor?.picking}
              >
                {draftDepositEditor?.fields}
              </MiningDepositSection>
              <MiningPanelSection
                key={assignment?.draftId}
                title="Assigned turtles"
                summary={assignedId === null ? 0 : 1}
                defaultOpen={assignedId === null}
              >
                {assignedId !== null && !assignment && (
                  <strong>{turtleName(turtle, assignedId)}</strong>
                )}
                {assignment && (
                  <AssignMiningTurtle assignment={assignment} assignedId={assignedId} />
                )}
                {candidateError && (
                  <p role="alert">Could not check turtle eligibility: {candidateError}</p>
                )}
                {!candidates && !candidateError && <p>Checking turtle eligibility…</p>}
                {candidates?.length === 0 && (
                  <p>No mining candidates in this world and dimension.</p>
                )}
                {candidate && (
                  <>
                    <p>
                      {candidate.ready
                        ? haveLivePose
                          ? 'Eligible to review.'
                          : 'Waiting for a valid live position.'
                        : candidate.reason || 'This turtle is not eligible to mine.'}
                    </p>
                    <p>Current home: {haveLivePose && home ? formatMinePoint(home) : 'Unknown'}</p>
                    <TurtleReadiness computer={turtle} live={live && !!turtle?.online} />
                  </>
                )}
              </MiningPanelSection>
            </>
          )}
          {selectedJobs.length > 0 && (draft || selectedJobs.length > 1) && (
            <section aria-label="Selected mining job actions">
              <strong>{selectedJobs.length} confirmed jobs selected</strong>
              {secondaryControls}
              {!actions.length && <p>No common mining actions.</p>}
            </section>
          )}
          {selectedJobs.map((job) => {
            const device = turtles.find((row) => row.id === job.computer_id)
            const state = job.status.toLowerCase()
            return (
              <article
                key={job.id}
                className="mining-focus-saved-job"
                aria-label={miningJobName(job)}
              >
                {!focusedJob && (
                  <>
                    <strong>{miningJobName(job)}</strong>
                    <span>{state}</span>
                    <MiningJobProgress job={job} />
                  </>
                )}
                {job.reason && <p>{job.reason}</p>}
                <MiningDepositSection
                  point={job.deposit_point}
                  dimension={dimension}
                  reveal={job === focusedJob && !!jobDepositEditor?.picking}
                >
                  {job === focusedJob && jobDepositEditor?.fields}
                  {job === focusedJob &&
                    jobDepositEditor &&
                    (state === 'paused' || state === 'servicing') && (
                      <button
                        type="button"
                        disabled={pending || !!jobDepositEditor.error}
                        onClick={() => void service.setDeposit(job, jobDepositEditor.point)}
                      >
                        Apply deposit coordinates to this paused job
                      </button>
                    )}
                </MiningDepositSection>
                <MiningPanelSection title="Assigned turtles" summary={1}>
                  <strong>{turtleName(device, job.computer_id)}</strong>
                  <p>Home: {formatMinePoint(job.home)}</p>
                  {device && live && device.online && (
                    <p>Current position: {formatMinePoint(device)}</p>
                  )}
                  <TurtleReadiness computer={device} live={live && !!device?.online} />
                </MiningPanelSection>
                {(state === 'paused' || state === 'cancelling') && (
                  <MiningRecoveryControls
                    key={`${scope}:${job.id}:${state}:${job.reason}`}
                    jobId={job.id}
                    scope={scope}
                    disabled={pending}
                    onAbandon={(action) => void abandon(job, action)}
                  />
                )}
              </article>
            )
          })}
          {depositEditor && !draftDepositEditor && !jobDepositEditor && (
            <MiningPanelSection
              title="Deposit setup"
              summary={depositEditor.name}
              reveal={depositEditor.picking}
            >
              {depositEditor.fields}
            </MiningPanelSection>
          )}
          {children}
          <div className="mining-actions">
            <button type="button" disabled={pending || refreshing} onClick={refresh}>
              Refresh mining data
            </button>
          </div>
        </div>
      )}
      {open && (primary || (!draft && actions.includes('cancel'))) && (
        <footer className="mining-focus-footer">
          {primary && (
            <button
              type="button"
              className="mining-focus-primary"
              data-action={primary.action}
              disabled={primary.disabled}
              onClick={primary.run}
            >
              <PrimaryIcon size={16} aria-hidden="true" /> {primary.label}
            </button>
          )}
          {!draft && actions.includes('cancel') && (
            <button
              type="button"
              disabled={controlBlocked}
              onClick={() => void control(selectedJobs, 'cancel')}
            >
              Cancel
            </button>
          )}
        </footer>
      )}
      {primary &&
        viewportAction &&
        createPortal(
          <button
            type="button"
            aria-label={`${primary.label} from the viewport`}
            title={primary.label}
            data-action={primary.action}
            disabled={primary.disabled}
            onClick={primary.run}
          >
            <PrimaryIcon aria-hidden="true" />
          </button>,
          viewportAction
        )}
    </section>
  )
}

function AssignMiningTurtle({
  assignment,
  assignedId
}: {
  assignment: DraftAssignment
  assignedId: number | null
}): React.JSX.Element {
  const [choice, setChoice] = useState('')
  const [error, setError] = useState('')
  const assigned = assignment.choices.find(({ id }) => id === assignedId)
  const choices = assignment.choices.filter(({ id }) => id !== assignedId)
  const selected = choices.find(({ id }) => String(id) === choice)
  const change = (id?: number): void => {
    try {
      assignment.onChange(id)
      setChoice('')
      setError('')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not change the assignment.')
    }
  }
  return (
    <>
      {assignedId !== null ? (
        <div className="mining-assigned-turtle">
          <strong>
            <IconTerminal2 size={16} stroke={1.5} aria-hidden="true" />{' '}
            {turtleName(assigned, assignedId)}
          </strong>
          <button type="button" disabled={assignment.disabled} onClick={() => change()}>
            Remove
          </button>
        </div>
      ) : (
        <p>No turtle assigned.</p>
      )}
      <form
        className="mining-assignment-picker"
        onSubmit={(event) => {
          event.preventDefault()
          if (selected && !assignment.disabled) change(selected.id)
        }}
      >
        <select
          aria-label="Turtle to assign"
          value={selected ? String(selected.id) : ''}
          disabled={assignment.disabled || !choices.length}
          onChange={(event) => setChoice(event.currentTarget.value)}
        >
          <option value="">
            {choices.length ? 'Choose a turtle' : 'No other turtles available'}
          </option>
          {choices.map((computer) => (
            <option key={computer.id} value={computer.id}>
              {turtleName(computer, computer.id)}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!selected || assignment.disabled}>
          {assignedId === null ? 'Add turtle' : 'Replace'}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </>
  )
}

function MiningDepositSection({
  point,
  dimension,
  reveal,
  children
}: {
  point?: MinePoint | null
  dimension: string
  reveal?: boolean
  children?: ReactNode
}): React.JSX.Element {
  const configured = point && validMinePoint(point)
  return (
    <MiningPanelSection
      title="Deposit point"
      summary={configured ? 'Configured' : point ? 'Invalid' : 'Not set'}
      reveal={reveal}
    >
      {configured ? (
        <>
          <p className="mining-focus-turtle">
            <IconArchive size={16} aria-hidden="true" /> {dimension}
          </p>
          <dl className="mining-deposit-axes" aria-label="Deposit coordinates">
            {MINE_AXES.map((axis) => (
              <div key={axis}>
                <dt>{axis.toUpperCase()}</dt>
                <dd>{point[axis]}</dd>
              </div>
            ))}
          </dl>
          <small>Container checked before unloading.</small>
        </>
      ) : (
        <p>{point ? 'Invalid deposit coordinates.' : 'No deposit point set.'}</p>
      )}
      {children}
    </MiningPanelSection>
  )
}

function MiningJobProgress({ job }: { job: MiningJob }): React.JSX.Element {
  const resolved = Math.min(job.total, job.mined + job.skipped)
  const percent = job.total ? Math.floor((100 * resolved) / job.total) : 0
  return (
    <section className="mining-focus-progress" aria-label="Mining progress">
      <div className="mining-focus-progress-label">
        <span>
          <strong>{resolved.toLocaleString()}</strong> / {job.total.toLocaleString()} blocks
        </span>
        <strong>{percent}%</strong>
      </div>
      <progress aria-label="Resolved blocks" max={Math.max(1, job.total)} value={resolved} />
      {!!job.skipped && (
        <small>
          {job.mined.toLocaleString()} mined · {job.skipped.toLocaleString()} skipped
        </small>
      )}
    </section>
  )
}

function QuarryReview({ plan }: { plan: QuarryPlan }): React.JSX.Element {
  return (
    <>
      <MiningFootprint volume={plan} />
      {'runs' in plan ? (
        <p>Sweep top-down within the exact reviewed region only. Keep blocks are excluded.</p>
      ) : (
        <p>
          Y {plan.min_y} through {plan.max_y}, inclusive. Sweep top-down within the selected chunks
          only.
        </p>
      )}
      <p>The turtle pauses if live checks cannot verify safe entry or return.</p>
      <p>Access tunnels are off for Quarry.</p>
      <p>
        Quarry uses block types. Natural and player-placed blocks of the same type are
        indistinguishable. Unmapped cells inside the footprint are checked live.
      </p>
      <p>Include in addition to default types: {plan.block_policy.include.join(', ') || 'None'}</p>
      <p>Exclude (overrides inclusions): {plan.block_policy.exclude.join(', ') || 'None'}</p>
    </>
  )
}

function QuarryEntryPreview({
  review,
  loadPreview,
  isDraftCurrent,
  disabled,
  onConfirm
}: {
  review: Extract<MiningConfirmation, { kind: 'quarry' }>
  loadPreview: ReturnType<typeof useMiningJobs>['previewQuarryEntry']
  isDraftCurrent?: () => boolean
  disabled: boolean
  onConfirm: () => void
}): React.JSX.Element {
  const [preview, setPreview] = useState<QuarryEntry>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const draftGuard = useRef(isDraftCurrent)
  useLayoutEffect(() => {
    draftGuard.current = isDraftCurrent
  }, [isDraftCurrent])
  useLayoutEffect(() => {
    let active = true
    const current = (): boolean => active && (draftGuard.current?.() ?? true)
    void loadPreview(review, current)
      .then((result) => {
        if (current()) setPreview(result)
      })
      .catch((failure: unknown) => {
        if (current()) setError(failure instanceof Error ? failure.message : 'Request failed.')
      })
    return () => {
      active = false
    }
  }, [loadPreview, review, retry])
  return (
    <section aria-label="Quarry entry preview">
      <p role="status">
        {preview?.entry
          ? `Mapped Quarry entry: ${formatMinePoint(preview.entry)}.`
          : preview
            ? 'No known mapped Quarry approach.'
            : error
              ? 'No mapped Quarry approach preview is available.'
              : 'Checking for a mapped Quarry approach…'}
      </p>
      {preview?.reason && <p>{preview.reason}</p>}
      {error && <p role="alert">Could not preview Quarry entry: {error}</p>}
      <small>
        This is a bounded map preview, not a live verification. The runtime rechecks the approach
        and can choose a different top-layer entry.
      </small>
      <div className="mining-actions">
        {(preview || error) && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setPreview(undefined)
              setError('')
              setRetry((attempt) => attempt + 1)
            }}
          >
            Refresh mapped approach
          </button>
        )}
        <button type="button" disabled={disabled || (!preview && !error)} onClick={onConfirm}>
          Confirm and start
        </button>
      </div>
    </section>
  )
}

export function MineReviewSelection({
  selection,
  blocks
}: {
  selection: MineSelection
  blocks: BlockSource
}): React.JSX.Element {
  const coverage = useMemo(() => assessMineSelection(selection, blocks), [selection, blocks])
  const geometry = selection.run_shapes?.length ? 'shape' : 'cube'
  return (
    <>
      <p>
        {coverage.volume.toLocaleString()} cells in the {geometry} union ·{' '}
        {coverage.mapped.toLocaleString()} matching targets in the loaded map, subject to
        protection.
      </p>
      {selection.include_unmapped ? (
        <p>
          {coverage.unmapped.toLocaleString()} {geometry} cells have no observation in the loaded
          map. Their contents are conditional on live type and protection checks.
        </p>
      ) : (
        <p>
          Unmapped {geometry} cells are excluded. Only the server’s map observations at confirmation
          can admit {geometry} cells.
        </p>
      )}
      {!!selection.run_shapes?.length && (
        <ol className="mining-items" aria-label="Confirmed exact shapes and policies">
          {selection.run_shapes.map((shape, index) => (
            <li key={index}>
              Shape {index + 1} · {areaCellCount(shape).toLocaleString()} cells ·{' '}
              {shape.block_types?.join(', ') ?? 'All permitted blocks'}
            </li>
          ))}
        </ol>
      )}
      {!!selection.cuboids.length && (
        <ol className="mining-items" aria-label="Confirmed cube bounds and policies">
          {selection.cuboids.map((cube, index) => (
            <li key={index}>
              {formatMinePoint(cube.lower)} through {formatMinePoint(cube.upper)} ·{' '}
              {cube.block_types?.join(', ') ?? 'All permitted blocks'}
            </li>
          ))}
        </ol>
      )}
      <ReviewPoints label="Painted coordinates" points={selection.painted} />
      <ReviewPoints label="Kept coordinates" points={selection.keep} />
    </>
  )
}

function ReviewPoints({
  label,
  points
}: {
  label: string
  points: (MinePoint & { block_type?: string })[]
}): React.JSX.Element {
  return (
    <details>
      <summary>
        {label} ({points.length})
      </summary>
      <ul className="mining-items">
        {points.map((point) => (
          <li key={minePointKey(point)}>
            {formatMinePoint(point)}
            {point.block_type && ` · ${point.block_type}`}
          </li>
        ))}
      </ul>
    </details>
  )
}
