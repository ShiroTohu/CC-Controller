import { useEffect, useMemo, useRef, useState } from 'react'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { DevicePanelSplit } from './DevicePanelSplit'
import { TurtlePreview } from './TurtlePreview'
import { FuelBurnEstimator, formatFuelTime } from '../lib/fuelEstimate'
import { DeviceTree } from './DeviceTree'
import { deviceName, deviceType, connection } from '../lib/devicePresentation'
import { SidebarAccountBar } from './SidebarAccountBar'
import { ProgramControls } from './ProgramControls'
import { ExplorerViewMenu } from './ExplorerViewMenu'
import { ExplorerTooltip } from './ExplorerTooltip'
import { IconFolderPlus } from '@tabler/icons-react'
import { useExplorerFolders } from '../hooks/useExplorerFolders'
import type { Account } from '../lib/api'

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
  dimension = 'minecraft:overworld',
  worlds,
  onWorldChange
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
  worlds?: Account['worlds']
  onWorldChange?: (id: number) => void
}): React.JSX.Element {
  const devices = useMemo(() => [...computers].sort((a, b) => a.id - b.id), [computers])
  const selected = devices.find((computer) => computer.id === selectedId)
  const [search, setSearch] = useState('')
  const folders = useExplorerFolders(worldId, dimension)
  const [addingFolder, setAddingFolder] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [folderError, setFolderError] = useState('')
  const [creatingFolder, setCreatingFolder] = useState(false)
  const folderRequest = useRef(false)
  const addFolder = async (): Promise<void> => {
    if (folderRequest.current || !folderName.trim()) return
    folderRequest.current = true
    setCreatingFolder(true)
    setFolderError('')
    try {
      if (await folders.create(folderName)) {
        setAddingFolder(false)
        setFolderName('')
      }
    } catch (error) {
      setFolderError(error instanceof Error ? error.message : 'Could not create folder')
    } finally {
      folderRequest.current = false
      setCreatingFolder(false)
    }
  }

  return (
    <aside
      id="device-explorer"
      tabIndex={-1}
      className="turtle-diagnostics device-explorer"
      aria-label="Device explorer"
    >
      <DevicePanelSplit
        explorer={
          <>
            <div className="device-explorer-controls">
              <ExplorerViewMenu />
              <ExplorerTooltip label="Add explorer folder">
                <button
                  type="button"
                  className="explorer-icon-button"
                  aria-label="Add explorer folder"
                  disabled={worldId <= 0 || folders.loading || creatingFolder}
                  onClick={() => {
                    setAddingFolder(true)
                    setFolderName('')
                    setFolderError('')
                  }}
                >
                  <IconFolderPlus size={18} stroke={1.5} aria-hidden="true" />
                </button>
              </ExplorerTooltip>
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
            {addingFolder && (
              <form
                className="device-folder-create"
                aria-label="New explorer folder"
                onSubmit={(event) => {
                  event.preventDefault()
                  void addFolder()
                }}
              >
                <input
                  aria-label="Folder name"
                  placeholder="Folder name"
                  autoFocus
                  maxLength={100}
                  required
                  value={folderName}
                  disabled={creatingFolder}
                  onChange={(event) => setFolderName(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && !creatingFolder) {
                      event.preventDefault()
                      setAddingFolder(false)
                      setFolderError('')
                    }
                  }}
                />
                <button type="submit" disabled={creatingFolder || !folderName.trim()}>
                  Add
                </button>
                <button
                  type="button"
                  disabled={creatingFolder}
                  onClick={() => {
                    setAddingFolder(false)
                    setFolderError('')
                  }}
                >
                  Cancel
                </button>
              </form>
            )}
            {folderError && <p role="alert">{folderError}</p>}
            {folders.error && (
              <p role="alert">
                Could not load explorer folders.{' '}
                <button type="button" onClick={folders.reload}>
                  Retry
                </button>
              </p>
            )}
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
              folders={folders.folders}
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
      {onAccount && (
        <SidebarAccountBar
          signedIn
          open={accountOpen}
          onOpen={onAccount}
          worlds={worlds}
          worldId={worldId}
          onWorldChange={onWorldChange}
        />
      )}
    </aside>
  )
}
