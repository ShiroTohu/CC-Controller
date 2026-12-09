import { useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps, ReactNode, Ref } from 'react'
import {
  IconWorld,
  IconFilter,
  IconCube,
  IconBackpack,
  IconPick,
  IconRouteSquare2,
  IconSatellite,
  IconTrash
} from '@tabler/icons-react'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { DevicePanelSplit } from './DevicePanelSplit'
import { TurtlePreview } from './TurtlePreview'
import { TurtleInventory } from './TurtleInventory'
import { FuelBurnEstimator, formatFuelTime } from '../lib/fuelEstimate'
import { DeviceTree } from './DeviceTree'
import type { BuildExplorerRow, MiningExplorerSelection, PathfindingExplorerSelection } from './DeviceTree'
import { deviceName, deviceType, connection } from '../lib/devicePresentation'
import { TurtleJobAssignmentPanel } from './TurtleJobAssignment'
import type { TurtleJobAssignment } from './TurtleJobAssignment'
import { TurtlePositionEditor } from './TurtlePositionEditor'
import { ExplorerViewMenu } from './ExplorerViewMenu'
import { ExplorerAddMenu } from './ExplorerAddMenu'
import { useExplorerFolders } from '../hooks/useExplorerFolders'
import type { ExplorerFolderItem, FolderControls } from '../hooks/useExplorerFolders'
import { WorldPullupPanel } from './WorldPullupPanel'
import type { Account } from '../lib/api'
import { api } from '../lib/api'
import { TurtleEnrollmentModal } from './TurtleEnrollmentModal'
import { CopyInput } from './CopyInput'
import { GpsSetupModal } from './GpsSetupModal'
import { GpsRotationPanel } from './GpsRotationPanel'
import { DeleteTurtleDialog } from './DeleteTurtleDialog'
import { GroupProgramControls } from './GroupProgramControls'
import { MoveToFolderMenu } from './MoveToFolderMenu'
import { TurtleUpdateButton } from './TurtleUpdateButton'
import { WorldSettings } from './WorldSettings'
import { BlockTypeFilter } from './BlockTypeFilter'
import type { BlockData, BlockState } from './BlockData'
import type { BlockSource } from '../lib/blockStore'
import { BlockPropertyEditor } from './BlockPropertyEditor'
import { blockCoordinates } from './blockEditorProperties'
import { useAuthRequest } from '../hooks/useAuthRequest'
import type { EditableBlockData } from './blockEditorProperties'

const noBlocks: BlockData[] = []

function SelectedDeviceDiagnostics({
  computer,
  status,
  onFocus,
  canControl,
  canConfigureFuel,
  worldId,
  dimension,
  jobAssignment
}: {
  computer: ComputerData
  status: StreamStatus
  onFocus: (computer: ComputerData) => void
  canControl: boolean
  canConfigureFuel: boolean
  worldId: number
  dimension: string
  jobAssignment?: TurtleJobAssignment
}): React.JSX.Element {
  const [now, setNow] = useState(Date.now())
  const refuelRequest = useAuthRequest()
  const online = status === 'live' && computer.online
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
  const assignmentUnavailable = !canControl
    ? 'You do not have permission to change this turtle’s job assignments.'
    : online && computer.program_status === 'manual'
      ? 'Exit manual control before changing job assignments.'
      : online && ['busy', 'exploring', 'pausing'].includes(computer.program_status ?? '')
        ? 'This turtle is busy. Wait until it is idle to change job assignments.'
        : undefined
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
              <dt>Program</dt>
              <dd>{computer.program_status || 'Unknown state'}</dd>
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
        <div>
          <label className="world-lighting-checkbox">
            <input
              type="checkbox"
              checked={computer.auto_refuel ?? true}
              disabled={
                !online ||
                !canConfigureFuel ||
                refuelRequest.pending ||
                computer.auto_refuel === undefined ||
                computer.fuel === 'unlimited'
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
          {computer.fuel !== 'unlimited' && online && computer.auto_refuel === undefined && (
            <small>Update this turtle’s controller to enable auto refuel.</small>
          )}
          {refuelRequest.error && <p role="alert">{refuelRequest.error}</p>}
        </div>
      )}
      {computer.type === 'turtle' && (
        <div className="turtle-teleport-command">
          <CopyInput
            label="Teleport to turtle"
            value={`/tp @s ${computer.x} ${computer.y} ${computer.z}`}
            title="Run in Minecraft in the turtle's dimension."
          />
        </div>
      )}
      {computer.type === 'turtle' && computer.exploration_status && (
        <p>Planner: {computer.exploration_status}</p>
      )}
      {computer.type === 'turtle' && computer.exploration_reason && (
        <p className="exploration-notice" data-status={computer.exploration_status} role="status">
          {computer.exploration_reason}
        </p>
      )}
      {computer.type === 'turtle' && (
        <TurtlePositionEditor
          key={`position:${computer.id}`}
          computer={computer}
          status={status}
          canControl={canControl}
          worldId={worldId}
          dimension={dimension}
        />
      )}
      {computer.type === 'turtle' && (
        <TurtleJobAssignmentPanel
          turtleIds={[computer.id]}
          assignment={jobAssignment}
          unavailable={assignmentUnavailable}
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
  onCreateWorld,
  backgroundColor,
  onBackgroundColorChange,
  blocks = noBlocks,
  selectedBlockTypes,
  onBlockTypesChange,
  selectedBlock,
  blockDetailsRequest,
  onSelectBlock,
  onCloseBlock,
  onFocusBlock,
  inferredBlockState,
  onBlockUpdated,
  miningOpen = false,
  mining,
  miningIcon = false,
  miningPanel,
  pathfindingPanelRef,
  pathfindingPanelRequest,
  pathfindingJobs,
  runningJobs,
  renameTurtle,
  miningNotice,
  buildRows,
  buildError,
  onFrameJob,
  jobCreation,
  jobAssignment,
  onMiningChange,
  explorerSearch,
  folderControls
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
  onCreateWorld?: (name: string, serverAddress?: string) => Promise<void>
  backgroundColor?: string | null
  onBackgroundColorChange?: (color: string | null) => void
  blocks?: BlockSource
  selectedBlockTypes?: string[]
  onBlockTypesChange?: (names: string[]) => void
  selectedBlock?: BlockData | null
  blockDetailsRequest?: number
  onSelectBlock?: (block: BlockData) => void
  onCloseBlock?: () => void
  onFocusBlock?: (block: BlockData) => void
  inferredBlockState?: BlockState
  onBlockUpdated?: (block: EditableBlockData) => void
  miningOpen?: boolean
  mining?: MiningExplorerSelection
  miningIcon?: boolean
  miningPanel?: ReactNode
  pathfindingPanelRef?: Ref<HTMLDivElement>
  pathfindingPanelRequest?: number
  pathfindingJobs?: PathfindingExplorerSelection
  runningJobs?: ComponentProps<typeof DeviceTree>['runningJobs']
  renameTurtle?: ComponentProps<typeof DeviceTree>['renameTurtle']
  miningNotice?: ReactNode
  buildRows?: readonly BuildExplorerRow[]
  buildError?: string
  onFrameJob?: ComponentProps<typeof DeviceTree>['onFrameJob']
  jobCreation?: ComponentProps<typeof ExplorerAddMenu>['jobs']
  jobAssignment?: TurtleJobAssignment
  onMiningChange?: (open: boolean) => void
  explorerSearch?: { value: string; onChange: (value: string) => void }
  folderControls?: FolderControls
}): React.JSX.Element {
  const devices = useMemo(() => [...computers].sort((a, b) => a.id - b.id), [computers])
  const selection = selectedIds ?? (selectedId === null ? [] : [selectedId])
  const selectedDevices = devices.filter((row) => selection.includes(row.id))
  const hasSelectedTurtle = selectedDevices.some((row) => row.type === 'turtle')
  const selectionKey = selectedDevices.map((row) => row.id).join(',')
  const gpsSelected =
    selectedDevices.length > 0 && selectedDevices.every((row) => row.type === 'gps')
  const deviceDetailsLabel = gpsSelected ? 'GPS details' : 'Turtle details'
  const selected = selectedDevices.find((row) => row.id === selectedId)
  const turtleSelected = selected?.type === 'turtle'
  const [localSearch, setLocalSearch] = useState('')
  const search = explorerSearch?.value ?? localSearch
  const setSearch = explorerSearch?.onChange ?? setLocalSearch
  const [explorerView, setExplorerView] = useState<'tree' | 'type'>('tree')
  const pathfindingAvailable = !!pathfindingPanelRef
  const [detailsView, setDetailsView] = useState<'device' | 'inventory' | 'pathfinding' | 'world' | 'filter'>(
    'device'
  )
  const [localBlockTypes, setLocalBlockTypes] = useState<string[]>([])
  const blockSelectionKey = selectedBlock ? blockCoordinates(selectedBlock) : ''
  useEffect(() => {
    setDetailsView(blockSelectionKey ? 'filter' : 'device')
  }, [blockSelectionKey, blockDetailsRequest])
  const [localBackgroundColor, setLocalBackgroundColor] = useState<string | null>(null)
  const explorer = useRef<HTMLElement>(null)
  const showDetails = (view: typeof detailsView): void => {
    setDetailsView(view)
    if (miningOpen) onMiningChange?.(false)
  }
  const openDevicePanel = (view: 'device' | 'inventory' | 'pathfinding'): void => {
    showDetails(view)
    explorer.current?.querySelector<HTMLElement>('.selected-device-diagnostics')?.focus()
  }
  const [worldPanelOpen, setWorldPanelOpen] = useState(false)
  const [enrollment, setEnrollment] = useState<{ worldId: number; dimension: string } | null>(null)
  const [gps, setGps] = useState<{ worldId: number; dimension: string } | null>(null)
  const [deletingTurtle, setDeletingTurtle] = useState<{
    computer: ComputerData
    worldId: number
    dimension: string
  } | null>(null)
  const canDeleteTurtle = (computer: ComputerData): boolean =>
    signedIn &&
    ['turtle', 'gps'].includes(computer.type) &&
    (ownerId === undefined ? !!canControl?.(computer) : computer.owner_id === ownerId)
  const askDeleteTurtle = (computer: ComputerData): void => {
    if (canDeleteTurtle(computer)) setDeletingTurtle({ computer, worldId, dimension })
  }
  useEffect(() => {
    setEnrollment(null)
    setGps(null)
    setDeletingTurtle(null)
    setDetailsView('device')
    setLocalBackgroundColor(null)
    setLocalBlockTypes([])
  }, [worldId, dimension, signedIn])
  useEffect(() => {
    if (gpsSelected) setDetailsView('device')
    else if (!turtleSelected)
      setDetailsView((current) => (current === 'inventory' ? 'device' : current))
  }, [selectionKey, gpsSelected, turtleSelected])
  useEffect(() => {
    setDetailsView((current) => {
      if (pathfindingAvailable) return 'pathfinding'
      return current === 'pathfinding' ? 'device' : current
    })
  }, [worldId, dimension, pathfindingAvailable, pathfindingPanelRequest])
  const pathfindingOpen = !miningOpen && pathfindingAvailable && detailsView === 'pathfinding'
  const localFolders = useExplorerFolders(worldId, dimension, { ownerId, enabled: !folderControls && signedIn })
  const folders = folderControls ?? localFolders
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
    items: ExplorerFolderItem[]
  ): Promise<boolean> => {
    if (folderRequest.current || editingFolder || !items.length) return false
    folderRequest.current = true
    setCreatingFolder(true)
    setFolderError('')
    setMoveMessage('')
    try {
      if (!await folders.move(items, folderId)) return false
      const destination = folders.folders.find(({ id }) => id === folderId)?.name ?? 'Devices (root)'
      const kind = items.every(({ kind }) => kind === 'device') ? 'device'
        : items.every(({ kind }) => kind !== 'device') ? 'job' : 'item'
      setMoveMessage(`${items.length} ${kind}${items.length === 1 ? '' : 's'} moved to ${destination}.`)
      return true
    } catch (error) {
      setFolderError(error instanceof Error ? error.message : 'Could not move selection')
      return false
    } finally {
      folderRequest.current = false
      setCreatingFolder(false)
    }
  }

  return (
    <aside
      ref={explorer}
      id="device-explorer"
      tabIndex={-1}
      className="turtle-diagnostics device-explorer"
      aria-label="Device explorer"
    >
      <DevicePanelSplit
        inert={worldPanelOpen}
        diagnosticsLabel={
          pathfindingOpen
            ? 'Pathfinding'
            : !miningOpen && detailsView === 'device' && gpsSelected
              ? deviceDetailsLabel
              : undefined
        }
        diagnosticsNavigation={
          <nav
            className="device-selector-rail"
            aria-label="Device panel navigation"
            inert={worldPanelOpen}
          >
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
              <button
                type="button"
                aria-label="Filter blocks"
                title="Filter blocks"
                aria-pressed={!miningOpen && detailsView === 'filter'}
                onClick={() => showDetails('filter')}
              >
                <IconFilter size={18} aria-hidden="true" />
              </button>
            </div>
            {(hasSelectedTurtle ||
              gpsSelected ||
              pathfindingAvailable ||
              (miningIcon && onMiningChange)) && (
              <div role="group" aria-label="Device details">
                {(hasSelectedTurtle || gpsSelected) && (
                  <button
                    type="button"
                    aria-label={deviceDetailsLabel}
                    title={deviceDetailsLabel}
                    aria-pressed={!miningOpen && detailsView === 'device'}
                    onClick={() => openDevicePanel('device')}
                  >
                    {gpsSelected ? (
                      <IconSatellite size={18} aria-hidden="true" />
                    ) : (
                      <IconCube size={18} aria-hidden="true" />
                    )}
                  </button>
                )}
                {turtleSelected && (
                  <button
                    type="button"
                    aria-label="Turtle inventory"
                    title="Turtle inventory"
                    aria-pressed={!miningOpen && detailsView === 'inventory'}
                    onClick={() => openDevicePanel('inventory')}
                  >
                    <IconBackpack size={18} aria-hidden="true" />
                  </button>
                )}
                {pathfindingAvailable && (
                  <button
                    type="button"
                    aria-label="Pathfinding"
                    title="Pathfinding"
                    aria-pressed={pathfindingOpen}
                    onClick={() => openDevicePanel('pathfinding')}
                  >
                    <IconRouteSquare2 size={18} aria-hidden="true" />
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
        }
        explorer={
          <>
            <div className="device-explorer-controls">
              <ExplorerViewMenu
                view={explorerView}
                onChange={(view) => {
                  if (!editingFolder) setExplorerView(view)
                }}
              />
              <ExplorerAddMenu
                disabled={worldId <= 0 || folders.loading || creatingFolder || !!editingFolder}
                jobs={jobCreation}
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
                  setExplorerView('tree')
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
                  mining?.rows.length || pathfindingJobs?.rows.length || buildRows?.length
                    ? 'Search devices and jobs'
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
            {moveMessage && <p className="device-tree-empty" role="status">{moveMessage}</p>}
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
            {buildError && <p role="alert">{buildError}</p>}
            {!signedIn && !accountContent && <p>Log in to view devices.</p>}
            {signedIn && status !== 'live' && (
              <p role="status">
                {status === 'reconnecting'
                  ? 'Live connection unavailable. Positions below are last known.'
                  : 'Loading world map…'}
              </p>
            )}
            <DeviceTree
              key={`${ownerId}:${worldId}:${dimension}`}
              view={explorerView}
              computers={devices}
              status={status}
              selectedId={selectedId}
              selectedIds={selectedIds}
              onSelectionChange={
                onSelectionChange &&
                ((ids) => {
                  if (selectedBlock) {
                    onCloseBlock?.()
                    showDetails('device')
                  }
                  onSelectionChange(ids)
                })
              }
              onSelect={(id) => {
                if (selectedBlock) {
                  onCloseBlock?.()
                  showDetails('device')
                }
                onSelect(id)
              }}
              onFocus={onFocus}
              onFrameJob={onFrameJob}
              onDeleteComputer={askDeleteTurtle}
              canDeleteComputer={canDeleteTurtle}
              renameTurtle={renameTurtle}
              updateScope={{ worldId, dimension, ownerId }}
              onMove={
                folders.loading || !!folders.error || worldId <= 0 || !signedIn
                  ? undefined
                  : (items, folderId) => moveSelection(folderId, items)
              }
              search={search}
              mining={mining}
              pathfinding={pathfindingJobs}
              buildRows={buildRows}
              draftFolderIds={folders.draftFolderIds}
              runningJobs={runningJobs}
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
          miningOpen || pathfindingOpen ? null : detailsView === 'filter' ? (
            <>
              {selectedBlock && onCloseBlock && (
                <BlockPropertyEditor
                  key={`${ownerId}:${worldId}:${dimension}:${blockCoordinates(selectedBlock)}`}
                  block={selectedBlock}
                  worldId={worldId}
                  dimension={dimension}
                  live={status === 'live'}
                  inferredState={inferredBlockState}
                  onUpdated={onBlockUpdated}
                  onClose={onCloseBlock}
                  onFocus={onFocusBlock}
                />
              )}
              <BlockTypeFilter
                key={`${ownerId}:${worldId}:${dimension}`}
                blocks={blocks}
                selected={selectedBlockTypes ?? localBlockTypes}
                onChange={onBlockTypesChange ?? setLocalBlockTypes}
                selectedBlock={selectedBlock}
                onSelectBlock={
                  onSelectBlock &&
                  ((block) => {
                    showDetails('filter')
                    onSelectBlock(block)
                  })
                }
              />
            </>
          ) : detailsView === 'world' ? (
            <WorldSettings
              key={worldId}
              world={worlds?.find((world) => world.id === worldId)}
              canEdit={Boolean(onCreateWorld)}
              color={backgroundColor === undefined ? localBackgroundColor : backgroundColor}
              onChange={onBackgroundColorChange ?? setLocalBackgroundColor}
            />
          ) : detailsView === 'inventory' && turtleSelected ? (
            <TurtleInventory
              key={selected.id}
              computer={selected}
              status={status}
              canLock={
                ownerId === undefined ? !!canControl?.(selected) : selected.owner_id === ownerId
              }
              worldId={worldId}
              dimension={dimension}
            />
          ) : (
            <>
              {gpsSelected && <strong>{deviceDetailsLabel}</strong>}
              {selectedDevices.length > 0 && (
                <div className="device-selection-actions">
                  <MoveToFolderMenu
                    folders={folders.folders}
                    count={selectedDevices.length}
                    disabled={
                      folders.loading ||
                      !!folders.error ||
                      worldId <= 0 ||
                      creatingFolder ||
                      !!editingFolder ||
                      selectedDevices.some((row) => row.type === 'gps')
                    }
                    onMove={(id) => void moveSelection(
                      id, selectedDevices.map(({ id }) => ({ kind: 'device', id }))
                    )}
                  />
                  <TurtleUpdateButton
                    key={selection.join(',')}
                    computers={selectedDevices}
                    ownerId={ownerId}
                    live={status === 'live'}
                    worldId={worldId}
                    dimension={dimension}
                  />
                </div>
              )}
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
                    {selectedDevices.filter((row) => status === 'live' && row.online).length} online
                    ·{' '}
                    {selectedDevices.length -
                      selectedDevices.filter((row) => status === 'live' && row.online).length}{' '}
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
                    {gpsSelected
                      ? 'Select a single GPS host for individual diagnostics.'
                      : 'Select a single turtle for teleport, file browsing, and individual diagnostics.'}
                  </p>
                   {selectedDevices.every((row) => row.type === 'turtle') ? (
                     <>
                       {jobAssignment?.onAssignMany && (
                         <TurtleJobAssignmentPanel
                           key={`${ownerId}:${worldId}:${dimension}:${selectionKey}`}
                           turtleIds={selectedDevices.map(({ id }) => id)}
                           assignment={jobAssignment}
                           unavailable={selectedDevices.length > 50
                             ? 'Select at most 50 turtles for one assignment.'
                             : selectedDevices.some((row) => !canControl?.(row))
                               ? 'You need control permission for every selected turtle.'
                               : undefined}
                         />
                       )}
                       <GroupProgramControls
                         key={`${worldId}:${dimension}:${selectionKey}`}
                         computers={selectedDevices}
                         status={status}
                         canControl={(row) => canControl?.(row) || false}
                         worldId={worldId}
                         dimension={dimension}
                       />
                     </>
                  ) : !gpsSelected ? (
                    <p>No shared program controls for this mixed device selection.</p>
                  ) : null}
                </section>
              ) : selected ? (
                <>
                  <SelectedDeviceDiagnostics
                    key={`${ownerId}:${worldId}:${dimension}:${selected.id}`}
                    computer={selected}
                    status={status}
                    onFocus={onFocus}
                    canControl={canControl?.(selected) || false}
                    canConfigureFuel={
                      ownerId === undefined
                        ? !!canControl?.(selected)
                        : selected.owner_id === ownerId
                    }
                    worldId={worldId}
                    dimension={dimension}
                    jobAssignment={jobAssignment}
                  />
                  {canDeleteTurtle(selected) && (
                    <button
                      type="button"
                      className="delete-turtle-action turtle-panel-delete"
                      onClick={() => askDeleteTurtle(selected)}
                    >
                      <IconTrash size={18} aria-hidden="true" />{' '}
                      {selected.type === 'gps' ? 'Delete GPS host' : 'Delete turtle'}
                    </button>
                  )}
                  {selected.type === 'gps' && selected.gps_setup_id && (
                    <GpsRotationPanel
                      key={`${worldId}:${dimension}:${selected.gps_setup_id}`}
                      computer={selected}
                      computers={computers}
                      worldId={worldId}
                      dimension={dimension}
                      ownerId={ownerId}
                    />
                  )}
                </>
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
          )
        }
      >
        {miningPanel && <div className="mining-focus-host" hidden={!miningOpen}>{miningPanel}</div>}
        {pathfindingAvailable && (
          <div className="pathfinding-panel-host" ref={pathfindingPanelRef} hidden={!pathfindingOpen} />
        )}
      </DevicePanelSplit>
      <WorldPullupPanel
        onCreateWorld={onCreateWorld}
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
          worldId={worldId}
          computers={computers}
          ownerId={ownerId}
          worldName={worlds?.find((world) => world.id === worldId)?.name || `World ${worldId}`}
          dimension={dimension}
          onClose={() => setGps(null)}
        />
      )}
      {signedIn &&
        deletingTurtle?.worldId === worldId &&
        deletingTurtle.dimension === dimension && (
          <DeleteTurtleDialog
            key={`${worldId}:${dimension}:${deletingTurtle.computer.id}`}
            computer={deletingTurtle.computer}
            worldId={worldId}
            dimension={dimension}
            onClose={() => setDeletingTurtle(null)}
            onDeleted={() => {
              folders.reload()
              if (selection.includes(deletingTurtle.computer.id)) {
                if (onSelectionChange)
                  onSelectionChange(selection.filter((id) => id !== deletingTurtle.computer.id))
                else onSelect(null)
              }
            }}
          />
        )}
    </aside>
  )
}
