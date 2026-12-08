import { useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { IconCube } from '@tabler/icons-react'
import { buildJobFinished, buildJobName } from '../hooks/useBuildWorkflow'
import type { BuildDraft, BuildJob, BuildWorkflow } from '../hooks/useBuildWorkflow'
import { buildKey, validBuildPoint } from '../lib/buildPlan'
import type { ComputerData } from '../lib/worldState'
import { matchesExplorerName } from '../lib/devicePresentation'
import { ExplorerRenameItem } from './ExplorerRenameDialog'
import { ExplorerJobDeleteItem } from './ExplorerJobDeleteDialog'
import type { ExplorerJobDeleteAction } from './ExplorerJobDeleteDialog'
import { ExplorerVisibilityButton } from './ExplorerVisibilityButton'

export type BuildService = BuildWorkflow

export function BuildPanel({ service, live, visible = true, material, onMaterial, erase, onErase }: {
  service: BuildService
  live: boolean
  visible?: boolean
  material: string
  onMaterial: (value: string) => void
  erase: boolean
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
        onClick={() => void service.confirm()}>Confirm Build</button>
      <button type="button" disabled={!canEdit || !service.blocks.length} onClick={service.clear}>Clear plan</button>
      {busy && <p>This turtle already has an unfinished Build. Use its Explorer controls.</p>}
      {missingSupplies && <p>Some planned materials are missing from this turtle’s inventory.</p>}
      <small>Never digs or replaces. Pauses for supplies after feasible placements.
        Live world edits can race native Minecraft placement; keep the area clear.</small>
      {service.error && <p role="alert">{service.error}</p>}
    </section>
  )
}

function BuildRowMenu({ name, rename, deletion, draft, children }: {
  name: string
  rename?: () => void
  deletion?: ExplorerJobDeleteAction
  draft?: boolean
  children: ReactElement
}): React.JSX.Element {
  const openingDialog = useRef(false)
  if (!rename && !deletion) return children
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className="explorer-view-menu"
          aria-label={name}
          onCloseAutoFocus={(event) => {
            if (openingDialog.current) event.preventDefault()
            openingDialog.current = false
          }}
        >
          {rename && <ExplorerRenameItem onSelect={() => {
            openingDialog.current = true
            rename()
          }} />}
          {deletion && <ExplorerJobDeleteItem label={draft ? 'Delete draft' : undefined}
            unavailable={deletion.unavailable} onSelect={() => {
              openingDialog.current = true
              deletion.open()
            }} />}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

export function BuildDraftsExplorer({ drafts, selectedId, computers, search, onOpen, rename, deleteDraft, isVisible, onToggleVisibility }: {
  drafts: readonly BuildDraft[]
  selectedId?: string | null
  computers: readonly ComputerData[]
  search: string
  onOpen: (id: string) => void
  rename?: (draft: BuildDraft) => (() => void) | undefined
  deleteDraft?: (draft: BuildDraft) => ExplorerJobDeleteAction
  isVisible: (id: string) => boolean
  onToggleVisibility: (id: string) => void
}): React.JSX.Element | null {
  const rows = drafts.flatMap((draft) => {
    const computer = computers.find(({ id }) => id === draft.computerId)
    const assignee = draft.computerId === undefined ? 'Unassigned'
      : `${computer?.label || 'Turtle'} #${draft.computerId}`
    return matchesExplorerName(`${draft.name} draft job ${assignee}`, search)
      ? [{ draft, assignee }] : []
  })
  if (!rows.length) return null
  return (
    <section className="explorer-job-plans" data-interaction-mode="build" aria-label="Build drafts">
      <strong>Build drafts</strong>
      {rows.map(({ draft, assignee }) => (
        <div className="build-explorer-row" key={draft.id}>
          <BuildRowMenu name={draft.name} rename={rename?.(draft)} deletion={deleteDraft?.(draft)} draft>
            <button type="button" data-build-draft-id={draft.id}
              aria-pressed={selectedId === draft.id} onClick={() => onOpen(draft.id)}>
              <IconCube size={18} aria-hidden="true" />
              <span>{draft.name} · {assignee}</span>
            </button>
          </BuildRowMenu>
          <ExplorerVisibilityButton name={draft.name} visible={isVisible(draft.id)}
            onToggle={() => onToggleVisibility(draft.id)} />
        </div>
      ))}
    </section>
  )
}

export function BuildJobsExplorer({ service, onFocus, search = '', rename, deleteJob, isVisible, onToggleVisibility }: {
  service: BuildService
  onFocus?: (computerId: number) => void
  search?: string
  rename?: (job: BuildJob) => (() => void) | undefined
  deleteJob?: (job: BuildJob) => ExplorerJobDeleteAction | undefined
  isVisible: (id: number) => boolean
  onToggleVisibility: (id: number) => void
}): React.JSX.Element {
  const jobs = service.jobs.filter((job) =>
    matchesExplorerName(`${buildJobName(job)} Build #${job.id} Turtle #${job.computer_id}`, search))
  if (!jobs.length && !service.error) return <></>
  return <section aria-label="Submitted build jobs" className="build-jobs-explorer">
    <strong>Build jobs</strong>
    {service.error && <p role="alert">{service.error}</p>}
    {jobs.map((job) => <div className="build-explorer-row" key={job.id}>
      <details>
        <BuildRowMenu name={buildJobName(job)} rename={rename?.(job)} deletion={deleteJob?.(job)}>
          <summary data-build-job-id={job.id}>
            {buildJobName(job)} · Turtle #{job.computer_id} · {job.placed}/{job.total} · {job.status}
          </summary>
        </BuildRowMenu>
        <p>{job.reason}</p>
        <button type="button" onClick={() => onFocus?.(job.computer_id)}>Focus turtle</button>
        {!buildJobFinished(job) && <>
          <button type="button" disabled={service.pending || job.status !== 'paused'}
            onClick={() => void service.control(job, 'resume')}>Resume</button>
          <button type="button" disabled={service.pending || job.status !== 'running'}
            onClick={() => void service.control(job, 'pause')}>Pause</button>
          <button type="button" disabled={service.pending || job.status === 'cancelling'}
            onClick={() => void service.control(job, 'cancel')}>Cancel</button>
        </>}
      </details>
      <ExplorerVisibilityButton name={buildJobName(job)} visible={isVisible(job.id)}
        onToggle={() => onToggleVisibility(job.id)} />
    </div>)}
  </section>
}
