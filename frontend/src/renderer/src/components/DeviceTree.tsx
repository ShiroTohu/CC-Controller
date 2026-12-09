import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type { ReactNode } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import * as Popover from '@radix-ui/react-popover'
import { Tree } from 'react-arborist'
import type { NodeRendererProps, RowRendererProps, TreeApi } from 'react-arborist'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { folderItemKey } from '../hooks/useExplorerFolders'
import type { ExplorerFolder, ExplorerFolderItem, ExplorerJobItem } from '../hooks/useExplorerFolders'
import {
  IconCheck,
  IconChevronRight,
  IconCube,
  IconDots,
  IconFocus2,
  IconFolder,
  IconFolderSymlink,
  IconSatellite,
  IconTerminal2,
  IconPencil,
  IconPick,
  IconRouteSquare2,
  IconTrash,
  IconDownload
} from '@tabler/icons-react'
import { ExplorerTooltip } from './ExplorerTooltip'
import { ExplorerVisibilityButton } from './ExplorerVisibilityButton'
import { matchesKeybind } from '../lib/keybinds'
import { ViewportVisibilityContext } from '../lib/viewportVisibility'
import { MODE_LABELS } from '../lib/viewportMode'
import type { JobMode } from '../lib/viewportMode'
import { gpsExplorerReady } from '../lib/gpsHealth'
import { TurtleUpdateButton } from './TurtleUpdateButton'
import { controllerUpdateBlocker, hasControllerUpdate, useControllerUpdates } from '../hooks/useControllerUpdates'
import { ExplorerRenameItem } from './ExplorerRenameDialog'
import { ExplorerJobDeleteItem } from './ExplorerJobDeleteDialog'
import type { ExplorerJobDeleteAction } from './ExplorerJobDeleteDialog'
import { pathfindingExplorerKey } from '../hooks/usePathfindingExplorerRows'
import type { PathfindingExplorerRow } from '../hooks/usePathfindingExplorerRows'

import {
  EXPLORER_ROW_HEIGHT,
  GPS_GROUP_NAME,
  deviceName,
  deviceType,
  connectionDescription,
  deviceMatchesSearch,
  matchesExplorerName
} from '../lib/devicePresentation'

type DeviceNode = {
  id: string
  name: string
  computer?: ComputerData
  folder?: ExplorerFolder
  mining?: MiningExplorerRow
  pathfinding?: PathfindingExplorerRow
  build?: BuildExplorerRow
  item?: ExplorerFolderItem
  folderId?: number
  deviceCount?: number
  gpsGroup?: boolean
  children?: DeviceNode[]
}
export type FolderActions = {
  editing: { id: number; name: string } | null
  busy: boolean
  error: string
  begin: (folder: ExplorerFolder) => void
  change: (name: string) => void
  commit: () => void
  cancel: () => void
  remove: (folder: ExplorerFolder) => void
}
export type MiningExplorerRow = {
  key: string
  name: string
  removable: boolean
  canRename?: boolean
  visible: boolean
  visibilityDisabled?: boolean
  visibilityError?: string
} & (
  | { kind: 'draft'; id: string; disabled: boolean; hiddenShapeCount: number }
  | { kind: 'job'; id: number }
)

export type MiningExplorerSelection = {
  rows: readonly MiningExplorerRow[]
  selectedKeys: readonly string[]
  selectedRemovableRows: readonly MiningExplorerRow[]
  onChange: (keys: string[], deviceIds: number[], otherJobCount: number) => boolean
  onRemove: (keys: readonly string[]) => void
  deleteJob?: (row: MiningExplorerRow) => ExplorerJobDeleteAction | undefined
  onToggleVisibility: (row: MiningExplorerRow) => void
  onRename?: (row: MiningExplorerRow) => void
}

export type PathfindingExplorerSelection = {
  rows: readonly PathfindingExplorerRow[]
  activeKey?: string
  onOpen: (row: PathfindingExplorerRow) => void
  onRename?: (row: PathfindingExplorerRow) => void
  deleteJob?: (row: PathfindingExplorerRow) => ExplorerJobDeleteAction | undefined
  isVisible: (row: PathfindingExplorerRow) => boolean
  onToggleVisibility: (row: PathfindingExplorerRow) => void
}

export type BuildExplorerRow = {
  name: string
  detail: string
  searchText: string
  visible: boolean
  onToggleVisibility: () => void
  rename?: () => void
  deleteJob?: ExplorerJobDeleteAction
} & (
  | { kind: 'draft'; id: string; active: boolean; onOpen: () => void }
  | { kind: 'job'; id: number; details: ReactNode }
)

export type ExplorerRunningJob = { mode: JobMode; name: string }

const runningJobIcons = { mining: IconPick, pathfinding: IconRouteSquare2, build: IconCube }

type MoveItems = (items: ExplorerFolderItem[], folderId: number | null) => Promise<boolean>

type DeviceTreeContextValue = {
  updateScope?: { worldId: number; dimension: string; ownerId?: number }
  gpsReady?: boolean
  status: StreamStatus
  onFocus: (computer: ComputerData) => void
  onFrameJob?: (job: ExplorerJobItem, name: string) => void
  folderActions?: FolderActions
  folders?: readonly ExplorerFolder[]
  move?: MoveItems
  onDeleteComputer?: (computer: ComputerData) => void
  canDeleteComputer?: (computer: ComputerData) => boolean
  renameTurtle?: (computer: ComputerData) => (() => void) | undefined
  mining?: MiningExplorerSelection
  pathfinding?: PathfindingExplorerSelection
  selectWorkflowJob?: (node: NodeRendererProps<DeviceNode>['node']) => void
  renamePathfinding?: PathfindingExplorerSelection['onRename']
  activePathfindingKey?: string
  runningJobs?: ReadonlyMap<number, ExplorerRunningJob>
  updateAction: (computer: ComputerData) => {
    label: string
    unavailable?: string
    run: () => void
  } | undefined
}

const DeviceTreeContext = createContext<DeviceTreeContextValue>({
  status: 'connecting',
  onFocus: () => {},
  updateAction: () => undefined
})

function DeviceRow({
  node,
  attrs,
  innerRef,
  children
}: RowRendererProps<DeviceNode>): React.JSX.Element {
  const {
    status, onFocus, onFrameJob, folderActions, folders, move, onDeleteComputer, canDeleteComputer, gpsReady, mining,
    activePathfindingKey, renameTurtle, renamePathfinding, pathfinding: pathfindingActions,
    selectWorkflowJob, updateAction
  } = useContext(DeviceTreeContext)
  const editingFromMenu = useRef(false)
  const treeAfterMiningRemoval = useRef<HTMLElement | null>(null)
  const computer = node.data.computer
  const update = computer?.type === 'turtle' ? updateAction(computer) : undefined
  const folder = node.data.folder
  const deletable =
    !!computer &&
    ['turtle', 'gps'].includes(computer.type) &&
    !!onDeleteComputer &&
    !!canDeleteComputer?.(computer)
  const row = node.data.mining
  const pathfinding = node.data.pathfinding
  const build = node.data.build
  const job = node.data.item?.kind !== 'device' ? node.data.item : undefined
  const jobLabel = pathfinding ?
    `${pathfinding.name} — ${pathfinding.detail}${pathfinding.completed ? ' — Completed' : ''}`
    : build ? `${build.name} — ${build.detail}` : undefined
  const draft = row?.kind === 'draft' ? row : undefined
  const root = !computer && !folder && !job
  const rename = computer?.type === 'turtle' ? renameTurtle?.(computer)
    : row?.canRename && mining?.onRename ? () => mining.onRename?.(row)
      : pathfinding?.canEdit && renamePathfinding ? () => renamePathfinding(pathfinding) : build?.rename
  const deleteJob = pathfinding ? pathfindingActions?.deleteJob?.(pathfinding)
    : row ? mining?.deleteJob?.(row) : build?.deleteJob
  const frame = job && onFrameJob ? () => onFrameJob(job, node.data.name) : undefined
  const moveNodes = job && move ? (node.isSelected ? node.tree.selectedNodes : [node]) : []
  const canMove = moveNodes.length > 0 && moveNodes.every(({ data }) => !!data.item)
  const beginRename = (): void => {
    editingFromMenu.current = true
    rename?.()
  }
  const jobMenu = !!job && (!!rename || !!deleteJob || !!row?.removable || canMove || !!frame)
  const menuEnabled = jobMenu || !!rename || !!update || deletable ||
    (!!folder && !!folderActions && !folderActions.editing && !folderActions.busy)
  const miningRemoval =
    row && mining?.selectedKeys.includes(row.key)
      ? mining.selectedRemovableRows.filter(({ kind }) => kind === row.kind)
      : []
  const removalCount = miningRemoval.length || 1
  const removalLabel =
    row?.kind === 'draft'
      ? removalCount === 1
        ? 'Delete Draft'
        : `Delete ${removalCount} Drafts`
      : removalCount === 1
        ? 'Remove from Explorer'
        : `Remove ${removalCount} Jobs from Explorer`
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild disabled={!menuEnabled}>
        <div
          {...attrs}
          style={{ ...attrs.style, minWidth: 0 }}
          ref={innerRef}
          id={row ? node.id : undefined}
          className={`device-tree-row ${root ? 'device-tree-root' : `device-row-${node.rowIndex !== null && node.rowIndex % 2 === 0 ? 'dark' : 'light'}`} ${node.isFocused ? 'focused' : ''} ${node.willReceiveDrop ? 'device-drop-target' : ''} ${node.isDragging ? 'device-dragging' : ''}`}
          data-device-id={computer?.id}
          data-device-root={root ? true : undefined}
          data-gps-group={node.data.gpsGroup || undefined}
          data-gps-row={node.data.gpsGroup || computer?.type === 'gps' || undefined}
          data-gps-warning={
            ((node.data.gpsGroup || computer?.type === 'gps') && !gpsReady) || undefined
          }
          data-explorer-folder-id={folder?.id}
          data-mining-draft-id={draft?.id}
          data-mining-job-id={row?.kind === 'job' ? row.id : undefined}
          data-pathfinding-job-id={pathfinding?.id}
          data-shared-pathfinding-job-id={pathfinding?.id}
          data-build-draft-id={build?.kind === 'draft' ? build.id : undefined}
          data-build-job-id={build?.kind === 'job' ? build.id : undefined}
          data-interaction-mode={pathfinding ? 'pathfinding' : build ? 'build' : undefined}
          aria-disabled={draft?.disabled}
          aria-current={(pathfinding && activePathfindingKey === node.id) ||
            (build?.kind === 'draft' && build.active) || undefined}
          aria-keyshortcuts={pathfinding && deleteJob && !deleteJob.unavailable ? 'Delete' : undefined}
          aria-label={
            computer
              ? `${deviceName(computer)}, #${computer.id}, ${deviceType(computer)}, ${connectionDescription(computer, status)}`
              : folder
                ? `Folder ${folder.name}`
                : draft
                   ? `${node.data.name}, mining draft`
                   : (jobLabel ?? node.data.name)
          }
          aria-expanded={node.isInternal ? node.isOpen : undefined}
          title={
            computer
              ? `${deviceName(computer)}${computer.type === 'turtle' ? ' — Double-click to focus' : ''}`
              : folder
                ? `${folder.name} — Folder`
                 : job
                   ? `${jobLabel ?? node.data.name}${frame ? ' — Double-click to frame' : ''}`
                   : 'Expand or collapse devices'
          }
          onFocus={(event) => {
            event.stopPropagation()
            // Do not steal keyboard focus from the status tooltip trigger.
            if (event.target === event.currentTarget && !node.isFocused && !node.isSelected)
              node.focus()
          }}
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('input')) return
             if (computer || job) {
               if (draft?.disabled) return
               const modified = event.ctrlKey || event.metaKey || event.shiftKey
               if ((pathfinding || build) && !modified) selectWorkflowJob?.(node)
               else if (event.shiftKey && !node.tree.mostRecentNode) node.select()
               else node.handleClick(event)
            } else {
              node.focus()
              node.toggle()
            }
          }}
          onMouseDown={(event) => {
            // Preserve selection for modifier-click without cancelling native drag start.
             if ((computer || job) && (event.ctrlKey || event.metaKey || event.shiftKey))
              event.preventDefault()
          }}
          onDoubleClick={(event) => {
            if (event.button !== 0 || (event.target as HTMLElement).closest('button, input')) return
            if (computer?.type === 'turtle') onFocus(computer)
            else frame?.()
          }}
          onKeyDown={(event) => {
            if (rename && matchesKeybind('explorer.rename', event)) {
              event.preventDefault()
              event.stopPropagation()
              rename()
              return
            }
            if (
              menuEnabled &&
              (event.key === 'ContextMenu' || matchesKeybind('explorer.context', event))
            ) {
              event.preventDefault()
              event.stopPropagation()
              const bounds = event.currentTarget.getBoundingClientRect()
              event.currentTarget.dispatchEvent(
                new MouseEvent('contextmenu', {
                  bubbles: true,
                  clientX: bounds.left + 20,
                  clientY: bounds.bottom
                })
              )
            }
            if (
              folder &&
              folderActions &&
              matchesKeybind('explorer.rename', event) &&
              !folderActions.busy
            ) {
              event.preventDefault()
              event.stopPropagation()
              folderActions.begin(folder)
            }
            if (
              pathfinding && deleteJob && node.isSelected && event.target === event.currentTarget &&
              event.key === 'Delete' && !event.defaultPrevented && !event.nativeEvent.isComposing &&
              !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey
            ) {
              event.preventDefault()
              event.stopPropagation()
              if (!event.repeat) deleteJob.open(event.currentTarget)
            }
          }}
        >
          {children}
        </div>
      </ContextMenu.Trigger>
      {(deletable || rename || update) && computer && (
        <ContextMenu.Portal>
          <ContextMenu.Content
            className="explorer-view-menu"
            aria-label={`${computer.type === 'gps' ? 'GPS host' : 'Turtle'} ${deviceName(computer)}`}
            onCloseAutoFocus={(event) => {
              if (editingFromMenu.current) {
                event.preventDefault()
                editingFromMenu.current = false
              }
            }}
          >
            {rename && <ExplorerRenameItem onSelect={beginRename} />}
            {update && (
              <ContextMenu.Item
                className="explorer-view-option"
                disabled={!!update.unavailable}
                title={update.unavailable}
                onSelect={update.run}
              >
                <IconDownload size={18} aria-hidden="true" />
                <span>{update.label}</span>
              </ContextMenu.Item>
            )}
            {deletable && (
              <ContextMenu.Item
                className="explorer-view-option delete-turtle-action"
                onSelect={() => {
                  editingFromMenu.current = true
                  onDeleteComputer?.(computer)
                }}
              >
                <IconTrash size={18} aria-hidden="true" />
                <span>{computer.type === 'gps' ? 'Delete GPS host' : 'Delete turtle'}</span>
              </ContextMenu.Item>
            )}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      )}
      {jobMenu && (
        <ContextMenu.Portal>
          <ContextMenu.Content
            className="explorer-view-menu"
            aria-label={draft ? `Draft ${node.data.name}` : node.data.name}
            onKeyDown={(event) => event.stopPropagation()}
            onCloseAutoFocus={(event) => {
              if (editingFromMenu.current) {
                event.preventDefault()
                editingFromMenu.current = false
                return
              }
              const tree = treeAfterMiningRemoval.current
              treeAfterMiningRemoval.current = null
              if (!tree?.isConnected) return
              event.preventDefault()
              // Let Arborist focus its container without selecting a different device.
              tree.focus({ preventScroll: true })
            }}
          >
            {rename && <ExplorerRenameItem onSelect={beginRename} />}
            {frame && (
              <ContextMenu.Item className="explorer-view-option" onSelect={frame}>
                <IconFocus2 size={18} aria-hidden="true" />
                <span>Frame job</span>
              </ContextMenu.Item>
            )}
            {canMove && folders && move && (
              <ContextMenu.Sub>
                <ContextMenu.SubTrigger className="explorer-view-option">
                  <IconFolderSymlink size={18} aria-hidden="true" />
                  <span>Move to folder</span>
                  <IconChevronRight size={16} aria-hidden="true" />
                </ContextMenu.SubTrigger>
                <ContextMenu.Portal>
                  <ContextMenu.SubContent className="explorer-view-menu" sideOffset={6}>
                    {[{ id: null, name: 'Devices (root)' }, ...folders].map(({ id, name }) => (
                      <ContextMenu.Item
                        key={id ?? 'root'}
                        className="explorer-view-option"
                        disabled={moveNodes.every(({ data }) => (data.folderId ?? null) === id)}
                        onSelect={() => {
                          void move(moveNodes.flatMap(({ data }) => data.item ? [data.item] : []), id)
                        }}
                      >
                        <IconFolder size={18} aria-hidden="true" />
                        <span>{name}</span>
                      </ContextMenu.Item>
                    ))}
                  </ContextMenu.SubContent>
                </ContextMenu.Portal>
              </ContextMenu.Sub>
            )}
            {deleteJob && (
              <ExplorerJobDeleteItem label={build?.kind === 'draft' ? 'Delete draft' : undefined}
                unavailable={deleteJob.unavailable} onSelect={() => {
                editingFromMenu.current = true
                deleteJob.open()
              }} />
            )}
            {row?.removable && mining && (
              <ContextMenu.Item
                className="explorer-view-option"
                onSelect={() => {
                  const element = document.getElementById(node.id)
                  treeAfterMiningRemoval.current =
                    element?.closest<HTMLElement>('[role="tree"]') ?? null
                  mining.onRemove(
                    miningRemoval.length ? miningRemoval.map(({ key }) => key) : [row.key]
                  )
                }}
              >
                <IconTrash size={18} aria-hidden="true" />
                <span>{removalLabel}</span>
              </ContextMenu.Item>
            )}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      )}
      {folder && folderActions && (
        <ContextMenu.Portal>
          <ContextMenu.Content
            className="explorer-view-menu"
            aria-label={`Folder ${folder.name}`}
            onCloseAutoFocus={(event) => {
              if (editingFromMenu.current) {
                event.preventDefault()
                editingFromMenu.current = false
              }
            }}
          >
            <ContextMenu.Item
              className="explorer-view-option"
              onSelect={() => {
                editingFromMenu.current = true
                folderActions.begin(folder)
              }}
            >
              <IconPencil size={18} aria-hidden="true" />
              <span>Rename</span>
            </ContextMenu.Item>
            {!node.children?.length && !folder.jobs?.length && !folder.computer_ids?.length && (
              <ContextMenu.Item
                className="explorer-view-option"
                onSelect={() => folderActions.remove(folder)}
              >
                <IconTrash size={18} aria-hidden="true" />
                <span>Delete</span>
              </ContextMenu.Item>
            )}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      )}
    </ContextMenu.Root>
  )
}

function InlineFolderName({ actions }: { actions: FolderActions }): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [actions.editing?.id])
  return (
    <input
      ref={input}
      className="folder-inline-name"
      aria-label="Folder name"
      aria-invalid={!!actions.error}
      value={actions.editing?.name || ''}
      maxLength={100}
      disabled={actions.busy}
      onChange={(event) => actions.change(event.currentTarget.value)}
      onClick={(event) => event.stopPropagation()}
      onBlur={() => {
        if (!actions.busy) actions.commit()
      }}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') {
          event.preventDefault()
          actions.commit()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          actions.cancel()
        }
      }}
    />
  )
}

function nodeComputerIds(row: DeviceNode): number[] {
  return row.computer ? [row.computer.id] : (row.children || []).flatMap(nodeComputerIds)
}

function VisibilityToggle({ node }: { node: DeviceNode }): React.JSX.Element {
  const { hiddenIds, toggle, hiddenFolderIds, toggleFolder } = useContext(ViewportVisibilityContext)
  const ids = nodeComputerIds(node)
  const hidden =
    ids.length > 0
      ? ids.every((id) => hiddenIds.includes(id))
      : !!node.folder && !!hiddenFolderIds?.includes(node.folder.id)
  const mixed = !hidden && ids.some((id) => hiddenIds.includes(id))
  const containsJobs = node.children?.some(({ item }) => item && item.kind !== 'device')
  return (
    <ExplorerVisibilityButton
      name={containsJobs ? `${node.name} devices` : node.name}
      visible={mixed ? 'mixed' : !hidden}
      disabled={!ids.length && (containsJobs || !(node.folder && toggleFolder))}
      onToggle={() => {
        if (node.folder && toggleFolder) toggleFolder(node.folder.id, ids)
        else toggle(ids)
      }}
    />
  )
}

function DeviceNodeContent({
  node,
  style,
  dragHandle
}: NodeRendererProps<DeviceNode>): React.JSX.Element {
  const { status, folderActions, updateScope, mining, pathfinding: pathfindingActions, runningJobs } =
    useContext(DeviceTreeContext)
  const { hiddenIds, hiddenFolderIds } = useContext(ViewportVisibilityContext)
  const computerIds = nodeComputerIds(node.data)
  const hidden =
    computerIds.length > 0
      ? computerIds.every((id) => hiddenIds.includes(id))
      : !!node.data.folder && !!hiddenFolderIds?.includes(node.data.folder.id)
  const computer = node.data.computer
  const row = node.data.mining
  const pathfinding = node.data.pathfinding
  const build = node.data.build
  // Keep content aligned with the padded sidebar while row backgrounds run edge-to-edge.
  const indent =
    typeof style.paddingLeft === 'number' ? `${style.paddingLeft}px` : style.paddingLeft || '0px'
  const contentStyle = { ...style, paddingLeft: `calc(${indent} + 12px)` }
  if (pathfinding)
    return (
      <div className="device-tree-item" style={contentStyle} ref={dragHandle}>
        <span className="device-icon-label">
          <IconRouteSquare2 className="device-icon" size={18} stroke={1.5} aria-hidden="true" />
        </span>
        <span className="device-tree-name">{pathfinding.name}</span>
        <small className="device-tree-job-detail">{pathfinding.detail}</small>
        {pathfinding.completed && (
          <span className="device-icon-label device-job-completed" title="Completed">
            <IconCheck size={18} aria-hidden="true" />
          </span>
        )}
        {pathfindingActions && (
          <ExplorerVisibilityButton
            name={pathfinding.name}
            visible={pathfindingActions.isVisible(pathfinding)}
            onToggle={() => pathfindingActions.onToggleVisibility(pathfinding)}
          />
        )}
      </div>
    )
  if (row && mining) {
    const hiddenShapeCount = row.kind === 'draft' ? row.hiddenShapeCount : 0
    const mixed = row.visible && hiddenShapeCount > 0
    const detail = hiddenShapeCount
      ? `Show ${row.name} in viewport (${hiddenShapeCount} ${hiddenShapeCount === 1 ? 'shape' : 'shapes'} hidden)`
      : undefined
    return (
      <div className="device-tree-item" style={contentStyle} ref={dragHandle}>
        <span className="device-icon-label">
          <IconPick className="device-icon" size={18} stroke={1.5} aria-hidden="true" />
        </span>
        <span className="device-tree-name">{node.data.name}</span>
        <ExplorerVisibilityButton
          name={row.name}
          visible={mixed ? 'mixed' : row.visible}
          disabled={row.visibilityDisabled}
          detail={row.visibilityError || detail}
          onToggle={() => mining.onToggleVisibility(row)}
        />
      </div>
    )
  }
  if (build)
    return (
      <div className="device-tree-item" style={contentStyle} ref={dragHandle}>
        <span className="device-icon-label">
          <IconCube className="device-icon" size={18} stroke={1.5} aria-hidden="true" />
        </span>
        <span className="device-tree-name">{build.name}</span>
        <small className="device-tree-job-detail">{build.detail}</small>
        {build.kind === 'job' && (
          <Popover.Root>
            <Popover.Trigger asChild>
              <button
                type="button"
                className="build-job-controls"
                aria-label={`Build controls for ${build.name}`}
                title="Build controls"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                <IconDots size={18} aria-hidden="true" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                className="explorer-view-menu build-job-details"
                aria-label={`Build controls for ${build.name}`}
                side="left"
                align="start"
                sideOffset={6}
                collisionPadding={8}
                onClick={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
              >
                {build.details}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}
        <ExplorerVisibilityButton
          name={build.name}
          visible={build.visible}
          onToggle={build.onToggleVisibility}
        />
      </div>
    )
  if (!computer)
    return (
      <div
        className="device-tree-root-row"
        data-viewport-hidden={hidden || undefined}
        style={contentStyle}
      >
        <span aria-hidden="true" className="device-tree-chevron">
          {node.isOpen ? '▾' : '▸'}
        </span>
        <ExplorerTooltip
          label={
            node.data.gpsGroup
              ? 'Built-in GPS hosts group'
              : node.data.folder
                ? 'Explorer folder'
                : 'Devices'
          }
        >
          <span className="device-icon-label">
            {node.data.gpsGroup ? (
              <IconSatellite className="device-icon" size={18} stroke={1.5} aria-hidden="true" />
            ) : (
              <IconFolder className="device-icon" size={18} stroke={1.5} aria-hidden="true" />
            )}
          </span>
        </ExplorerTooltip>
        {node.data.folder && folderActions?.editing?.id === node.data.folder.id ? (
          <InlineFolderName actions={folderActions} />
        ) : (
          <span className="device-tree-name">{node.data.name}</span>
        )}
        <span className="device-row-trailing">
          <VisibilityToggle node={node.data} />
          <span className="device-count">
            {node.data.deviceCount ?? node.data.children?.length ?? 0}
          </span>
        </span>
      </div>
    )
  const runningJob = status === 'live' && computer.type === 'turtle' && computer.online
    ? runningJobs?.get(computer.id) : undefined
  const JobIcon = runningJob && runningJobIcons[runningJob.mode]
  return (
    <div
      className="device-tree-item"
      data-viewport-hidden={hidden || undefined}
      style={contentStyle}
      ref={dragHandle}
    >
      <ExplorerTooltip label={`${deviceType(computer)} #${computer.id}`}>
        <span className="device-icon-label">
          <IconTerminal2 className="device-icon" size={18} stroke={1.5} aria-hidden="true" />
        </span>
      </ExplorerTooltip>
      <span className="device-tree-name">{deviceName(computer)}</span>
      {updateScope && ['turtle', 'gps'].includes(computer.type) ? (
        <TurtleUpdateButton
          compact
          computers={[computer]}
          live={status === 'live'}
          {...updateScope}
        />
      ) : (
        ['turtle', 'gps'].includes(computer.type) &&
        computer.update_available &&
        status === 'live' &&
        computer.online && (
          <ExplorerTooltip label="Controller update available">
            <span
              className="device-update-available"
              role="img"
              aria-label="Controller update available"
              tabIndex={0}
            >
              <IconDownload size={16} aria-hidden="true" />
            </span>
          </ExplorerTooltip>
        )
      )}
      <span className="device-row-trailing">
        {runningJob && JobIcon && (
          <ExplorerTooltip label={runningJob.name}>
            <span
              className="device-running-job viewport-mode-icon"
              data-interaction-mode={runningJob.mode}
              role="img"
              aria-label={`Running ${MODE_LABELS[runningJob.mode]} job: ${runningJob.name}`}
              tabIndex={0}
            >
              <JobIcon size={18} aria-hidden="true" />
            </span>
          </ExplorerTooltip>
        )}
        <VisibilityToggle node={node.data} />
        <ExplorerTooltip label={connectionDescription(computer, status)}>
          <span
            className={`device-connection ${status !== 'live' ? 'unknown' : computer.online ? 'online' : 'offline'}`}
            tabIndex={0}
            role="img"
            aria-label={connectionDescription(computer, status)}
          />
        </ExplorerTooltip>
      </span>
    </div>
  )
}

export function DeviceTree({
  computers,
  status,
  selectedId,
  selectedIds,
  onSelectionChange,
  onSelect,
  onFocus,
  onFrameJob,
  search = '',
  folders = [],
  draftFolderIds = {},
  mining,
  pathfinding,
  buildRows,
  folderActions,
  onMove,
  view = 'tree',
  onDeleteComputer,
  canDeleteComputer,
  renameTurtle,
  updateScope,
  runningJobs
}: {
  computers: ComputerData[]
  status: StreamStatus
  selectedId: number | null
  selectedIds?: number[]
  onSelectionChange?: (ids: number[]) => void
  onSelect: (id: number | null) => void
  onFocus: (computer: ComputerData) => void
  onFrameJob?: DeviceTreeContextValue['onFrameJob']
  search?: string
  folders?: ExplorerFolder[]
  draftFolderIds?: Readonly<Record<string, number>>
  mining?: MiningExplorerSelection
  pathfinding?: PathfindingExplorerSelection
  buildRows?: readonly BuildExplorerRow[]
  folderActions?: FolderActions
  onMove?: MoveItems
  view?: 'tree' | 'type'
  onDeleteComputer?: (computer: ComputerData) => void
  canDeleteComputer?: (computer: ComputerData) => boolean
  renameTurtle?: DeviceTreeContextValue['renameTurtle']
  updateScope?: { worldId: number; dimension: string; ownerId?: number }
  runningJobs?: ReadonlyMap<number, ExplorerRunningJob>
}): React.JSX.Element {
  const container = useRef<HTMLDivElement>(null)
  const tree = useRef<TreeApi<DeviceNode>>(null)
  const [height, setHeight] = useState(EXPLORER_ROW_HEIGHT)
  const syncing = useRef(false)
  const ready = useRef(false)
  const previousKeyboardFocus = useRef<string | null>(null)
  const ids = selectedIds ?? (selectedId === null ? [] : [selectedId])
  const selectionKey = ids.join(',')
  const [updateSelection, setUpdateSelection] = useState<string>()
  const [selectedWorkflowKeys, setSelectedWorkflowKeys] = useState<string[]>([])
  useEffect(() => setUpdateSelection(undefined), [selectionKey])
  const controllerScope = {
    ...updateScope,
    live: status === 'live' && !!updateScope,
    worldId: updateScope?.worldId ?? 0,
    dimension: updateScope?.dimension ?? ''
  }
  const controllerUpdates = useControllerUpdates(controllerScope)
  const selection = new Set(ids)
  const selectedUpdates = computers.filter(
    (device) => selection.has(device.id) && device.type === 'turtle' && hasControllerUpdate(device)
  )
  const updateAction: DeviceTreeContextValue['updateAction'] = (computer) => {
    if (!updateScope) return undefined
    const targets = selection.has(computer.id)
      ? selectedUpdates
      : hasControllerUpdate(computer) ? [computer] : []
    if (!targets.length) return undefined
    const blockers = targets.map((device) => controllerUpdateBlocker(device, controllerScope))
    return {
      label: targets.length === 1 ? 'Update' : `Update all (${targets.length})`,
      unavailable: controllerUpdates.result?.busy
        ? 'Updates are already being requested'
        : blockers.every(Boolean) ? blockers[0] : undefined,
      run: () => {
        setUpdateSelection(selectionKey)
        void controllerUpdates.update(targets)
      }
    }
  }
  const deviceKeys = ids.filter((id) => computers.some((computer) => computer.id === id)).map(String)
  const workflowKeys = new Set([
    ...(pathfinding?.rows ?? []).map(({ id }) => pathfindingExplorerKey(id)),
    ...(buildRows ?? []).map((row) => `build-${row.kind}:${row.id}`)
  ])
  const wanted = [...deviceKeys, ...(mining?.selectedKeys ?? []),
    ...selectedWorkflowKeys.filter((key) => workflowKeys.has(key))]
  const selectWorkflowJob = (node: NodeRendererProps<DeviceNode>['node']): void => {
    node.focus()
    // Opening a workflow keeps the selected turtles available in Turtle details.
    node.tree.setSelection({ ids: [...deviceKeys, node.id], anchor: node.id, mostRecent: node.id })
    if (node.isSelected) node.activate()
  }
  const syncSelection = (): void => {
    const api = tree.current
    if (!api) return
    if (wanted.length === api.selectedIds.size && wanted.every((id) => api.selectedIds.has(id)))
      return
    syncing.current = true
    api.setSelection({
      ids: wanted,
      anchor: wanted.at(-1) ?? null,
      mostRecent: wanted.at(-1) ?? null
    })
    syncing.current = false
  }
  useEffect(() => {
    // Arborist clears its internal selection on mount. Restore the app's
    // selection afterwards, without treating that initialization as a user click.
    syncSelection()
    ready.current = true
    return () => {
      ready.current = false
    }
  })
  const editingFolderId = folderActions?.editing?.id
  const activePathfindingKey = pathfinding?.activeKey
  useLayoutEffect(() => {
    if (activePathfindingKey) void tree.current?.scrollTo(activePathfindingKey)
  }, [activePathfindingKey])
  useLayoutEffect(() => {
    if (editingFolderId !== undefined) {
      tree.current?.open('devices')
      void tree.current?.scrollTo(`folder:${editingFolderId}`)
    }
  }, [editingFolderId])
  useLayoutEffect(() => {
    const element = container.current!
    const measure = (): void => setHeight(Math.max(EXPLORER_ROW_HEIGHT, element.clientHeight))
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [])
  const miningRows = mining?.rows
  const pathfindingRows = pathfinding?.rows
  const renamePathfinding = pathfinding?.onRename
  const data = useMemo<DeviceNode[]>(() => {
    const folderIds = new Set(folders.map(({ id }) => id))
    const assigned = new Map(Object.entries(draftFolderIds).filter(([, id]) => folderIds.has(id)))
    for (const folder of folders) {
      for (const id of folder.computer_ids ?? []) assigned.set(folderItemKey({ kind: 'device', id }), folder.id)
      for (const job of folder.jobs ?? []) assigned.set(folderItemKey(job), folder.id)
    }
    const devices = computers.map((computer) => ({
      id: String(computer.id),
      name: deviceName(computer),
      computer,
      item: computer.type === 'gps' ? undefined : { kind: 'device', id: computer.id } as const,
      folderId: assigned.get(folderItemKey({ kind: 'device', id: computer.id }))
    }))
    const gps = devices.filter((node) => node.computer.type === 'gps')
    const gpsGroup: DeviceNode = {
      id: 'group:gps',
      name: GPS_GROUP_NAME,
      gpsGroup: true,
      deviceCount: gps.length,
      children: gps
    }
    const regular = devices.filter((node) => node.computer.type !== 'gps')
    const jobNodes: DeviceNode[] = [
      ...(miningRows ?? []).map((row): DeviceNode => ({
        id: row.key,
        name: row.name,
        mining: row,
        item: row.kind === 'draft' ? { kind: 'mining-draft', id: row.id } : { kind: 'mining', id: row.id }
      })),
      ...(pathfindingRows ?? []).map((row): DeviceNode => ({
        id: pathfindingExplorerKey(row.id),
        name: row.name,
        pathfinding: row,
        item: { kind: 'pathfinding', id: row.id }
      })),
      ...(buildRows ?? []).map((row): DeviceNode => ({
        id: `build-${row.kind}:${row.id}`,
        name: row.name,
        build: row,
        item: row.kind === 'draft' ? { kind: 'build-draft', id: row.id } : { kind: 'build', id: row.id }
      }))
    ]
    for (const row of jobNodes)
      if (row.item) row.folderId = assigned.get(folderItemKey(row.item))
    if (view === 'type')
      return [
        {
          id: 'type:turtle',
          name: 'Turtles',
          deviceCount: devices.filter((node) => node.computer.type === 'turtle').length,
          children: devices.filter((node) => node.computer.type === 'turtle')
        },
        {
          id: 'type:computer',
          name: 'Computers',
          deviceCount: regular.filter((node) => node.computer.type !== 'turtle').length,
          children: regular.filter((node) => node.computer.type !== 'turtle')
        },
        ...(gps.length ? [gpsGroup] : []),
        ...jobNodes
      ]
    const grouped = new Map(folders.map(({ id }) => [id, [] as DeviceNode[]]))
    for (const row of [...regular, ...jobNodes])
      if (row.folderId !== undefined) grouped.get(row.folderId)?.push(row)
    return [
      {
        id: 'devices',
        name: 'Devices',
        deviceCount: computers.length,
        children: [
          ...(gps.length ? [gpsGroup] : []),
          ...folders.map((folder) => ({
            id: `folder:${folder.id}`,
            name: folder.name,
            folder,
            children: grouped.get(folder.id)
          })),
          ...regular.filter((node) => node.folderId === undefined)
        ]
      },
      ...jobNodes.filter((node) => node.folderId === undefined)
    ]
  }, [computers, folders, draftFolderIds, miningRows, pathfindingRows, buildRows, view])
  const move = onMove && !folderActions?.busy && !folderActions?.editing ? async (
    items: ExplorerFolderItem[], folderId: number | null
  ): Promise<boolean> => {
    const moved = await onMove(items, folderId)
    if (moved && folderId !== null && view === 'tree') {
      tree.current?.open('devices')
      tree.current?.open(`folder:${folderId}`)
    }
    return moved
  } : undefined
  const context = useMemo(
    () => ({
      status,
      onFocus,
      onFrameJob,
      folders,
      move,
      folderActions,
      onDeleteComputer,
      canDeleteComputer,
      renameTurtle,
      renamePathfinding,
      updateScope,
      mining,
      pathfinding,
      selectWorkflowJob,
      activePathfindingKey,
      runningJobs,
      updateAction,
      gpsReady: gpsExplorerReady(computers, status === 'live')
    }),
    [
      status,
      onFocus,
      onFrameJob,
      folders,
      move,
      folderActions,
      onDeleteComputer,
      canDeleteComputer,
      renameTurtle,
      renamePathfinding,
      computers,
      updateScope,
      mining,
      pathfinding,
      selectWorkflowJob,
      activePathfindingKey,
      runningJobs,
      updateAction
    ]
  )
  const hasMatches =
    computers.some((computer) => deviceMatchesSearch(computer, search)) ||
    (view === 'tree' && folders.some((folder) => matchesExplorerName(folder.name, search))) ||
    miningRows?.some((row) => matchesExplorerName(row.name, search)) ||
    pathfindingRows?.some((row) => matchesExplorerName(row.searchText, search)) ||
    buildRows?.some((row) => matchesExplorerName(row.searchText, search))
  const hasJobs = !!(miningRows?.length || pathfindingRows?.length || buildRows?.length)
  return (
    <DeviceTreeContext.Provider value={context}>
      {controllerUpdates.result?.busy && (
        <p className="explorer-update-result" role="status">
          Requesting controller updates…
        </p>
      )}
      {updateSelection === selectionKey && controllerUpdates.result?.error && (
        <p className="device-tree-empty explorer-controller-update-status" role="status">
          {controllerUpdates.result.error}
        </p>
      )}
      {(computers.length > 0 || folders.length > 0 || hasJobs) && !hasMatches && (
        <p className="device-tree-empty" role="status">
          {hasJobs
            ? 'No devices or jobs match your search.'
            : 'No devices match your search.'}
        </p>
      )}
      <div
        className="device-tree-shell"
        ref={container}
        onFocusCapture={(event) => {
          // A selected row may be hidden by search. Enter the visible tree without
          // clearing selection or stealing focus while the user is still typing.
          if (
            (event.target as HTMLElement).getAttribute('role') === 'tree' &&
            tree.current?.focusedNode?.rowIndex === null
          ) {
            tree.current.focus(tree.current.firstNode)
          }
        }}
        onKeyDownCapture={(event) => {
          previousKeyboardFocus.current = tree.current?.focusedNode?.id ?? null
          const target = event.target as HTMLElement
          if (target.closest('input, button')) return
          const jobRow = target.closest<HTMLElement>('[data-pathfinding-job-id], [data-build-draft-id], [data-build-job-id]')
          // Keep Enter as selection/toggle, never rename or move the map camera.
          if (
            event.key !== 'Enter' &&
            !(event.key === ' ' && (jobRow || event.ctrlKey || event.metaKey || event.shiftKey))
          )
            return
          const row = jobRow ?? target.closest<HTMLElement>(
            '[data-device-id], [data-device-root], [data-explorer-folder-id], [data-mining-draft-id], [data-mining-job-id]'
          )
          if (row) {
            event.preventDefault()
            event.stopPropagation()
            if (event.repeat && jobRow) return
            row.dispatchEvent(
              new MouseEvent('click', {
                bubbles: true,
                ctrlKey: event.ctrlKey,
                metaKey: event.metaKey,
                shiftKey: event.shiftKey
              })
            )
          }
        }}
        onKeyDown={(event) => {
          // Job rows can be focused without changing the selected devices.
          if (!hasJobs || event.shiftKey || event.metaKey || event.ctrlKey) return
          const next = tree.current?.focusedNode
          if (next?.data.computer && next.id !== previousKeyboardFocus.current)
            next.tree.select(next, { focus: false })
        }}
      >
        <Tree<DeviceNode>
          ref={tree}
          data={data}
          width="100%"
          height={height}
          rowHeight={EXPLORER_ROW_HEIGHT}
          indent={18}
          overscanCount={4}
          className="device-tree"
          aria-label={hasJobs ? 'Devices and jobs' : 'Enrolled devices'}
          searchTerm={search.trim()}
          searchMatch={(node, term) =>
            node.data.computer
              ? deviceMatchesSearch(node.data.computer, term)
                : !!(node.data.folder || node.data.item) &&
                  matchesExplorerName(
                    node.data.pathfinding?.searchText ?? node.data.build?.searchText ?? node.data.name,
                    term
                  )
          }
          selectionFollowsFocus={!hasJobs}
          disableMultiSelection={!onSelectionChange && !hasJobs}
          disableDeselectOnClick
          disableSelect={(node) =>
            !node.computer && !node.pathfinding && !node.build &&
            (!node.mining ||
              (node.mining.kind === 'draft' &&
                node.mining.disabled &&
                !mining?.selectedKeys.includes(node.id)))
          }
          disableEdit
          disableDrag={(node) => view === 'type' || !move || !!search.trim() || !node.item}
          disableDrop={({ parentNode, dragNodes }) =>
            view === 'type' ||
            !move ||
            !(
              parentNode.id === 'devices' ||
              (parentNode.data.folder && parentNode.data.folder.id > 0)
            ) ||
            dragNodes.some((node) => !node.data.item) ||
            !dragNodes.some((node) => node.data.folderId !== parentNode.data.folder?.id)
          }
          onMove={async ({ dragNodes, parentNode }) => {
            if (view === 'type' || !move || !parentNode) return
            const items = dragNodes.flatMap(({ data }) => data.item ? [data.item] : [])
            if (items.length) await move(items, parentNode.data.folder?.id ?? null)
          }}
          renderRow={DeviceRow}
          onActivate={(node) => {
            if (node.data.pathfinding) pathfinding?.onOpen(node.data.pathfinding)
            if (node.data.build?.kind === 'draft') node.data.build.onOpen()
          }}
          onSelect={(nodes) => {
            if (!ready.current || syncing.current) return
            const selected = tree.current?.selectedIds
            const deviceIds = computers
              .filter(({ id }) => selected?.has(String(id)))
              .map(({ id }) => id)
            const nextWorkflowKeys = [...(selected ?? [])].filter((key) => workflowKeys.has(key))
            if (mining) {
              const keys = mining.rows.filter(({ key }) => selected?.has(key)).map(({ key }) => key)
              if (!mining.onChange(keys, deviceIds, nextWorkflowKeys.length)) {
                syncSelection()
                return
              }
            } else if (onSelectionChange) {
              onSelectionChange(deviceIds)
            } else {
              const computer = nodes[0]?.data.computer
              if (computer) onSelect(computer.id)
            }
            setSelectedWorkflowKeys(nextWorkflowKeys)
          }}
        >
          {DeviceNodeContent}
        </Tree>
      </div>
      {!computers.length && !folders.length && !hasJobs && (
        <p className="device-tree-empty">No devices registered in this view.</p>
      )}
    </DeviceTreeContext.Provider>
  )
}
