import { useEffect, useMemo, useState } from 'react'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { DevicePanelSplit } from './DevicePanelSplit'
import { TurtlePreview } from './TurtlePreview'
import { FuelBurnEstimator, formatFuelTime } from '../lib/fuelEstimate'
import { DeviceTree } from './DeviceTree'
import { deviceName, deviceType, connection } from '../lib/devicePresentation'
import { SidebarAccountBar } from './SidebarAccountBar'
import { ProgramControls } from './ProgramControls'

function SelectedDeviceDiagnostics({
  computer,
  status,
  onFocus,
  canControl,
  worldId,
  dimension
}: {
  computer: ComputerData
  status: StreamStatus
  onFocus: (computer: ComputerData) => void
  canControl: boolean
  worldId: number
  dimension: string
}): React.JSX.Element {
  const [now, setNow] = useState(Date.now())
  const fuelHistory = useMemo(() => new FuelBurnEstimator(), [computer.id])
  useEffect(() => {
    if (status === 'live' && computer.online && typeof computer.fuel === 'number')
      fuelHistory.observe(computer.fuel, Date.now())
    else fuelHistory.reset()
  }, [fuelHistory, computer.fuel, computer.last_online, computer.online, status])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const age = Math.max(0, Math.floor((now - Date.parse(computer.last_online)) / 1000))
  return (
    <>
      <header>
        <strong>{deviceName(computer)}</strong>
        {computer.type === 'turtle' && (
          <button onClick={() => onFocus(computer)} aria-label={`Focus ${deviceName(computer)}`}>
            Focus
          </button>
        )}
      </header>
      <div className="device-diagnostics-summary">
        <dl className="device-details">
          <dt>Device</dt>
          <dd>
            #{computer.id} · {deviceType(computer)}
          </dd>
          <dt>Status</dt>
          <dd>{connection(computer, status)}</dd>
          <dt>Position</dt>
          <dd>
            {computer.x}, {computer.y}, {computer.z}
          </dd>
          <dt>Facing</dt>
          <dd>{computer.direction || 'Unknown'}</dd>
          <dt>Last seen</dt>
          <dd>{Number.isFinite(age) ? `${age}s ago` : 'Unknown'}</dd>
          {computer.type === 'turtle' && (
            <>
              <dt>Fuel</dt>
              <dd>
                {computer.fuel === 'unlimited'
                  ? 'Unlimited'
                  : typeof computer.fuel === 'number'
                    ? computer.fuel.toLocaleString()
                    : 'Unknown'}
              </dd>
              <dt>Time left</dt>
              <dd title="Approximate time at recent fuel-use rate. Pausing or returning home may stop fuel use earlier.">
                {status !== 'live' || !computer.online
                  ? 'Unavailable while offline'
                  : computer.fuel === 'unlimited'
                    ? 'Unlimited'
                    : typeof computer.fuel !== 'number'
                      ? 'Unknown'
                      : formatFuelTime(fuelHistory.estimate(now))}
              </dd>
            </>
          )}
        </dl>
        {computer.type === 'turtle' && <TurtlePreview />}
      </div>
      {computer.type === 'turtle' && (
        <label className="turtle-teleport-command">
          <span>Teleport to turtle</span>
          <input
            type="text"
            readOnly
            value={`/tp @s ${computer.x} ${computer.y} ${computer.z}`}
            onFocus={(event) => event.currentTarget.select()}
            spellCheck={false}
            title="Copy and run in Minecraft in the turtle's dimension. Uses its last reported position."
          />
          <small>Last reported position. Run in the turtle&apos;s dimension.</small>
        </label>
      )}
      {computer.type === 'turtle' && computer.exploration_status && (
        <p>Planner: {computer.exploration_status}</p>
      )}
      {computer.type === 'turtle' && computer.exploration_reason && (
        <p>{computer.exploration_reason}</p>
      )}
      {computer.type === 'turtle' && (
        <ProgramControls
          key={computer.id}
          computer={computer}
          status={status}
          canControl={canControl}
          worldId={worldId}
          dimension={dimension}
        />
      )}
    </>
  )
}

export function DeviceExplorer({
  computers,
  status,
  selectedId,
  onSelect,
  onFocus,
  onAccount,
  accountOpen = false,
  canControl,
  worldId = 0,
  dimension = 'minecraft:overworld'
}: {
  computers: ComputerData[]
  status: StreamStatus
  selectedId: number | null
  onSelect: (id: number | null) => void
  onFocus: (computer: ComputerData) => void
  onAccount?: () => void
  accountOpen?: boolean
  canControl?: (computer: ComputerData) => boolean
  worldId?: number
  dimension?: string
}): React.JSX.Element {
  const devices = useMemo(() => [...computers].sort((a, b) => a.id - b.id), [computers])
  const selected = devices.find((computer) => computer.id === selectedId)
  const [search, setSearch] = useState('')

  return (
    <aside className="turtle-diagnostics device-explorer" aria-label="Device explorer">
      {onAccount && <SidebarAccountBar signedIn open={accountOpen} onOpen={onAccount} />}
      <DevicePanelSplit
        explorer={
          <>
            <div className="device-explorer-controls">
              <select
                aria-label="Explorer view"
                defaultValue="tree"
                title="Additional viewing methods will be added later"
              >
                <option value="tree">Tree view</option>
              </select>
              <input
                type="search"
                aria-label="Search devices"
                placeholder="Search devices…"
                title="Search by device name, ID, or type"
                maxLength={100}
                value={search}
                onChange={(event) => setSearch(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    setSearch('')
                  }
                }}
              />
            </div>
            {status !== 'live' && (
              <p role="status">Live connection unavailable. Positions below are last known.</p>
            )}
            <DeviceTree
              computers={devices}
              status={status}
              selectedId={selectedId}
              onSelect={onSelect}
              onFocus={onFocus}
              search={search}
            />
          </>
        }
        diagnostics={
          <>
            {selected ? (
              <SelectedDeviceDiagnostics
                computer={selected}
                status={status}
                onFocus={onFocus}
                canControl={canControl?.(selected) || false}
                worldId={worldId}
                dimension={dimension}
              />
            ) : (
              <>
                <strong>Diagnostics</strong>
                <p>
                  {selectedId === null
                    ? 'Select a device to view diagnostics.'
                    : 'Selected device is no longer available in this view.'}
                </p>
              </>
            )}
          </>
        }
      />
    </aside>
  )
}
