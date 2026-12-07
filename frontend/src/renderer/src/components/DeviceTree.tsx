import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { Tree } from 'react-arborist'
import type { NodeRendererProps, RowRendererProps, TreeApi } from 'react-arborist'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import type { ExplorerFolder } from '../hooks/useExplorerFolders'
import {
  IconFolder,
  IconSatellite,
  IconTerminal2,
  IconPencil,
  IconPick,
  IconTrash,
  IconDownload,
  IconEye,
  IconEyeOff
} from '@tabler/icons-react'
import { ExplorerTooltip } from './ExplorerTooltip'
import { matchesKeybind } from '../lib/keybinds'
import { ViewportVisibilityContext } from '../lib/viewportVisibility'
import { gpsExplorerReady } from '../lib/gpsHealth'
import { TurtleUpdateButton } from './TurtleUpdateButton'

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
  onChange: (keys: string[], deviceIds: number[]) => boolean
  onRemove: (keys: readonly string[]) => void
  onToggleVisibility: (row: MiningExplorerRow) => void
}
const DeviceTreeContext = createContext<{
  updateScope?: { worldId: number; dimension: string; ownerId?: number }
  gpsReady?: boolean
  status: StreamStatus
  onFocus: (computer: ComputerData) => void
  folderActions?: FolderActions
  onDeleteComputer?: (computer: ComputerData) => void
  canDeleteComputer?: (computer: ComputerData) => boolean
  mining?: MiningExplorerSelection
}>({ status: 'connecting', onFocus: () => {} })

function DeviceRow({
  node,
  attrs,
  innerRef,
  children
}: RowRendererProps<DeviceNode>): React.JSX.Element {
  const { status, onFocus, folderActions, onDeleteComputer, canDeleteComputer, gpsReady, mining } =
    useContext(DeviceTreeContext)
  const editingFromMenu = useRef(false)
  const treeAfterMiningRemoval = useRef<HTMLElement | null>(null)
  const computer = node.data.computer
  const folder = node.data.folder
  const deletable =
    !!computer &&
    ['turtle', 'gps'].includes(computer.type) &&
    !!onDeleteComputer &&
    !!canDeleteComputer?.(computer)
  const row = node.data.mining
  const draft = row?.kind === 'draft' ? row : undefined
  const root = !computer && !folder && !row
  const menuEnabled = row
    ? row.removable
    : deletable || (!!folder && !!folderActions && !folderActions.editing && !folderActions.busy)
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
          aria-disabled={draft?.disabled}
          aria-label={
            computer
              ? `${deviceName(computer)}, #${computer.id}, ${deviceType(computer)}, ${connectionDescription(computer, status)}`
              : folder
                ? `Folder ${folder.name}`
                : draft
                  ? `${node.data.name}, mining draft`
                  : node.data.name
          }
          aria-expanded={node.isInternal ? node.isOpen : undefined}
          title={
            computer
              ? `${deviceName(computer)}${computer.type === 'turtle' ? ' — Double-click to focus' : ''}`
              : folder
                ? `${folder.name} — Folder`
                : draft
                  ? `${node.data.name} — Mining draft`
                  : (row?.name ?? 'Expand or collapse devices')
          }
          onFocus={(event) => {
            event.stopPropagation()
            // Do not steal keyboard focus from the status tooltip trigger.
            if (event.target === event.currentTarget && !node.isFocused && !node.isSelected)
              node.focus()
          }}
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('input')) return
            if (computer || row) {
              if (draft?.disabled) return
              if (row && event.shiftKey && !node.tree.mostRecentNode) node.select()
              else node.handleClick(event)
            } else {
              node.focus()
              node.toggle()
            }
          }}
          onMouseDown={(event) => {
            // Preserve selection for modifier-click without cancelling native drag start.
            if ((computer || row) && (event.ctrlKey || event.metaKey || event.shiftKey))
              event.preventDefault()
          }}
          onDoubleClick={() => {
            if (computer?.type === 'turtle') onFocus(computer)
          }}
          onKeyDown={(event) => {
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
          }}
        >
          {children}
        </div>
      </ContextMenu.Trigger>
      {deletable && computer && (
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
          </ContextMenu.Content>
        </ContextMenu.Portal>
      )}
      {row?.removable && mining && (
        <ContextMenu.Portal>
          <ContextMenu.Content
            className="explorer-view-menu"
            aria-label={draft ? `Draft ${node.data.name}` : node.data.name}
            onKeyDown={(event) => event.stopPropagation()}
            onCloseAutoFocus={(event) => {
              const tree = treeAfterMiningRemoval.current
              treeAfterMiningRemoval.current = null
              if (!tree?.isConnected) return
              event.preventDefault()
              // Let Arborist focus its container without selecting a different device.
              tree.focus({ preventScroll: true })
            }}
          >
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
            {!node.children?.length && (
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
  const label = `${hidden || mixed ? 'Show' : 'Hide'} ${node.name} in viewport`
  return (
    <ExplorerTooltip label={label}>
      <button
        type="button"
        className="device-visibility-toggle"
        aria-label={label}
        aria-pressed={mixed ? 'mixed' : !hidden}
        disabled={!ids.length && !(node.folder && toggleFolder)}
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
        }}
        onClick={(event) => {
          event.stopPropagation()
          if (node.folder && toggleFolder) toggleFolder(node.folder.id, ids)
          else toggle(ids)
        }}
      >
        {hidden ? (
          <IconEyeOff size={20} aria-hidden="true" />
        ) : (
          <IconEye size={20} aria-hidden="true" />
        )}
      </button>
    </ExplorerTooltip>
  )
}

function DeviceNodeContent({
  node,
  style,
  dragHandle
}: NodeRendererProps<DeviceNode>): React.JSX.Element {
  const { status, folderActions, updateScope, mining } = useContext(DeviceTreeContext)
  const { hiddenIds, hiddenFolderIds } = useContext(ViewportVisibilityContext)
  const computerIds = nodeComputerIds(node.data)
  const hidden =
    computerIds.length > 0
      ? computerIds.every((id) => hiddenIds.includes(id))
      : !!node.data.folder && !!hiddenFolderIds?.includes(node.data.folder.id)
  const computer = node.data.computer
  const row = node.data.mining
  // Keep content aligned with the padded sidebar while row backgrounds run edge-to-edge.
  const indent =
    typeof style.paddingLeft === 'number' ? `${style.paddingLeft}px` : style.paddingLeft || '0px'
  const contentStyle = { ...style, paddingLeft: `calc(${indent} + 12px)` }
  if (row && mining) {
    const hiddenShapeCount = row.kind === 'draft' ? row.hiddenShapeCount : 0
    const mixed = row.visible && hiddenShapeCount > 0
    const label = `${row.visible && !mixed ? 'Hide' : 'Show'} ${row.name} in viewport`
    const tooltip = hiddenShapeCount
      ? `${label} (${hiddenShapeCount} ${hiddenShapeCount === 1 ? 'shape' : 'shapes'} hidden)`
      : label
    return (
      <div className="device-tree-item" style={contentStyle}>
        <span className="device-icon-label">
          <IconPick className="device-icon" size={18} stroke={1.5} aria-hidden="true" />
        </span>
        <span className="device-tree-name">{node.data.name}</span>
        <ExplorerTooltip label={row.visibilityError || tooltip}>
          <button
            type="button"
            className="device-visibility-toggle"
            aria-label={label}
            aria-pressed={mixed ? 'mixed' : row.visible}
            disabled={row.visibilityDisabled}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.stopPropagation()
              event.preventDefault()
              if (!event.repeat) event.currentTarget.click()
            }}
            onClick={(event) => {
              event.stopPropagation()
              mining.onToggleVisibility(row)
            }}
          >
            {row.visible ? <IconEye size={20} aria-hidden /> : <IconEyeOff size={20} aria-hidden />}
          </button>
        </ExplorerTooltip>
      </div>
    )
  }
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
  search = '',
  folders = [],
  mining,
  folderActions,
  onMove,
  view = 'tree',
  onDeleteComputer,
  canDeleteComputer,
  updateScope
}: {
  computers: ComputerData[]
  status: StreamStatus
  selectedId: number | null
  selectedIds?: number[]
  onSelectionChange?: (ids: number[]) => void
  onSelect: (id: number | null) => void
  onFocus: (computer: ComputerData) => void
  search?: string
  folders?: ExplorerFolder[]
  mining?: MiningExplorerSelection
  folderActions?: FolderActions
  onMove?: (computerIds: number[], folderId: number | null) => Promise<void>
  view?: 'tree' | 'type'
  onDeleteComputer?: (computer: ComputerData) => void
  canDeleteComputer?: (computer: ComputerData) => boolean
  updateScope?: { worldId: number; dimension: string; ownerId?: number }
}): React.JSX.Element {
  const container = useRef<HTMLDivElement>(null)
  const tree = useRef<TreeApi<DeviceNode>>(null)
  const [height, setHeight] = useState(EXPLORER_ROW_HEIGHT)
  const syncing = useRef(false)
  const ready = useRef(false)
  const previousKeyboardFocus = useRef<string | null>(null)
  const ids = selectedIds ?? (selectedId === null ? [] : [selectedId])
  const wanted = [
    ...ids.filter((id) => computers.some((computer) => computer.id === id)).map(String),
    ...(mining?.selectedKeys ?? [])
  ]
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
  const data = useMemo<DeviceNode[]>(() => {
    const assigned = new Map<number, number>()
    for (const folder of folders)
      for (const id of folder.computer_ids || []) if (!assigned.has(id)) assigned.set(id, folder.id)
    const devices = computers.map((computer) => ({
      id: String(computer.id),
      name: deviceName(computer),
      computer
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
    const miningNodes = (miningRows ?? []).map((row) => ({
      id: row.key,
      name: row.name,
      mining: row
    }))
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
        ...miningNodes
      ]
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
            children: regular.filter((node) => assigned.get(node.computer.id) === folder.id)
          })),
          ...regular.filter((node) => !assigned.has(node.computer.id))
        ]
      },
      ...miningNodes
    ]
  }, [computers, folders, miningRows, view])
  const context = useMemo(
    () => ({
      status,
      onFocus,
      folderActions,
      onDeleteComputer,
      canDeleteComputer,
      updateScope,
      mining,
      gpsReady: gpsExplorerReady(computers, status === 'live')
    }),
    [
      status,
      onFocus,
      folderActions,
      onDeleteComputer,
      canDeleteComputer,
      computers,
      updateScope,
      mining
    ]
  )
  const hasMatches =
    computers.some((computer) => deviceMatchesSearch(computer, search)) ||
    (view === 'tree' && folders.some((folder) => matchesExplorerName(folder.name, search))) ||
    miningRows?.some((row) => matchesExplorerName(row.name, search))
  const hasMining = !!miningRows?.length
  return (
    <DeviceTreeContext.Provider value={context}>
      {(computers.length > 0 || folders.length > 0 || hasMining) && !hasMatches && (
        <p className="device-tree-empty" role="status">
          {hasMining
            ? 'No devices or mining jobs match your search.'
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
          if ((event.target as HTMLElement).closest('input, .device-visibility-toggle')) return
          // Keep Enter as selection/toggle, never rename or move the map camera.
          if (
            event.key !== 'Enter' &&
            !(event.key === ' ' && (event.ctrlKey || event.metaKey || event.shiftKey))
          )
            return
          const row = (event.target as HTMLElement).closest<HTMLElement>(
            '[data-device-id], [data-device-root], [data-explorer-folder-id], [data-mining-draft-id], [data-mining-job-id]'
          )
          if (row) {
            event.preventDefault()
            event.stopPropagation()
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
          // Preserve device selection on keyboard navigation. Mining rows can be
          // focused without changing selection so their context menus remain usable.
          if (!hasMining || event.shiftKey || event.metaKey || event.ctrlKey) return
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
          aria-label={hasMining ? 'Devices and mining jobs' : 'Enrolled devices'}
          searchTerm={search.trim()}
          searchMatch={(node, term) =>
            node.data.computer
              ? deviceMatchesSearch(node.data.computer, term)
              : !!(node.data.folder || node.data.mining) &&
                matchesExplorerName(node.data.name, term)
          }
          selectionFollowsFocus={!hasMining}
          disableMultiSelection={!onSelectionChange && !mining}
          disableDeselectOnClick
          disableSelect={(node) =>
            !node.computer &&
            (!node.mining ||
              (node.mining.kind === 'draft' &&
                node.mining.disabled &&
                !mining?.selectedKeys.includes(node.id)))
          }
          disableEdit
          disableDrag={(node) =>
            view === 'type' ||
            !onMove ||
            !node.computer ||
            node.computer.type === 'gps' ||
            !!folderActions?.busy ||
            !!folderActions?.editing
          }
          disableDrop={({ parentNode, dragNodes }) =>
            view === 'type' ||
            !onMove ||
            !!folderActions?.busy ||
            !!folderActions?.editing ||
            !(
              parentNode.id === 'devices' ||
              (parentNode.data.folder && parentNode.data.folder.id > 0)
            ) ||
            dragNodes.some((node) => node.data.computer?.type === 'gps') ||
            !dragNodes.some((node) => node.data.computer && node.parent?.id !== parentNode.id)
          }
          onMove={async ({ dragNodes, parentNode }) => {
            if (view === 'type' || !onMove || !parentNode) return
            const computerIds = dragNodes.flatMap((node) =>
              node.data.computer ? [node.data.computer.id] : []
            )
            if (!computerIds.length) return
            await onMove(computerIds, parentNode.data.folder?.id ?? null)
          }}
          renderRow={DeviceRow}
          onSelect={(nodes) => {
            if (!ready.current || syncing.current) return
            const selected = tree.current?.selectedIds
            const deviceIds = computers
              .filter(({ id }) => selected?.has(String(id)))
              .map(({ id }) => id)
            if (mining) {
              const keys = mining.rows.filter(({ key }) => selected?.has(key)).map(({ key }) => key)
              if (!mining.onChange(keys, deviceIds)) syncSelection()
            } else if (onSelectionChange) {
              onSelectionChange(deviceIds)
            } else {
              const computer = nodes[0]?.data.computer
              if (computer) onSelect(computer.id)
            }
          }}
        >
          {DeviceNodeContent}
        </Tree>
      </div>
      {!computers.length && !folders.length && (
        <p className="device-tree-empty">No devices registered in this view.</p>
      )}
    </DeviceTreeContext.Provider>
  )
}
