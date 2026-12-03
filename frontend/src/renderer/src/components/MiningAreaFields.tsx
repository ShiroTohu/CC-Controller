import { useState } from 'react'
import { BlockTypeFilter } from './BlockTypeFilter'
import type { BlockData } from './BlockData'
import { areaCellCount, areaVolumeError } from '../lib/miningArea'
import type { MiningAreaVolume } from '../lib/miningArea'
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

export function MiningFootprint({ volume }: { volume: MiningAreaVolume }): React.JSX.Element {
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
  blocks: BlockData[]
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
