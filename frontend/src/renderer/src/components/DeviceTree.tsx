import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
  deviceMatchesSearch
} from '../lib/devicePresentation'

type DeviceNode = {
  id: string
  name: string
  computer?: ComputerData
  folder?: ExplorerFolder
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
const DeviceTreeContext = createContext<{
  updateScope?: { worldId: number; dimension: string; ownerId?: number }
  gpsReady?: boolean
  status: StreamStatus
  onFocus: (computer: ComputerData) => void
  folderActions?: FolderActions
  onDeleteComputer?: (computer: ComputerData) => void
  canDeleteComputer?: (computer: ComputerData) => boolean
}>({ status: 'connecting', onFocus: () => {} })

function DeviceRow({
  node,
  attrs,
  innerRef,
  children
}: RowRendererProps<DeviceNode>): React.JSX.Element {
  const { status, onFocus, folderActions, onDeleteComputer, canDeleteComputer, gpsReady } =
    useContext(DeviceTreeContext)
  const editingFromMenu = useRef(false)
  const computer = node.data.computer
  const folder = node.data.folder
  const root = !computer && !folder
  const deletable =
    !!computer &&
    ['turtle', 'gps'].includes(computer.type) &&
    !!onDeleteComputer &&
    !!canDeleteComputer?.(computer)
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        asChild
        disabled={
          !deletable && (!folder || !folderActions || !!folderActions.editing || folderActions.busy)
        }
      >
        <div
          {...attrs}
          style={{ ...attrs.style, minWidth: 0 }}
          ref={innerRef}
          className={`device-tree-row ${root ? 'device-tree-root' : `device-row-${node.rowIndex !== null && node.rowIndex % 2 === 0 ? 'dark' : 'light'}`} ${node.isFocused ? 'focused' : ''} ${node.willReceiveDrop ? 'device-drop-target' : ''} ${node.isDragging ? 'device-dragging' : ''}`}
          data-device-id={computer?.id}
          data-device-root={root ? true : undefined}
          data-gps-group={node.data.gpsGroup || undefined}
          data-gps-row={node.data.gpsGroup || computer?.type === 'gps' || undefined}
          data-gps-warning={
            ((node.data.gpsGroup || computer?.type === 'gps') && !gpsReady) || undefined
          }
          data-explorer-folder-id={folder?.id}
          aria-label={
            computer
              ? `${deviceName(computer)}, #${computer.id}, ${deviceType(computer)}, ${connectionDescription(computer, status)}`
              : folder
                ? `Folder ${folder.name}`
                : node.data.name
          }
          aria-expanded={node.isInternal ? node.isOpen : undefined}
          title={
            computer
              ? `${deviceName(computer)}${computer.type === 'turtle' ? ' — Double-click to focus' : ''}`
              : folder
                ? `${folder.name} — Folder`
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
            if (computer) node.handleClick(event)
            else {
              node.focus()
              node.toggle()
            }
          }}
          onMouseDown={(event) => {
            // Preserve selection for modifier-click without cancelling native drag start.
            if (computer && (event.ctrlKey || event.metaKey || event.shiftKey))
              event.preventDefault()
          }}
          onDoubleClick={() => {
            if (computer?.type === 'turtle') onFocus(computer)
          }}
          onKeyDown={(event) => {
            if (
              (deletable ||
                (folder && folderActions && !folderActions.busy && !folderActions.editing)) &&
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
  const { hiddenIds, toggle } = useContext(ViewportVisibilityContext)
  const ids = nodeComputerIds(node)
  const hidden = ids.length > 0 && ids.every((id) => hiddenIds.includes(id))
  const mixed = !hidden && ids.some((id) => hiddenIds.includes(id))
  const label = `${hidden || mixed ? 'Show' : 'Hide'} ${node.name} in viewport`
  return (
    <ExplorerTooltip label={label}>
      <button
        type="button"
        className="device-visibility-toggle"
        aria-label={label}
        aria-pressed={mixed ? 'mixed' : !hidden}
        disabled={!ids.length}
        onPointerDown={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
        }}
        onClick={(event) => {
          event.stopPropagation()
          toggle(ids)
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
  const { status, folderActions, updateScope } = useContext(DeviceTreeContext)
  const { hiddenIds } = useContext(ViewportVisibilityContext)
  const computerIds = nodeComputerIds(node.data)
  const hidden = computerIds.length > 0 && computerIds.every((id) => hiddenIds.includes(id))
  const computer = node.data.computer
  // Keep content aligned with the padded sidebar while row backgrounds run edge-to-edge.
  const indent =
    typeof style.paddingLeft === 'number' ? `${style.paddingLeft}px` : style.paddingLeft || '0px'
  const contentStyle = { ...style, paddingLeft: `calc(${indent} + 12px)` }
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
  const ids = selectedIds ?? (selectedId === null ? [] : [selectedId])
  const selectedKey = ids
    .slice()
    .sort((a, b) => a - b)
    .join(',')
  useLayoutEffect(() => {
    const api = tree.current
    if (!api) return
    const wanted = ids.filter((id) => computers.some((computer) => computer.id === id)).map(String)
    if (wanted.length === api.selectedIds.size && wanted.every((id) => api.selectedIds.has(id)))
      return
    syncing.current = true
    api.setSelection({
      ids: wanted,
      anchor: wanted.at(-1) ?? null,
      mostRecent: wanted.at(-1) ?? null
    })
    syncing.current = false
    // The canonical key tracks selection independently of array identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, computers, view])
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
        ...(gps.length ? [gpsGroup] : [])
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
      }
    ]
  }, [computers, folders, view])
  const context = useMemo(
    () => ({
      status,
      onFocus,
      folderActions,
      onDeleteComputer,
      canDeleteComputer,
      updateScope,
      gpsReady: gpsExplorerReady(computers, status === 'live')
    }),
    [status, onFocus, folderActions, onDeleteComputer, canDeleteComputer, computers, updateScope]
  )
  const hasMatches =
    computers.some((computer) => deviceMatchesSearch(computer, search)) ||
    (view === 'tree' &&
      folders.some((folder) =>
        search
          .trim()
          .toLowerCase()
          .split(/\s+/)
          .every((term) => folder.name.toLowerCase().includes(term))
      ))
  return (
    <DeviceTreeContext.Provider value={context}>
      {(computers.length > 0 || folders.length > 0) && !hasMatches && (
        <p className="device-tree-empty" role="status">
          No devices match your search.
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
          if ((event.target as HTMLElement).closest('input')) return
          // Keep Enter as selection/toggle, never rename or move the map camera.
          if (
            event.key !== 'Enter' &&
            !(event.key === ' ' && (event.ctrlKey || event.metaKey || event.shiftKey))
          )
            return
          const row = (event.target as HTMLElement).closest<HTMLElement>(
            '[data-device-id], [data-device-root], [data-explorer-folder-id]'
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
          aria-label="Enrolled devices"
          searchTerm={search.trim()}
          searchMatch={(node, term) =>
            node.data.computer
              ? deviceMatchesSearch(node.data.computer, term)
              : Boolean(
                  node.data.folder &&
                    term
                      .trim()
                      .toLowerCase()
                      .split(/\s+/)
                      .every((word) => node.data.name.toLowerCase().includes(word))
                )
          }
          selectionFollowsFocus
          disableMultiSelection={!onSelectionChange}
          disableDeselectOnClick
          disableSelect={(node) => !node.computer}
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
            !dragNodes.length ||
            dragNodes.some((node) => !node.data.computer || node.data.computer.type === 'gps') ||
            dragNodes.every((node) => node.parent?.id === parentNode.id)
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
            if (syncing.current) return
            if (onSelectionChange) {
              const current = [...(tree.current?.selectedIds ?? [])]
                .map(Number)
                .filter((id) => computers.some((computer) => computer.id === id))
              onSelectionChange(current)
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
