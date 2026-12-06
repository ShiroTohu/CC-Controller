import { useState } from 'react'
import { BlockTypeFilter } from './BlockTypeFilter'
import type { BlockSource } from '../lib/blockStore'
import { areaCellCount, areaVolumeError } from '../lib/miningArea'
import type { MiningArea, MiningAreaVolume, PinnedMiningArea } from '../lib/miningArea'
import { chunkKey } from '../lib/chunkSelection'
import { MINE_BOUNDS, validBlockId } from '../lib/mineSelection'

export function MiningAreaBounds({
  volume,
  onYChange
}: {
  volume: MiningAreaVolume
  onYChange: (min: number, max: number) => void
}): React.JSX.Element {
  const error = areaVolumeError(volume)
  return (
    <>
      <MiningFootprint volume={volume} />
      <small>The saved footprint stays fixed when the viewport selection changes.</small>
      <fieldset className="mining-cube-editor">
        <legend>Inclusive Y range</legend>
        <div className="mining-y-range">
          <label>
            Minimum Y
            <input
              type="number"
              min={MINE_BOUNDS.y.min}
              max={MINE_BOUNDS.y.max}
              step={1}
              value={Number.isFinite(volume.min_y) ? volume.min_y : ''}
              onChange={(event) => onYChange(event.currentTarget.valueAsNumber, volume.max_y)}
            />
          </label>
          <label>
            Maximum Y
            <input
              type="number"
              min={MINE_BOUNDS.y.min}
              max={MINE_BOUNDS.y.max}
              step={1}
              value={Number.isFinite(volume.max_y) ? volume.max_y : ''}
              onChange={(event) => onYChange(volume.min_y, event.currentTarget.valueAsNumber)}
            />
          </label>
        </div>
        {error && <small role="status">{error}</small>}
      </fieldset>
    </>
  )
}

export function MiningExactArea({ area }: { area: PinnedMiningArea }): React.JSX.Element {
  return (
    <>
      {area.name && <p>Draft: {area.name}</p>}
      <MiningFootprint volume={area.region} />
      <small>This region stays fixed to the reviewed draft version and excludes Keep blocks.</small>
    </>
  )
}

export function MiningFootprint({ volume }: { volume: MiningArea }): React.JSX.Element {
  if ('runs' in volume) {
    const error = areaVolumeError(volume)
    return (
      <p role={error ? 'status' : undefined}>
        {error || `Exact region · ${areaCellCount(volume).toLocaleString()} selected cells`}
      </p>
    )
  }
  return (
    <details>
      <summary>
        Selected chunks ({volume.chunks.length})
        {!areaVolumeError(volume) && ` · ${areaCellCount(volume).toLocaleString()} cells`}
      </summary>
      <ul className="mining-items">
        {volume.chunks.map((chunk) => (
          <li key={chunkKey(chunk)}>
            Chunk X {chunk.x}, Z {chunk.z}
          </li>
        ))}
      </ul>
    </details>
  )
}

export function MiningAreaTypes({
  label,
  blocks,
  types,
  onChange
}: {
  label: string
  blocks: BlockSource
  types: string[]
  onChange: (names: string[]) => void
}): React.JSX.Element {
  const [entry, setEntry] = useState('')
  const blockId = entry.trim()
  return (
    <details>
      <summary>
        {label} ({types.length})
      </summary>
      <fieldset className="mining-cube-editor" aria-label={label}>
        <legend>{label}</legend>
        {!!types.length && <small>{types.join(', ')}</small>}
        <BlockTypeFilter
          policy
          policyLabel={label}
          blocks={blocks}
          selected={types}
          onChange={onChange}
        />
        <label>
          Block ID
          <input
            value={entry}
            placeholder="namespace:block"
            maxLength={100}
            onChange={(event) => setEntry(event.currentTarget.value)}
          />
        </label>
        <button
          type="button"
          disabled={!validBlockId(blockId) || types.includes(blockId)}
          onClick={() => {
            onChange([...types, blockId])
            setEntry('')
          }}
        >
          Add block type
        </button>
      </fieldset>
    </details>
  )
}
