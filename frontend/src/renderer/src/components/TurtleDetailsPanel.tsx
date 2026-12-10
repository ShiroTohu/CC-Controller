import { useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import {
  IconArrowUpRight,
  IconBackpack,
  IconCube,
  IconFocus2,
  IconPick,
  IconRouteSquare2,
  IconTerminal2
} from '@tabler/icons-react'
import { useAuthRequest } from '../hooks/useAuthRequest'
import type { StreamStatus } from '../hooks/useWorldStream'
import { api } from '../lib/api'
import { connection, deviceName } from '../lib/devicePresentation'
import { FuelBurnEstimator, formatFuelTime } from '../lib/fuelEstimate'
import { MODE_LABELS } from '../lib/viewportMode'
import { dimensionName } from '../lib/worldDimensions'
import type { ComputerData } from '../lib/worldState'
import { BuildJobControls } from './BuildPanel'
import type { ExplorerRunningJob } from './DeviceTree'
import { JobProgress, MiningJobProgress } from './JobProgress'
import { MiningPanelSection } from './MiningPanelSection'
import { TurtleJobAssignmentPanel } from './TurtleJobAssignment'
import type { TurtleJobAssignment } from './TurtleJobAssignment'
import { TurtlePositionEditor } from './TurtlePositionEditor'
import { TurtlePreview } from './TurtlePreview'
import '../assets/mining-focus-panel.css'
import '../assets/turtle-details-panel.css'

const jobIcons = { mining: IconPick, pathfinding: IconRouteSquare2, build: IconCube }

function CurrentTurtleJob({
  job,
  computer,
  online,
  onOpen,
  buildDetails
}: {
  job?: ExplorerRunningJob
  computer: ComputerData
  online: boolean
  onOpen?: (job: ExplorerRunningJob) => void
  buildDetails?: ReactNode
}): React.JSX.Element {
  const Icon = job && jobIcons[job.mode]
  let jobStatus = 'Running'
  if (!online) jobStatus = 'Last reported'
  else if (job?.mode === 'pathfinding')
    jobStatus = computer.program_status === 'pausing' ? 'Pausing' : 'Surveying'
  const openButton = job && (job.mode === 'build' ? buildDetails : onOpen) && (
    <button
      type="button"
      className="mining-focus-primary turtle-job-open"
      onClick={job.mode === 'build' ? undefined : () => onOpen?.(job)}
    >
      <IconArrowUpRight size={16} aria-hidden="true" />
      {online ? 'Open current job' : 'Open last job'}
    </button>
  )
  return (
    <section
      className="turtle-current-job"
      aria-label="Current job"
      data-interaction-mode={job?.mode}
    >
      <div className="turtle-current-job-heading">
        <h3>Current job</h3>
        {job && (
          <span className="mining-focus-status" data-status={jobStatus.toLowerCase()}>
            {jobStatus}
          </span>
        )}
      </div>
      {job && Icon ? (
        <>
          <div className="turtle-current-job-name">
            <span className="turtle-job-icon viewport-mode-icon">
              <Icon size={18} aria-hidden="true" />
            </span>
            <div>
              <strong>{job.name}</strong>
              <small>{MODE_LABELS[job.mode]}</small>
            </div>
          </div>
          {job.mode === 'mining' && <MiningJobProgress job={job.progress} />}
          {job.mode === 'build' && (
            <JobProgress
              label="Build progress"
              countLabel="Placed blocks"
              done={job.progress.placed}
              total={job.progress.total}
            />
          )}
          {openButton && job.mode === 'build' ? (
            <BuildJobControls key={job.id} name={job.name} details={buildDetails}>
              {openButton}
            </BuildJobControls>
          ) : (
            openButton
          )}
        </>
      ) : (
        <p className="turtle-details-muted">
          {online ? 'No current job reported.' : 'Current job unavailable while offline.'}
        </p>
      )}
      {computer.exploration_status && (
        <small className="turtle-details-muted">Planner: {computer.exploration_status}</small>
      )}
      {computer.exploration_reason && (
        <small
          className="exploration-notice"
          data-status={computer.exploration_status}
          role="status"
        >
          {computer.exploration_reason}
        </small>
      )}
    </section>
  )
}

export function TurtleDetailsPanel({
  computer,
  status,
  worldId,
  dimension,
  canControl,
  canConfigureFuel,
  currentJob,
  jobAssignment,
  onOpenJob,
  buildDetails,
  onFocus,
  onOpenInventory,
  deviceActions
}: {
  computer: ComputerData
  status: StreamStatus
  worldId: number
  dimension: string
  canControl: boolean
  canConfigureFuel: boolean
  currentJob?: ExplorerRunningJob
  jobAssignment?: TurtleJobAssignment
  onOpenJob?: (job: ExplorerRunningJob) => void
  buildDetails?: ReactNode
  onFocus: () => void
  onOpenInventory: () => void
  deviceActions: ReactNode
}): React.JSX.Element {
  const headingId = useId()
  const [now, setNow] = useState(Date.now)
  const [fuelHistory] = useState(() => new FuelBurnEstimator())
  const refuelRequest = useAuthRequest()
  const online = status === 'live' && computer.online
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (online && typeof computer.fuel === 'number') fuelHistory.observe(computer.fuel, Date.now())
    else fuelHistory.reset()
  }, [fuelHistory, computer.fuel, computer.last_online, online])

  const name = deviceName(computer)
  const connectionStatus = connection(computer, status)
  const age = Math.max(0, Math.floor((now - Date.parse(computer.last_online)) / 1000))
  const lastSeen = !Number.isFinite(age)
    ? 'Unknown'
    : age >= 3600
      ? `${Math.floor(age / 3600)}h ago`
      : age >= 60
        ? `${Math.floor(age / 60)}m ago`
        : `${age}s ago`
  const assignmentCount =
    jobAssignment?.jobs.filter(({ assignedTurtleIds }) => assignedTurtleIds.includes(computer.id))
      .length ?? 0
  const assignmentUnavailable = !canControl
    ? 'You do not have permission to change this turtle’s job assignments.'
    : online && computer.program_status === 'manual'
      ? 'Exit manual control before changing job assignments.'
      : online && ['busy', 'exploring', 'pausing'].includes(computer.program_status ?? '')
        ? 'This turtle is busy. Wait until it is idle to change job assignments.'
        : undefined
  const fuel = computer.fuel
  const fuelRemaining = fuel === 'unlimited' ? 'Unlimited' : (fuel?.toLocaleString() ?? 'Unknown')
  const fuelTime = !online
    ? 'Unavailable while offline'
    : fuel === 'unlimited'
      ? 'Unlimited'
      : typeof fuel === 'number'
        ? formatFuelTime(fuelHistory.estimate(now))
        : 'Unknown'
  const inventorySummary = !online
    ? connectionStatus
    : computer.inventory && `${Object.keys(computer.inventory).length} / 16 slots`
  const settingsSummary = computer.update_available
    ? 'Update available'
    : !online
      ? `Last seen: ${lastSeen}`
      : undefined

  return (
    <section className="turtle-details-panel" aria-labelledby={headingId}>
      <header className="mining-focus-header turtle-details-header">
        <div className="turtle-details-heading">
          <span className="mining-focus-label">
            <IconTerminal2 size={16} aria-hidden="true" /> Turtle
          </span>
          <div className="mining-focus-heading">
            <h2 id={headingId} title={name}>
              {name}
            </h2>
          </div>
          <p className="turtle-details-meta">
            #{computer.id} · {dimensionName(dimension)}
            {online && computer.program_status && (
              <>
                {' · '}
                <span>{computer.program_status}</span>
              </>
            )}
          </p>
          <div className="turtle-details-header-actions">
            <span className="mining-focus-status" data-status={connectionStatus.toLowerCase()}>
              {connectionStatus}
            </span>
            <button
              type="button"
              aria-label={`Focus ${name}`}
              title={`Focus ${name}`}
              onClick={onFocus}
            >
              <IconFocus2 size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
        <TurtlePreview />
      </header>
      <div className="turtle-details-body">
        <CurrentTurtleJob
          job={currentJob}
          computer={computer}
          online={online}
          onOpen={onOpenJob}
          buildDetails={buildDetails}
        />
        <MiningPanelSection
          title="Assignments"
          summary={assignmentCount ? `${assignmentCount} assigned` : 'Unassigned'}
          defaultOpen
        >
          <TurtleJobAssignmentPanel
            turtleIds={[computer.id]}
            assignment={jobAssignment}
            unavailable={assignmentUnavailable}
          />
        </MiningPanelSection>
        <MiningPanelSection title="Fuel" summary={fuelRemaining}>
          <dl className="device-details">
            <dt>{online ? 'Fuel remaining' : 'Last fuel reading'}</dt>
            <dd>{fuelRemaining}</dd>
            <dt>Time left</dt>
            <dd title="Approximate time at recent fuel-use rate. Pausing or returning home may stop fuel use earlier.">
              {fuelTime}
            </dd>
          </dl>
          <label className="world-lighting-checkbox">
            <input
              type="checkbox"
              checked={computer.auto_refuel ?? true}
              disabled={
                !online ||
                !canConfigureFuel ||
                refuelRequest.pending ||
                computer.auto_refuel === undefined ||
                fuel === 'unlimited'
              }
              onChange={(event) => {
                const enabled = event.currentTarget.checked
                const scope = new URLSearchParams({ world_id: String(worldId), dimension })
                void refuelRequest.run(async () => {
                  await api(`/computers/${computer.id}/auto-refuel?${scope}`, 'POST', { enabled })
                })
              }}
            />
            Auto refuel
          </label>
          {fuel !== 'unlimited' && online && computer.auto_refuel === undefined && (
            <small>Update this turtle’s controller to enable auto refuel.</small>
          )}
          {refuelRequest.error && <p role="alert">{refuelRequest.error}</p>}
        </MiningPanelSection>
        <TurtlePositionEditor
          computer={computer}
          status={status}
          canControl={canControl}
          worldId={worldId}
          dimension={dimension}
        />
        <MiningPanelSection title="Equipment & inventory" summary={inventorySummary}>
          {online ? (
            <>
              {computer.equipped ? (
                <dl className="device-details">
                  <dt>Left</dt>
                  <dd>{computer.equipped.left ?? 'Empty'}</dd>
                  <dt>Right</dt>
                  <dd>{computer.equipped.right ?? 'Empty'}</dd>
                </dl>
              ) : (
                <p className="turtle-details-muted">Equipment not reported.</p>
              )}
              <button type="button" className="turtle-inventory-open" onClick={onOpenInventory}>
                <IconBackpack size={16} aria-hidden="true" /> Open inventory
              </button>
            </>
          ) : (
            <p className="turtle-details-muted">
              Inventory and equipped items are unavailable offline.
            </p>
          )}
        </MiningPanelSection>
        <MiningPanelSection title="Device settings" summary={settingsSummary}>
          <dl className="device-details">
            <dt>Device ID</dt>
            <dd>#{computer.id}</dd>
            <dt>Program</dt>
            <dd>{computer.program_status || 'Unknown state'}</dd>
            <dt>Last seen</dt>
            <dd>{lastSeen}</dd>
          </dl>
          {deviceActions}
        </MiningPanelSection>
      </div>
    </section>
  )
}
