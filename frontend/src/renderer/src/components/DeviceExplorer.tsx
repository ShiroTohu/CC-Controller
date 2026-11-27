import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { ComputerData } from '../lib/worldState'
import type { StreamStatus } from '../hooks/useWorldStream'
import { DevicePanelSplit } from './DevicePanelSplit'
import { TurtlePreview } from './TurtlePreview'
import { FuelBurnEstimator, formatFuelTime } from '../lib/fuelEstimate'

const deviceName = (computer: ComputerData) =>
  computer.label || `${computer.type === 'turtle' ? 'Turtle' : 'Computer'} #${computer.id}`
const deviceType = (computer: ComputerData) =>
  computer.type === 'turtle' ? 'Turtle' : computer.type === 'computer' ? 'Computer' : computer.type
const connection = (computer: ComputerData, status: StreamStatus) =>
  status !== 'live' ? 'Unknown' : computer.online ? 'Online' : 'Offline'

function DeviceIcon({ type }: { type: string }): React.JSX.Element {
  return (
    <svg
      className="device-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      {type === 'turtle' ? (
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
  )
}

function SelectedDeviceDiagnostics({
  computer,
  status,
  onFocus
}: {
  computer: ComputerData
  status: StreamStatus
  onFocus: (computer: ComputerData) => void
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
      {computer.type === 'turtle' && computer.exploration_status && (
        <p>Planner: {computer.exploration_status}</p>
      )}
      {computer.type === 'turtle' && computer.exploration_reason && (
        <p>{computer.exploration_reason}</p>
      )}
    </>
  )
}

export function DeviceExplorer({
  computers,
  status,
  selectedId,
  onSelect,
  onFocus
}: {
  computers: ComputerData[]
  status: StreamStatus
  selectedId: number | null
  onSelect: (id: number | null) => void
  onFocus: (computer: ComputerData) => void
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(true)
  const [focused, setFocused] = useState<number | 'root'>('root')
  const tree = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const heading = useId()
  const devices = useMemo(() => [...computers].sort((a, b) => a.id - b.id), [computers])
  const selected = devices.find((computer) => computer.id === selectedId)
  const activeFocus =
    expanded && devices.some((computer) => computer.id === focused) ? focused : 'root'
  const focusItem = (id: number | 'root') => {
    setFocused(id)
    if (id === 'root') root.current?.focus()
    else {
      tree.current?.querySelector<HTMLButtonElement>(`[data-device-id="${id}"]`)?.focus()
      onSelect(id)
    }
  }
  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    const element = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-device-id], [data-device-root]'
    )
    if (!element) return
    const id = element.dataset.deviceId ? Number(element.dataset.deviceId) : 'root'
    const nodes: (number | 'root')[] = expanded
      ? ['root', ...devices.map((computer) => computer.id)]
      : ['root']
    const index = nodes.indexOf(id)
    switch (event.key) {
      case 'ArrowDown':
        focusItem(nodes[Math.min(index + 1, nodes.length - 1)])
        break
      case 'ArrowUp':
        focusItem(nodes[Math.max(index - 1, 0)])
        break
      case 'Home':
        focusItem('root')
        break
      case 'End':
        focusItem(nodes[nodes.length - 1])
        break
      case 'ArrowLeft':
        if (id === 'root') setExpanded(false)
        else focusItem('root')
        break
      case 'ArrowRight':
        if (id === 'root') {
          if (!expanded) setExpanded(true)
          else if (devices.length) focusItem(devices[0].id)
        }
        break
      case 'Enter':
      case ' ':
        if (id === 'root') setExpanded((value) => !value)
        else onSelect(id)
        break
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <aside className="turtle-diagnostics device-explorer" aria-label="Device explorer">
      <DevicePanelSplit
        explorer={
          <>
            <header>
              <strong>Explorer</strong>
              <span className={`stream-status ${status}`}>{status}</span>
            </header>
            {status !== 'live' && (
              <p role="status">Live connection unavailable. Positions below are last known.</p>
            )}
            <div
              className="device-tree"
              role="tree"
              aria-label="Enrolled devices"
              ref={tree}
              onKeyDown={navigate}
            >
              <div
                role="treeitem"
                aria-label="Devices"
                aria-expanded={expanded}
                aria-level={1}
                tabIndex={activeFocus === 'root' ? 0 : -1}
                ref={root}
                data-device-root
                className="device-tree-root"
                onFocus={(event) => {
                  if (event.target === event.currentTarget) setFocused('root')
                }}
              >
                <div
                  className="device-tree-root-row"
                  onClick={() => {
                    setExpanded((value) => !value)
                    focusItem('root')
                  }}
                >
                  <span aria-hidden="true" className="device-tree-chevron">
                    {expanded ? '▾' : '▸'}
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
                  <span id={heading}>Devices</span>
                  <span className="device-count">{devices.length}</span>
                </div>
                {expanded && (
                  <div role="group" aria-labelledby={heading} className="device-tree-children">
                    {!devices.length && <p>No devices registered in this view.</p>}
                    {devices.map((computer) => (
                      <button
                        key={computer.id}
                        role="treeitem"
                        aria-level={2}
                        aria-selected={selectedId === computer.id}
                        aria-label={`${deviceName(computer)}, #${computer.id}, ${deviceType(computer)}, ${connection(computer, status)}`}
                        className="device-tree-item"
                        title={`${deviceName(computer)}${computer.type === 'turtle' ? ' — Double-click to focus' : ''}`}
                        data-device-id={computer.id}
                        tabIndex={activeFocus === computer.id ? 0 : -1}
                        onFocus={() => setFocused(computer.id)}
                        onClick={() => onSelect(computer.id)}
                        onDoubleClick={() => {
                          if (computer.type === 'turtle') onFocus(computer)
                        }}
                      >
                        <DeviceIcon type={computer.type} />
                        <span className="device-tree-name">
                          {deviceName(computer)}
                          <small>
                            #{computer.id} · {deviceType(computer)}
                          </small>
                        </span>
                        <span
                          className={`device-connection ${status === 'live' && computer.online ? 'online' : ''}`}
                        >
                          {connection(computer, status)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        }
        diagnostics={
          <>
            {selected ? (
              <SelectedDeviceDiagnostics computer={selected} status={status} onFocus={onFocus} />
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
