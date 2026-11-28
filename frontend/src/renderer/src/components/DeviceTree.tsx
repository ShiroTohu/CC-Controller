import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Tree } from 'react-arborist'
import type { NodeRendererProps, RowRendererProps, TreeApi } from 'react-arborist'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'

import { deviceName, deviceType, connection, deviceMatchesSearch } from '../lib/devicePresentation'

type DeviceNode = {
  id: string
  name: string
  computer?: ComputerData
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
  return (
    <div
      {...attrs}
      style={{ ...attrs.style, minWidth: 0 }}
      ref={innerRef}
      className={`device-tree-row ${computer ? `device-row-${node.rowIndex !== null && node.rowIndex % 2 === 0 ? 'dark' : 'light'}` : 'device-tree-root'} ${node.isFocused ? 'focused' : ''}`}
      data-device-id={computer?.id}
      data-device-root={computer ? undefined : true}
      aria-label={
        computer
          ? `${deviceName(computer)}, #${computer.id}, ${deviceType(computer)}, ${connection(computer, status)}`
          : 'Devices'
      }
      aria-expanded={node.isInternal ? node.isOpen : undefined}
      title={
        computer
          ? `${deviceName(computer)}${computer.type === 'turtle' ? ' — Double-click to focus' : ''}`
          : 'Expand or collapse devices'
      }
      onFocus={(event) => {
        event.stopPropagation()
        if (!node.isFocused) node.focus()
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
        <svg
          className="device-icon"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <path d="M3 6h7l2 2h9v12H3zM3 6V4h7l2 2" />
        </svg>
        <span>Devices</span>
        <span className="device-count">{node.children?.length || 0}</span>
      </div>
    )
  return (
    <div className="device-tree-item" style={contentStyle}>
      <svg
        className="device-icon"
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        {computer.type === 'turtle' ? (
          <>
            <rect x="5" y="6" width="14" height="12" rx="2" />
            <path d="M9 6V3h6v3M5 9H2v6h3m14-6h3v6h-3M8 18v3m8-3v3M8 10h8" />
          </>
        ) : (
          <>
            <rect x="3" y="4" width="18" height="13" rx="2" />
            <path d="M8 21h8m-4-4v4M7 9l2 2-2 2m5 0h4" />
          </>
        )}
      </svg>
      <span className="device-tree-name">
        {deviceName(computer)}
        <small>
          #{computer.id} · {deviceType(computer)}
        </small>
      </span>
      <span className={`device-connection ${status === 'live' && computer.online ? 'online' : ''}`}>
        {connection(computer, status)}
      </span>
    </div>
  )
}

export function DeviceTree({
  computers,
  status,
  selectedId,
  onSelect,
  onFocus,
  search = ''
}: {
  computers: ComputerData[]
  status: StreamStatus
  selectedId: number | null
  onSelect: (id: number | null) => void
  onFocus: (computer: ComputerData) => void
  search?: string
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
        children: computers.map((computer) => ({
          id: String(computer.id),
          name: deviceName(computer),
          computer
        }))
      }
    ],
    [computers]
  )
  const context = useMemo(() => ({ status, onFocus }), [status, onFocus])
  const hasMatches = computers.some((computer) => deviceMatchesSearch(computer, search))
  return (
    <DeviceTreeContext.Provider value={context}>
      {computers.length > 0 && !hasMatches && (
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
            '[data-device-id], [data-device-root]'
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
          rowHeight={40}
          indent={18}
          overscanCount={4}
          className="device-tree"
          aria-label="Enrolled devices"
          searchTerm={search.trim()}
          searchMatch={(node, term) =>
            Boolean(node.data.computer && deviceMatchesSearch(node.data.computer, term))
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
      {!computers.length && (
        <p className="device-tree-empty">No devices registered in this view.</p>
      )}
    </DeviceTreeContext.Provider>
  )
}
