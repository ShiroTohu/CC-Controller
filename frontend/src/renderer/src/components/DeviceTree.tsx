import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Tree } from 'react-arborist'
import type { NodeRendererProps, RowRendererProps, TreeApi } from 'react-arborist'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import type { ExplorerFolder } from '../hooks/useExplorerFolders'
import { IconFolder, IconTerminal2 } from '@tabler/icons-react'
import { ExplorerTooltip } from './ExplorerTooltip'

import {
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
  children?: DeviceNode[]
}
const DeviceTreeContext = createContext<{
  status: StreamStatus
  onFocus: (computer: ComputerData) => void
}>({ status: 'connecting', onFocus: () => {} })

function DeviceRow({
  node,
  attrs,
  innerRef,
  children
}: RowRendererProps<DeviceNode>): React.JSX.Element {
  const { status, onFocus } = useContext(DeviceTreeContext)
  const computer = node.data.computer
  const folder = node.data.folder
  const root = !computer && !folder
  return (
    <div
      {...attrs}
      style={{ ...attrs.style, minWidth: 0 }}
      ref={innerRef}
      className={`device-tree-row ${root ? 'device-tree-root' : `device-row-${node.rowIndex !== null && node.rowIndex % 2 === 0 ? 'dark' : 'light'}`} ${node.isFocused ? 'focused' : ''}`}
      data-device-id={computer?.id}
      data-device-root={root ? true : undefined}
      data-explorer-folder-id={folder?.id}
      aria-label={
        computer
          ? `${deviceName(computer)}, #${computer.id}, ${deviceType(computer)}, ${connectionDescription(computer, status)}`
          : folder
            ? `Folder ${folder.name}`
            : 'Devices'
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
        if (event.target === event.currentTarget && !node.isFocused) node.focus()
      }}
      onClick={(event) => {
        if (computer) node.handleClick(event)
        else {
          node.focus()
          node.toggle()
        }
      }}
      onDoubleClick={() => {
        if (computer?.type === 'turtle') onFocus(computer)
      }}
    >
      {children}
    </div>
  )
}

function DeviceNodeContent({ node, style }: NodeRendererProps<DeviceNode>): React.JSX.Element {
  const { status } = useContext(DeviceTreeContext)
  const computer = node.data.computer
  // Keep content aligned with the padded sidebar while row backgrounds run edge-to-edge.
  const indent =
    typeof style.paddingLeft === 'number' ? `${style.paddingLeft}px` : style.paddingLeft || '0px'
  const contentStyle = { ...style, paddingLeft: `calc(${indent} + 12px)` }
  if (!computer)
    return (
      <div className="device-tree-root-row" style={contentStyle}>
        <span aria-hidden="true" className="device-tree-chevron">
          {node.isOpen ? '▾' : '▸'}
        </span>
        <ExplorerTooltip label={node.data.folder ? 'Explorer folder' : 'Devices'}>
          <span className="device-icon-label">
            <IconFolder className="device-icon" size={18} stroke={1.5} aria-hidden="true" />
          </span>
        </ExplorerTooltip>
        <span className="device-tree-name">{node.data.name}</span>
        {!node.data.folder && <span className="device-count">{node.data.deviceCount || 0}</span>}
      </div>
    )
  return (
    <div className="device-tree-item" style={contentStyle}>
      <ExplorerTooltip label={`${deviceType(computer)} #${computer.id}`}>
        <span className="device-icon-label">
          <IconTerminal2 className="device-icon" size={18} stroke={1.5} aria-hidden="true" />
        </span>
      </ExplorerTooltip>
      <span className="device-tree-name">{deviceName(computer)}</span>
      <ExplorerTooltip label={connectionDescription(computer, status)}>
        <span
          className={`device-connection ${status !== 'live' ? 'unknown' : computer.online ? 'online' : 'offline'}`}
          tabIndex={0}
          role="img"
          aria-label={connectionDescription(computer, status)}
        />
      </ExplorerTooltip>
    </div>
  )
}

export function DeviceTree({
  computers,
  status,
  selectedId,
  onSelect,
  onFocus,
  search = '',
  folders = []
}: {
  computers: ComputerData[]
  status: StreamStatus
  selectedId: number | null
  onSelect: (id: number | null) => void
  onFocus: (computer: ComputerData) => void
  search?: string
  folders?: ExplorerFolder[]
}): React.JSX.Element {
  const container = useRef<HTMLDivElement>(null)
  const tree = useRef<TreeApi<DeviceNode>>(null)
  const [height, setHeight] = useState(28)
  useLayoutEffect(() => {
    const element = container.current!
    const measure = (): void => setHeight(Math.max(28, element.clientHeight))
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [])
  const data = useMemo<DeviceNode[]>(
    () => [
      {
        id: 'devices',
        name: 'Devices',
        deviceCount: computers.length,
        children: [
          ...folders.map((folder) => ({
            id: `folder:${folder.id}`,
            name: folder.name,
            folder,
            children: []
          })),
          ...computers.map((computer) => ({
            id: String(computer.id),
            name: deviceName(computer),
            computer
          }))
        ]
      }
    ],
    [computers, folders]
  )
  const context = useMemo(() => ({ status, onFocus }), [status, onFocus])
  const hasMatches =
    computers.some((computer) => deviceMatchesSearch(computer, search)) ||
    folders.some((folder) =>
      search
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .every((term) => folder.name.toLowerCase().includes(term))
    )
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
          // Keep Enter as selection/toggle, never rename or move the map camera.
          if (event.key !== 'Enter') return
          const row = (event.target as HTMLElement).closest<HTMLElement>(
            '[data-device-id], [data-device-root], [data-explorer-folder-id]'
          )
          if (row) {
            event.preventDefault()
            event.stopPropagation()
            row.click()
          }
        }}
      >
        <Tree<DeviceNode>
          ref={tree}
          data={data}
          width="100%"
          height={height}
          rowHeight={28}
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
          selection={
            selectedId !== null && computers.some((c) => c.id === selectedId)
              ? String(selectedId)
              : undefined
          }
          selectionFollowsFocus
          disableMultiSelection
          disableDeselectOnClick
          disableSelect={(node) => !node.computer}
          disableEdit
          disableDrag
          disableDrop
          renderRow={DeviceRow}
          onSelect={(nodes) => {
            const computer = nodes[0]?.data.computer
            if (computer) onSelect(computer.id)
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
