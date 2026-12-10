import { useEffect, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { buildJobFinished, buildJobName } from '../hooks/useBuildWorkflow'
import type { BuildJob, BuildWorkflow } from '../hooks/useBuildWorkflow'
import { buildKey, validBuildPoint } from '../lib/buildPlan'

export type BuildService = BuildWorkflow

export function BuildPanel({ service, live, visible = true, material, onMaterial, erase, onErase, onSaved }: {
  service: BuildService
  live: boolean
  visible?: boolean
  material: string
  onMaterial: (value: string) => void
  erase: boolean
  onSaved?: (draftId: string, job: BuildJob) => void
  onErase: (value: boolean) => void
}): React.JSX.Element {
  const { selectedDraft: draft, selectedBlock, assignedTurtle: turtle } = service
  const [point, setPoint] = useState(() => selectedBlock ?? { x: 0, y: 64, z: 0 })
  useEffect(() => {
    if (selectedBlock) setPoint(selectedBlock)
  }, [selectedBlock])
  const assigned = draft?.computerId !== undefined
  const counts = new Map<string, number>()
  for (const item of Object.values(turtle?.inventory ?? {}))
    counts.set(item.name, (counts.get(item.name) ?? 0) + item.count)
  const supported = new Set(service.materials)
  const canEdit = !!draft && !service.pending
  const canSetMaterial = supported.has(material) && (!assigned || counts.has(material))
  const busy = service.jobs.some((job) => job.computer_id === turtle?.id &&
    !buildJobFinished(job))
  const missingSupplies = !!turtle && service.blocks.some((block) => !counts.get(block.block_type))
  return (
    <section className="build-panel" aria-label="Build plan" style={{
      position: 'absolute', top: 70, left: 68, zIndex: 25, width: 300,
      maxHeight: '65%', overflow: 'auto', padding: 12,
      background: 'var(--panel-bg, #17251f)', border: '1px solid #49cd91', borderRadius: 8
    }}>
      <strong>{draft?.name ?? 'Build'} · {turtle
        ? `${turtle.label || 'Turtle'} #${turtle.id}`
        : assigned ? `Turtle #${draft.computerId} unavailable` : 'Unassigned'}</strong>
      {turtle && !turtle.build_control && <p role="status">Update the connected turtle controller to enable Build.</p>}
      <p>{visible
        ? 'Click an exact terrain or hologram face to add. Shift-click a hologram to erase. Middle/right drag moves the camera.'
        : 'Hidden in the viewport. Use the eye in Explorer to show this draft.'}</p>
      <label>{assigned ? 'Inventory material' : 'Material catalog'}
        <select aria-label={assigned ? 'Build inventory material' : 'Build material'} value={material}
          disabled={!canEdit} onChange={(event) => { onMaterial(event.target.value); onErase(false) }}>
          <option value="">{assigned ? 'Choose a block in this turtle’s inventory' : 'Choose a block'}</option>
          {assigned
            ? [...counts].map(([name, count]) => <option key={name} value={name}
                disabled={!supported.has(name)}>{name} ×{count}{supported.has(name) ? '' : ' (unsupported)'}</option>)
            : service.materials.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
      <small>Inert single-cell blocks only; no buckets, falling or multi-block items.</small>
      <button type="button" disabled={!canEdit} aria-pressed={erase} onClick={() => onErase(!erase)}>Erase holograms</button>
      <fieldset disabled={!canEdit}>
        <legend>Exact position / replace planned material</legend>
        {(['x', 'y', 'z'] as const).map((axis) => <label key={axis}>{axis.toUpperCase()}
          <input type="number" step={1} value={Number.isFinite(point[axis]) ? point[axis] : ''}
            aria-label={`Build ${axis.toUpperCase()}`}
            onChange={(event) => setPoint({ ...point, [axis]: event.currentTarget.valueAsNumber })} />
        </label>)}
        <button type="button" disabled={!canSetMaterial || !validBuildPoint(point)}
          onClick={() => service.update(point, material)}>Set hologram</button>
        <button type="button" disabled={!validBuildPoint(point)} onClick={() => service.update(point)}>Erase position</button>
      </fieldset>
      <p>{service.blocks.length}/256 planned blocks. {assigned
        ? 'Confirm submits to the assigned turtle only.'
        : 'Assign a turtle in Turtle details to confirm this plan.'}</p>
      <ul>{service.blocks.map((block) => <li key={buildKey(block)}>
        <button type="button" onClick={() => {
          setPoint(block)
          if (draft) service.selectDraft(draft.id, block)
        }}>
          {block.x}, {block.y}, {block.z} · {block.block_type}
        </button>
        <button type="button" disabled={!canEdit} aria-label={`Remove planned block ${buildKey(block)}`}
          onClick={() => service.update(block)}>×</button>
      </li>)}</ul>
      <button type="button"
        disabled={!canEdit || !live || !turtle?.online || !turtle.build_control || !service.blocks.length || busy}
         onClick={() => void service.confirm(onSaved)}>Confirm Build</button>
      <button type="button" disabled={!canEdit || !service.blocks.length} onClick={service.clear}>Clear plan</button>
      {busy && <p>This turtle already has an unfinished Build. Use its Explorer controls.</p>}
      {missingSupplies && <p>Some planned materials are missing from this turtle’s inventory.</p>}
      <small>Never digs or replaces. Pauses for supplies after feasible placements.
        Live world edits can race native Minecraft placement; keep the area clear.</small>
      {service.error && <p role="alert">{service.error}</p>}
    </section>
  )
}

export function BuildJobControls({
  name,
  details,
  children
}: {
  name: string
  details: ReactNode
  children: ReactElement
}): React.JSX.Element {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="explorer-view-menu build-job-details"
          aria-label={`Build controls for ${name}`}
          side="left"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {details}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function BuildJobDetails({ service, job, onFocus }: {
  service: BuildService
  job: BuildJob
  onFocus: () => void
}): React.JSX.Element {
  return (
    <>
      <strong>{buildJobName(job)}</strong>
      <p>Turtle #{job.computer_id} · {job.placed}/{job.total} · {job.status}</p>
      {job.reason && <p>{job.reason}</p>}
      <div className="build-job-actions">
        <button type="button" onClick={onFocus}>Focus turtle</button>
        {!buildJobFinished(job) && (
          <>
            <button type="button" disabled={service.pending || job.status !== 'paused'}
              onClick={() => void service.control(job, 'resume')}>Resume</button>
            <button type="button" disabled={service.pending || job.status !== 'running'}
              onClick={() => void service.control(job, 'pause')}>Pause</button>
            <button type="button" disabled={service.pending || job.status === 'cancelling'}
              onClick={() => void service.control(job, 'cancel')}>Cancel</button>
          </>
        )}
      </div>
    </>
  )
}
