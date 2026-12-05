import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { IconBackpack, IconCube, IconFilter, IconPick, IconWorld } from '@tabler/icons-react'
import { ViewportAppearanceContext } from '../hooks/useViewportAppearance'
import { WorldSettings } from './WorldSettings'
import type { ReactNode } from 'react'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { DevicePanelSplit } from './DevicePanelSplit'
import { TurtlePreview } from './TurtlePreview'
import { TurtleInventory } from './TurtleInventory'
import { FuelBurnEstimator, formatFuelTime } from '../lib/fuelEstimate'
import { DeviceTree } from './DeviceTree'
import type { MiningExplorerSelection } from './DeviceTree'
import { deviceName, deviceType, connection } from '../lib/devicePresentation'
import { ProgramControls } from './ProgramControls'
import { ExplorerViewMenu } from './ExplorerViewMenu'
import { ExplorerAddMenu } from './ExplorerAddMenu'
import { useExplorerFolders } from '../hooks/useExplorerFolders'
import { WorldPullupPanel } from './WorldPullupPanel'
import type { Account } from '../lib/api'
import { TurtleEnrollmentModal } from './TurtleEnrollmentModal'
import { CopyInput } from './CopyInput'
import { GpsSetupModal } from './GpsSetupModal'
import { GroupProgramControls } from './GroupProgramControls'
import { MoveToFolderMenu } from './MoveToFolderMenu'
import { BlockTypeFilter } from './BlockTypeFilter'
import type { BlockData } from './BlockData'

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
        <div className="turtle-teleport-command">
          <CopyInput
            label="Teleport to turtle"
            value={`/tp @s ${computer.x} ${computer.y} ${computer.z}`}
            title="Copy and run in Minecraft in the turtle's dimension. Uses its last reported position."
          />
          <small>Last reported position. Run in the turtle&apos;s dimension.</small>
        </div>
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
  selectedIds,
  onSelectionChange,
  onSelect,
  onFocus,
  signedIn = true,
  accountContent,
  canControl,
  ownerId,
  worldId = 0,
  dimension = 'minecraft:overworld',
  worlds,
  onWorldChange,
  blocks,
  selectedBlockTypes,
  onBlockTypesChange,
  miningOpen = false,
  mining,
  miningIcon = false,
  miningPanel,
  miningNotice,
  onMiningChange,
  explorerSearch
}: {
  computers: ComputerData[]
  status: StreamStatus
  selectedId: number | null
  selectedIds?: number[]
  onSelectionChange?: (ids: number[]) => void
  onSelect: (id: number | null) => void
  onFocus: (computer: ComputerData) => void
  signedIn?: boolean
  accountContent?: ReactNode
  canControl?: (computer: ComputerData) => boolean
  ownerId?: number
  worldId?: number
  dimension?: string
  worlds?: Account['worlds']
  onWorldChange?: (id: number) => void
  blocks?: BlockData[]
  selectedBlockTypes?: string[]
  onBlockTypesChange?: (names: string[]) => void
  miningOpen?: boolean
  mining?: MiningExplorerSelection
  miningIcon?: boolean
  miningPanel?: ReactNode
  miningNotice?: ReactNode
  onMiningChange?: (open: boolean) => void
  explorerSearch?: { value: string; onChange: (value: string) => void }
}): React.JSX.Element {
  const devices = useMemo(() => [...computers].sort((a, b) => a.id - b.id), [computers])
  const selected = devices.find((computer) => computer.id === selectedId)
  const selection = selectedIds ?? (selectedId === null ? [] : [selectedId])
  const selectedDevices = devices.filter((row) => selection.includes(row.id))
  const hasSelectedTurtle = selectedDevices.some((device) => device.type === 'turtle')
  const [localSearch, setLocalSearch] = useState('')
  const search = explorerSearch?.value ?? localSearch
  const setSearch = explorerSearch?.onChange ?? setLocalSearch
  const [worldPanelOpen, setWorldPanelOpen] = useState(false)
  const [detailsView, setDetailsView] = useState<'device' | 'world' | 'filter' | 'inventory'>(
    'device'
  )
  const showDetails = (panel: typeof detailsView): void => {
    setDetailsView(panel)
    if (miningOpen) onMiningChange?.(false)
  }
  const selectedTurtle = selected?.type === 'turtle' ? selected : undefined
  const turtleSelected = selectedTurtle !== undefined
  const hasBlockFilter = blocks && selectedBlockTypes && onBlockTypesChange
  const hasViewport = useContext(ViewportAppearanceContext) !== null
  const [enrollment, setEnrollment] = useState<{ worldId: number; dimension: string } | null>(null)
  const [gps, setGps] = useState<{ worldId: number; dimension: string } | null>(null)
  useEffect(() => {
    setEnrollment(null)
    setGps(null)
    setDetailsView('device')
  }, [worldId, dimension, signedIn])
  useEffect(() => {
    if (!turtleSelected) setDetailsView((view) => (view === 'inventory' ? 'device' : view))
  }, [turtleSelected])
  const folders = useExplorerFolders(worldId, dimension)
  const [editingFolder, setEditingFolder] = useState<{ id: number; name: string } | null>(null)
  const [folderError, setFolderError] = useState('')
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [moveMessage, setMoveMessage] = useState('')
  const folderRequest = useRef(false)
  useEffect(() => {
    const restored = (): void => {
      setEditingFolder(null)
      setFolderError('')
    }
    window.addEventListener('cc-explorer-folders-refresh', restored)
    return () => window.removeEventListener('cc-explorer-folders-refresh', restored)
  }, [])
  const saveFolder = async (): Promise<void> => {
    if (folderRequest.current || !editingFolder) return
    if (!editingFolder.name.trim()) {
      setFolderError('Enter a folder name')
      return
    }
    folderRequest.current = true
    setCreatingFolder(true)
    setFolderError('')
    try {
      if (
        await (editingFolder.id === -1
          ? folders.create(editingFolder.name)
          : folders.rename(editingFolder.id, editingFolder.name))
      ) {
        setEditingFolder(null)
      }
    } catch (error) {
      setFolderError(error instanceof Error ? error.message : 'Could not save folder')
    } finally {
      folderRequest.current = false
      setCreatingFolder(false)
    }
  }
  const deleteFolder = async (id: number): Promise<void> => {
    if (folderRequest.current) return
    folderRequest.current = true
    setCreatingFolder(true)
    setFolderError('')
    try {
      await folders.remove(id)
    } catch (error) {
      setFolderError(error instanceof Error ? error.message : 'Could not delete folder')
    } finally {
      folderRequest.current = false
      setCreatingFolder(false)
    }
  }
  const moveSelection = async (
    folderId: number | null,
    ids = selectedDevices.map((row) => row.id)
  ): Promise<void> => {
    if (folderRequest.current || editingFolder || !ids.length) return
    folderRequest.current = true
    setCreatingFolder(true)
    setFolderError('')
    setMoveMessage('')
    try {
      if (await folders.move(ids, folderId))
        setMoveMessage(
          `${ids.length} device${ids.length === 1 ? '' : 's'} moved to ${folders.folders.find((folder) => folder.id === folderId)?.name || 'Devices (root)'}.`
        )
    } catch (error) {
      setFolderError(error instanceof Error ? error.message : 'Could not move selection')
    } finally {
      folderRequest.current = false
      setCreatingFolder(false)
    }
  }

  const detailsPanels = {
    device: null,
    world: <WorldSettings />,
    inventory: selectedTurtle && (
      <TurtleInventory
        key={selectedTurtle.id}
        computer={selectedTurtle}
        status={status}
        canLock={ownerId !== undefined && selectedTurtle.owner_id === ownerId}
        worldId={worldId}
        dimension={dimension}
      />
    ),
    filter: blocks && selectedBlockTypes && onBlockTypesChange && (
      <BlockTypeFilter
        blocks={blocks}
        selected={selectedBlockTypes}
        onChange={onBlockTypesChange}
      />
    )
  }

  return (
    <aside
      id="device-explorer"
      tabIndex={-1}
      className="turtle-diagnostics device-explorer"
      aria-label="Device explorer"
    >
      <DevicePanelSplit
        inert={worldPanelOpen}
        diagnosticsNavigation={
          hasViewport && (
            <nav className="device-selector-rail" aria-label="Device panel navigation">
              <div role="group" aria-label="World and filtering">
                <button
                  type="button"
                  aria-label="World settings"
                  title="World settings"
                  aria-pressed={!miningOpen && detailsView === 'world'}
                  onClick={() => showDetails('world')}
                >
                  <IconWorld size={18} aria-hidden="true" />
                </button>
                {hasBlockFilter && (
                  <button
                    type="button"
                    aria-label="Filter blocks"
                    title="Filter blocks"
                    aria-pressed={!miningOpen && detailsView === 'filter'}
                    onClick={() => showDetails('filter')}
                  >
                    <IconFilter size={18} aria-hidden="true" />
                  </button>
                )}
              </div>
              {(hasSelectedTurtle || (miningIcon && onMiningChange)) && (
                <div role="group" aria-label="Device details">
                  {hasSelectedTurtle && (
                    <button
                      type="button"
                      aria-label="Device details"
                      title="Device details"
                      aria-pressed={!miningOpen && detailsView === 'device'}
                      onClick={() => showDetails('device')}
                    >
                      <IconCube size={18} aria-hidden="true" />
                    </button>
                  )}
                  {selectedTurtle && (
                    <button
                      type="button"
                      aria-label="Turtle inventory"
                      title="Turtle inventory"
                      aria-pressed={!miningOpen && detailsView === 'inventory'}
                      onClick={() => showDetails('inventory')}
                    >
                      <IconBackpack size={18} aria-hidden="true" />
                    </button>
                  )}
                  {miningIcon && onMiningChange && (
                    <button
                      type="button"
                      aria-label="Mining"
                      title="Mining"
                      aria-pressed={miningOpen}
                      onClick={() => onMiningChange(true)}
                    >
                      <IconPick size={18} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </nav>
          )
        }
        explorer={
          <>
            <div className="device-explorer-controls">
              <ExplorerViewMenu />
              <ExplorerAddMenu
                disabled={worldId <= 0 || folders.loading || creatingFolder || !!editingFolder}
                onFolder={() => {
                  setSearch('')
                  setFolderError('')
                  let name = 'New folder',
                    suffix = 2
                  const names = new Set(
                    folders.folders.map((folder) => folder.name.normalize('NFKC').toLowerCase())
                  )
                  while (names.has(name.toLowerCase())) name = `New folder (${suffix++})`
                  setEditingFolder({ id: -1, name })
                }}
                onDevice={
                  signedIn && worldId > 0 ? () => setEnrollment({ worldId, dimension }) : undefined
                }
                onGps={signedIn && worldId > 0 ? () => setGps({ worldId, dimension }) : undefined}
              />
              <input
                type="search"
                aria-label="Search devices"
                placeholder="Search devices…"
                title={
                  mining?.rows.length
                    ? 'Search by device name, ID, type, or mining job name'
                    : 'Search by device name, ID, or type'
                }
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
            {folderError && <p role="alert">{folderError}</p>}
            {folders.error && (
              <p role="alert">
                Could not load explorer folders.{' '}
                <button type="button" onClick={folders.reload}>
                  Retry
                </button>
              </p>
            )}
            {accountContent}
            {miningNotice}
            {!signedIn && !accountContent && <p>Log in to view devices.</p>}
            {signedIn && status !== 'live' && (
              <p role="status">
                {status === 'reconnecting'
                  ? 'Live connection unavailable. Positions below are last known.'
                  : 'Loading world map…'}
              </p>
            )}
            <DeviceTree
              computers={devices}
              status={status}
              selectedId={selectedId}
              selectedIds={selectedIds}
              onSelectionChange={onSelectionChange}
              onSelect={onSelect}
              onFocus={onFocus}
              onMove={
                folders.loading || worldId <= 0
                  ? undefined
                  : (ids, folderId) => moveSelection(folderId, ids)
              }
              search={search}
              mining={mining}
              folders={[
                ...folders.folders,
                ...(editingFolder?.id === -1 ? [{ id: -1, name: editingFolder.name }] : [])
              ]}
              folderActions={{
                editing: editingFolder,
                busy: creatingFolder,
                error: folderError,
                begin: (folder) => {
                  setSearch('')
                  setFolderError('')
                  setEditingFolder({ ...folder })
                },
                change: (name) =>
                  setEditingFolder((previous) => (previous ? { ...previous, name } : null)),
                commit: () => {
                  void saveFolder()
                },
                cancel: () => {
                  if (!folderRequest.current) {
                    setEditingFolder(null)
                    setFolderError('')
                  }
                },
                remove: (folder) => {
                  void deleteFolder(folder.id)
                }
              }}
            />
          </>
        }
        diagnostics={
          miningOpen
            ? null
            : (detailsPanels[detailsView] ?? (
                <>
                  {!!selectedDevices.length && (
                    <MoveToFolderMenu
                      folders={folders.folders}
                      count={selectedDevices.length}
                      disabled={folders.loading || creatingFolder || !!editingFolder}
                      onMove={(id) => void moveSelection(id)}
                    />
                  )}
                  {moveMessage && <p role="status">{moveMessage}</p>}
                  {selectedDevices.length > 1 ? (
                    <section className="device-selection-summary" aria-label="Selected devices">
                      <header>
                        <strong>
                          {selectedDevices.length}{' '}
                          {selectedDevices.every((row) => row.type === 'turtle')
                            ? 'turtles'
                            : 'devices'}{' '}
                          selected
                        </strong>
                      </header>
                      <p>
                        {selectedDevices.filter((row) => status === 'live' && row.online).length}{' '}
                        online ·{' '}
                        {selectedDevices.length -
                          selectedDevices.filter((row) => status === 'live' && row.online)
                            .length}{' '}
                        offline/unavailable
                      </p>
                      <ul>
                        {selectedDevices.map((row) => (
                          <li key={row.id}>
                            #{row.id} {deviceName(row)} · {connection(row, status)}
                          </li>
                        ))}
                      </ul>
                      <p>
                        Select a single turtle for teleport, file browsing, and individual
                        diagnostics.
                      </p>
                      {selectedDevices.every((row) => row.type === 'turtle') ? (
                        <GroupProgramControls
                          key={`${worldId}:${dimension}:${selectedDevices.map((row) => row.id).join(',')}`}
                          computers={selectedDevices}
                          status={status}
                          canControl={(row) => canControl?.(row) || false}
                          worldId={worldId}
                          dimension={dimension}
                        />
                      ) : (
                        <p>No shared program controls for this mixed device selection.</p>
                      )}
                    </section>
                  ) : selected ? (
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
              ))
        }
      >
        {miningPanel && <div hidden={!miningOpen}>{miningPanel}</div>}
      </DevicePanelSplit>
      <WorldPullupPanel
        signedIn={signedIn}
        worlds={worlds}
        worldId={worldId}
        onWorldChange={onWorldChange}
        onOpenChange={setWorldPanelOpen}
      />
      {signedIn && enrollment?.worldId === worldId && enrollment.dimension === dimension && (
        <TurtleEnrollmentModal
          worldId={worldId}
          dimension={dimension}
          worldName={worlds?.find((world) => world.id === worldId)?.name || `World ${worldId}`}
          worlds={worlds}
          onClose={() => setEnrollment(null)}
        />
      )}
      {signedIn && gps?.worldId === worldId && gps.dimension === dimension && (
        <GpsSetupModal
          worldName={worlds?.find((world) => world.id === worldId)?.name || `World ${worldId}`}
          dimension={dimension}
          onClose={() => setGps(null)}
        />
      )}
    </aside>
  )
}
