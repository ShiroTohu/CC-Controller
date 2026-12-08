import { useState } from 'react'
import { IconCube } from '@tabler/icons-react'
import type { useBuildWorkflow } from '../hooks/useBuildWorkflow'
import { buildKey, validBuildPoint } from '../lib/buildPlan'
import type { ComputerData } from '../lib/worldState'
import { deviceName, matchesExplorerName } from '../lib/devicePresentation'

export type BuildService = ReturnType<typeof useBuildWorkflow>

export function BuildPanel({ service, turtle, live, material, onMaterial, erase, onErase }: {
  service: BuildService
  turtle?: ComputerData
  live: boolean
  material: string
  onMaterial: (value: string) => void
  erase: boolean
  onErase: (value: boolean) => void
}): React.JSX.Element {
  const [point, setPoint] = useState({ x: 0, y: 64, z: 0 })
  const counts = new Map<string, number>()
  for (const item of Object.values(turtle?.inventory ?? {}))
    counts.set(item.name, (counts.get(item.name) ?? 0) + item.count)
  const supported = new Set(service.materials)
  const canEdit = !!turtle && live && turtle.online && !service.pending
  const busy = service.jobs.some((job) => job.computer_id === turtle?.id &&
    !['completed', 'cancelled'].includes(job.status))
  return (
    <section className="build-panel" aria-label="Build plan" style={{
      position: 'absolute', top: 70, left: 68, zIndex: 25, width: 300,
      maxHeight: '65%', overflow: 'auto', padding: 12,
      background: 'var(--panel-bg, #17251f)', border: '1px solid #49cd91', borderRadius: 8
    }}>
      <strong>Build · {turtle ? `${turtle.label || 'Turtle'} #${turtle.id}` : 'Select one turtle'}</strong>
      {turtle && !turtle.build_control && <p role="status">Update the connected turtle controller to enable Build.</p>}
      <p>Click an exact terrain or hologram face to add. Shift-click a hologram to erase.
        Middle/right drag moves the camera.</p>
      <label>Inventory material
        <select aria-label="Build inventory material" value={material}
          disabled={!canEdit} onChange={(event) => { onMaterial(event.target.value); onErase(false) }}>
          <option value="">Choose a block in this turtle&apos;s inventory</option>
          {[...counts].map(([name, count]) => <option key={name} value={name}
            disabled={!supported.has(name)}>{name} ×{count}{supported.has(name) ? '' : ' (unsupported)'}</option>)}
        </select>
      </label>
      <small>Inert single-cell blocks only; no buckets, falling or multi-block items.</small>
      <button type="button" aria-pressed={erase} onClick={() => onErase(!erase)}>Erase holograms</button>
      <fieldset disabled={!canEdit}>
        <legend>Exact position / replace planned material</legend>
        {(['x', 'y', 'z'] as const).map((axis) => <label key={axis}>{axis.toUpperCase()}
          <input type="number" step={1} value={Number.isFinite(point[axis]) ? point[axis] : ''}
            aria-label={`Build ${axis.toUpperCase()}`}
            onChange={(event) => setPoint({ ...point, [axis]: event.currentTarget.valueAsNumber })} />
        </label>)}
        <button type="button" disabled={!material || !counts.has(material) || !supported.has(material) || !validBuildPoint(point)}
          onClick={() => service.update(point, material)}>Set hologram</button>
        <button type="button" onClick={() => service.update(point)}>Erase position</button>
      </fieldset>
      <p>{service.blocks.length}/256 planned blocks. Confirm submits to this turtle only.</p>
      <ul>{service.blocks.map((block) => <li key={buildKey(block)}>
        <button type="button" onClick={() => setPoint({ x: block.x, y: block.y, z: block.z })}>
          {block.x}, {block.y}, {block.z} · {block.block_type}
        </button>
        <button type="button" disabled={!canEdit} aria-label={`Remove planned block ${buildKey(block)}`}
          onClick={() => service.update(block)}>×</button>
      </li>)}</ul>
      <button type="button" disabled={!canEdit || !turtle?.build_control || !service.blocks.length || busy}
        onClick={() => void service.confirm()}>Confirm Build</button>
      <button type="button" disabled={service.pending} onClick={service.clear}>Clear plan</button>
      {busy && <p>This turtle already has an unfinished Build. Use its Explorer controls.</p>}
      <small>Never digs or replaces. Pauses for supplies after feasible placements.
        Live world edits can race native Minecraft placement; keep the area clear.</small>
      {service.error && <p role="alert">{service.error}</p>}
    </section>
  )
}

export function BuildDraftsExplorer({ ids, computers, search, onOpen }: {
  ids: readonly number[]
  computers: readonly ComputerData[]
  search: string
  onOpen: (id: number) => void
}): React.JSX.Element | null {
  const drafts = computers.filter((computer) =>
    ids.includes(computer.id) &&
    matchesExplorerName(`Build draft job ${deviceName(computer)} #${computer.id}`, search)
  )
  if (!drafts.length) return null
  return (
    <section className="explorer-job-plans" data-interaction-mode="build" aria-label="Build drafts">
      <strong>Build drafts</strong>
      {drafts.map((computer) => (
        <button key={computer.id} type="button" data-build-draft-id={computer.id}
          onClick={() => onOpen(computer.id)}>
          <IconCube size={18} aria-hidden="true" />
          <span>{deviceName(computer)}</span>
        </button>
      ))}
    </section>
  )
}

export function BuildJobsExplorer({ service, onFocus }: {
  service: BuildService
  onFocus?: (computerId: number) => void
}): React.JSX.Element {
  if (!service.jobs.length && !service.error) return <></>
  return <section aria-label="Submitted build jobs" className="build-jobs-explorer">
    <strong>Build jobs</strong>
    {service.error && <p role="alert">{service.error}</p>}
    {service.jobs.map((job) => <details key={job.id}>
      <summary>Build #{job.id} · Turtle #{job.computer_id} · {job.placed}/{job.total} · {job.status}</summary>
      <p>{job.reason}</p>
      <button type="button" onClick={() => onFocus?.(job.computer_id)}>Focus turtle</button>
      {!['completed', 'cancelled'].includes(job.status) && <>
        <button type="button" disabled={service.pending || job.status !== 'paused'}
          onClick={() => void service.control(job, 'resume')}>Resume</button>
        <button type="button" disabled={service.pending || job.status !== 'running'}
          onClick={() => void service.control(job, 'pause')}>Pause</button>
        <button type="button" disabled={service.pending || job.status === 'cancelling'}
          onClick={() => void service.control(job, 'cancel')}>Cancel</button>
      </>}
    </details>)}
  </section>
}
