import { useMemo, useRef, useState } from 'react'
import { MiningAreaTypes } from './MiningAreaFields'
import type { BlockData } from './BlockData'
import { api } from '../lib/api'
import { deviceName } from '../lib/devicePresentation'
import { areaVolumeError, mergeExactTargets } from '../lib/miningArea'
import type {
  MiningAreaVolume,
  ScoutReport,
  SearchPage,
  SearchSelection,
  SearchVein
} from '../lib/miningArea'
import { formatMinePoint, MINE_LIMITS, minePointKey, validBlockId } from '../lib/mineSelection'
import type { PaintedBlock } from '../lib/mineSelection'
import type { ComputerData } from '../lib/worldState'

const scanner = 'advancedperipherals:geo_scanner'

export function MiningSearchPanel({
  volume,
  scope,
  blocks,
  turtles,
  live,
  draftTargets,
  onTransfer
}: {
  volume: MiningAreaVolume
  scope: string
  blocks: BlockData[]
  turtles: ComputerData[]
  live: boolean
  draftTargets: PaintedBlock[]
  onTransfer: (targets: PaintedBlock[]) => void
}): React.JSX.Element {
  const [oreTypes, setOreTypes] = useState<string[]>([])
  const [scoutId, setScoutId] = useState<number>()
  const [search, setSearch] = useState<{ selection: SearchSelection; pages: SearchPage[] }>()
  const [pageIndex, setPageIndex] = useState(0)
  const [picked, setPicked] = useState<PaintedBlock[]>([])
  const [report, setReport] = useState<{ selection: SearchSelection; scan: ScoutReport }>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [targetError, setTargetError] = useState('')
  const pending = useRef(false)
  const selection = useMemo(() => ({ ...volume, ore_types: oreTypes }), [volume, oreTypes])
  const errorInRange = areaVolumeError(volume)
  const typesValid =
    oreTypes.length > 0 && oreTypes.length <= MINE_LIMITS.points && oreTypes.every(validBlockId)
  const canSearch = !busy && !errorInRange && typesValid
  const scoutOptions = live
    ? turtles.filter(
        (row) =>
          row.online &&
          row.program_status === 'idle' &&
          (row.equipped?.left === scanner || row.equipped?.right === scanner)
      )
    : []
  const scout = scoutOptions.find((row) => row.id === scoutId)
  const currentSearch = search?.selection === selection ? search : undefined
  const page = currentSearch?.pages[pageIndex]
  const latest = pageIndex === (currentSearch?.pages.length ?? 0) - 1
  const selectedByPoint = useMemo(
    () => new Map(picked.map((hit) => [minePointKey(hit), hit.block_type])),
    [picked]
  )
  const importTargets = useMemo(
    () => mergeExactTargets(draftTargets, picked),
    [draftTargets, picked]
  )
  const availableBlockTypes = useMemo(
    () => blocks.filter((block) => /(?:_ore|:ancient_debris)$/.test(block.name)),
    [blocks]
  )

  const fetchPage = (number: number): Promise<SearchPage> =>
    api<SearchPage>(`/mining/search?${scope}&page=${number}`, 'POST', selection)

  const query = async (append: boolean, scan = false): Promise<void> => {
    if (!canSearch || pending.current || (scan && !scout)) return
    const nextPage = append ? page?.next_page : 0
    if (nextPage === undefined || nextPage === null) return
    pending.current = true
    setBusy(scan ? 'Requesting a stationary scan…' : 'Searching map observations…')
    setError('')
    try {
      if (scan && scout) {
        const result = await api<ScoutReport>(`/mining/search/scan?${scope}`, 'POST', {
          computer_id: scout.id,
          selection
        })
        setReport({ selection, scan: result })
        setBusy('Scan complete. Refreshing map results…')
      }
      const result = await fetchPage(nextPage)
      const next = result.next_page
      const safePage = {
        ...result,
        next_page: typeof next === 'number' && next > nextPage ? next : null
      }
      const previous = append ? (currentSearch?.pages ?? []) : []
      setSearch({ selection, pages: [...previous, safePage] })
      setPageIndex(previous.length)
      if (!append) setPicked([])
      setTargetError('')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Search did not complete.')
    } finally {
      pending.current = false
      setBusy('')
    }
  }

  const choose = (hits: PaintedBlock[], remove: boolean): void => {
    if (remove) {
      const keys = new Set(hits.map((hit) => `${minePointKey(hit)}:${hit.block_type}`))
      setPicked(picked.filter((hit) => !keys.has(`${minePointKey(hit)}:${hit.block_type}`)))
      setTargetError('')
      return
    }
    const result = mergeExactTargets(picked, hits)
    const error = result.error || mergeExactTargets(draftTargets, result.targets).error
    if (!error) setPicked(result.targets)
    setTargetError(error)
  }

  return (
    <>
      <MiningAreaTypes
        label="Ore types"
        blocks={availableBlockTypes}
        types={oreTypes}
        onChange={setOreTypes}
      />
      {!typesValid && <small>Choose 1–{MINE_LIMITS.points} namespaced ore types.</small>}
      <div className="mining-actions">
        <button type="button" disabled={!canSearch} onClick={() => void query(false)}>
          Search map
        </button>
      </div>
      <details>
        <summary>Optional stationary Geo Scanner</summary>
        <p>Choose an idle scout with an equipped Geo Scanner. The scout will not move or mine.</p>
        <label className="mining-scout">
          Scout turtle
          <select
            value={scout?.id ?? ''}
            disabled={!!busy}
            onChange={(event) => setScoutId(Number(event.currentTarget.value) || undefined)}
          >
            <option value="">Choose a scout</option>
            {scoutOptions.map((row) => (
              <option key={row.id} value={row.id}>
                {deviceName(row)} (#{row.id}) · {formatMinePoint(row)}
              </option>
            ))}
          </select>
        </label>
        {!scoutOptions.length && (
          <small>No online idle turtles report an equipped Geo Scanner.</small>
        )}
        <button
          type="button"
          disabled={!canSearch || !scout}
          onClick={() => void query(false, true)}
        >
          Scan current position
        </button>
      </details>
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert">{error}</p>}
      {report?.selection === selection && (
        <p role="status">
          Geo Scanner at {formatMinePoint(report.scan.center)} · radius {report.scan.radius} ·{' '}
          {report.scan.surveyed_cells.toLocaleString()} surveyed cells ·{' '}
          {report.scan.observed_ore.toLocaleString()} ore observations.
        </p>
      )}
      {search && !currentSearch && <p>Search again to review the new Y range or ore types.</p>}
      {page && currentSearch && (
        <section className="mining-search-results" aria-label="Search results">
          <strong>
            {page.status === 'not_surveyed'
              ? 'Not surveyed'
              : page.status === 'no_ore_observed'
                ? 'No ore observed'
                : 'Ore observed'}
          </strong>
          <p>
            Source:{' '}
            {page.source === 'map_observations'
              ? 'Map observations'
              : page.source === 'geo_scanner'
                ? 'Geo Scanner'
                : page.source}
            . {page.observed_cells.toLocaleString()} observed ·{' '}
            {page.unobserved_cells.toLocaleString()} not surveyed of {page.volume.toLocaleString()}{' '}
            cells. Missing observations do not establish air.
          </p>
          {page.veins.map((vein, index) => {
            const allSelected =
              vein.blocks.length > 0 &&
              vein.blocks.every((hit) => selectedByPoint.get(minePointKey(hit)) === hit.block_type)
            const proposed = allSelected ? null : mergeExactTargets(picked, vein.blocks)
            const veinError =
              proposed &&
              (proposed.error || mergeExactTargets(draftTargets, proposed.targets).error)
            return (
              <details key={`${pageIndex}:${index}:${minePointKey(vein.anchor)}:${vein.blocks.length}`}>
                <summary>
                  {vein.block_type} vein at {formatMinePoint(vein.anchor)} · {vein.blocks.length}{' '}
                  blocks
                </summary>
                <button
                  type="button"
                  disabled={!!busy || !!veinError}
                  onClick={() => choose(vein.blocks, allSelected)}
                >
                  {allSelected ? 'Unselect vein' : 'Select entire vein'}
                </button>
                {veinError && <small>{veinError} Select individual coordinates instead.</small>}
                <VeinCoordinates
                  vein={vein}
                  selected={selectedByPoint}
                  busy={!!busy}
                  onChoose={choose}
                />
              </details>
            )
          })}
          <div className="mining-actions">
            <button
              type="button"
              disabled={pageIndex === 0 || !!busy}
              onClick={() => setPageIndex(pageIndex - 1)}
            >
              Previous page
            </button>
            <span>Page {pageIndex + 1}</span>
            {latest ? (
              <button
                type="button"
                disabled={page.next_page === null || !!busy}
                onClick={() => void query(true)}
              >
                Load more results
              </button>
            ) : (
              <button type="button" disabled={!!busy} onClick={() => setPageIndex(pageIndex + 1)}>
                Next reviewed page
              </button>
            )}
          </div>
          <details>
            <summary>
              Selected exact targets ({picked.length} of {MINE_LIMITS.points})
            </summary>
            <ul className="mining-items">
              {picked.map((hit) => (
                <li key={minePointKey(hit)}>
                  {formatMinePoint(hit)} · {hit.block_type}{' '}
                  <button type="button" disabled={!!busy} onClick={() => choose([hit], true)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </details>
          {targetError && <p role="alert">{targetError}</p>}
          {picked.length > 0 && importTargets.error && <p role="alert">{importTargets.error}</p>}
          <small>
            Only these coordinates and types are added. Existing Mine targets and Keep exclusions
            stay in the draft.
          </small>
          <button
            type="button"
            disabled={!picked.length || !!importTargets.error || !!busy}
            onClick={() => onTransfer(importTargets.targets)}
          >
            Add selected targets to Mine draft
          </button>
        </section>
      )}
    </>
  )
}

function VeinCoordinates({
  vein,
  selected,
  busy,
  onChoose
}: {
  vein: SearchVein
  selected: ReadonlyMap<string, string>
  busy: boolean
  onChoose: (hits: PaintedBlock[], remove: boolean) => void
}): React.JSX.Element {
  const [offset, setOffset] = useState(0)
  const count = 64
  const last = Math.min(offset + count, vein.blocks.length)
  return (
    <>
      <ul className="mining-items">
        {vein.blocks.slice(offset, last).map((hit) => (
          <li key={minePointKey(hit)}>
            <label className="mining-check">
              <input
                type="checkbox"
                checked={selected.get(minePointKey(hit)) === hit.block_type}
                disabled={busy}
                onChange={(event) => onChoose([hit], !event.currentTarget.checked)}
              />
              {formatMinePoint(hit)} · {hit.block_type}
            </label>
          </li>
        ))}
      </ul>
      {vein.blocks.length > count && (
        <div className="mining-actions">
          <button type="button" disabled={offset === 0} onClick={() => setOffset(offset - count)}>
            Previous coordinates
          </button>
          <span>
            {offset + 1}–{last} of {vein.blocks.length}
          </span>
          <button
            type="button"
            disabled={last === vein.blocks.length}
            onClick={() => setOffset(offset + count)}
          >
            Next coordinates
          </button>
        </div>
      )}
    </>
  )
}
