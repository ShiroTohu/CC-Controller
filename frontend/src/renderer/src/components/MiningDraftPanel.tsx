import { useState } from 'react'
import { BlockTypeFilter } from './BlockTypeFilter'
import type { BlockData } from './BlockData'
import type { useMiningDraft } from '../hooks/useMiningDraft'
import {
  cubeBoundsError,
  cubePolicyError,
  cubeSize,
  formatMinePoint,
  MINE_AXES,
  MINE_BOUNDS,
  MINE_LIMITS,
  minePointKey,
  validBlockId
} from '../lib/mineSelection'
import type { MineCuboid } from '../lib/mineSelection'
import { areaVolumeError, pinMiningArea } from '../lib/miningArea'
import type { PinnedMiningArea } from '../lib/miningArea'

export function MiningDraftPanel({
  draft,
  blocks,
  viewportTypes,
  viewportActive,
  onAddCube,
  area,
  onOpenArea,
  previewOpen = false
}: {
  draft: ReturnType<typeof useMiningDraft>
  blocks: BlockData[]
  viewportTypes: string[]
  viewportActive: boolean
  onAddCube: () => void
  area?: PinnedMiningArea
  onOpenArea?: (kind: 'search' | 'quarry', area: PinnedMiningArea) => void
  previewOpen?: boolean
}): React.JSX.Element {
  const { selection, editor, brush } = draft
  const areaError = area ? areaVolumeError(area.region) : ''
  const canOpenArea = area && !areaError && !editor && !previewOpen
  return (
    <section className="mining-draft" aria-label="Mine draft">
      <header>
        <strong>Mining</strong>
      </header>
      <p>Build a draft of the blocks a turtle may mine. Draft edits only change the preview.</p>
      {onOpenArea && (
        <div className="mining-actions" role="group" aria-label="Use draft region">
          {(['search', 'quarry'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              disabled={!canOpenArea}
              onClick={() => {
                if (canOpenArea) onOpenArea(kind, pinMiningArea(area))
              }}
            >
              {kind === 'search' ? 'Search' : 'Quarry'}
            </button>
          ))}
          <small>
            {previewOpen || editor
              ? 'Finish or discard the open geometry preview before using this region.'
              : areaError ||
                'Search and Quarry use the draft shapes minus Keep blocks. Paint and shape type filters apply only to Mine.'}
          </small>
        </div>
      )}
      <div className="mining-actions" role="group" aria-label="Mining tools">
        <button
          type="button"
          disabled={!viewportActive || !!editor || selection.cuboids.length >= MINE_LIMITS.cubes}
          onClick={onAddCube}
        >
          New cube preview
        </button>
        <button
          type="button"
          aria-pressed={brush === 'paint'}
          disabled={!viewportActive}
          onClick={() => draft.setBrush('paint')}
        >
          Paint blocks
        </button>
        <button
          type="button"
          aria-pressed={brush === 'keep'}
          disabled={!viewportActive}
          onClick={() => draft.setBrush(brush === 'keep' ? 'paint' : 'keep')}
        >
          Keep blocks
        </button>
      </div>
      {viewportActive ? (
        <small>
          {brush === 'eyedropper'
            ? 'Click a visible mapped block to add its type to this cube.'
            : 'Left-drag across visible blocks. Paint over a marked cell again to unmark it.'}
        </small>
      ) : (
        <small>Open the viewport to add a cube or use the brush.</small>
      )}
      {draft.error && <p role="alert">{draft.error}</p>}
      {editor && (
        <CubeEditor
          key={editor.index ?? 'new'}
          cube={editor.cube}
          editing={editor.index !== null}
          blocks={blocks}
          viewportTypes={viewportTypes}
          eyedropper={brush === 'eyedropper'}
          viewportActive={viewportActive}
          onChange={draft.changeCube}
          onEyedropper={() => draft.setBrush(brush === 'eyedropper' ? 'paint' : 'eyedropper')}
          onSave={draft.saveCube}
          onClose={draft.closeEditor}
        />
      )}
      <details open>
        <summary>Cubes ({selection.cuboids.length})</summary>
        {selection.cuboids.length > 0 && (
          <ol className="mining-items">
            {selection.cuboids.map((cube, index) => (
              <li key={index}>
                <strong>Cube {index + 1}</strong> · {formatMinePoint(cube.lower)} through{' '}
                {formatMinePoint(cube.upper)}
                <div>{cube.block_types?.join(', ') ?? 'All permitted blocks'}</div>
                <div className="mining-actions">
                  <button
                    type="button"
                    aria-label={`Edit cube ${index + 1}`}
                    disabled={!!editor}
                    onClick={() => draft.editCube(index)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove cube ${index + 1}`}
                    disabled={!!editor}
                    onClick={() =>
                      draft.setSelection({
                        ...selection,
                        cuboids: selection.cuboids.filter((_, i) => i !== index)
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ol>
        )}
      </details>
      <details>
        <summary>Painted blocks ({selection.painted.length})</summary>
        <ul className="mining-items">
          {selection.painted.map((block) => (
            <li key={minePointKey(block)}>
              {formatMinePoint(block)} · {block.block_type}
            </li>
          ))}
        </ul>
        {!!selection.painted.length && (
          <button type="button" onClick={() => draft.setSelection({ ...selection, painted: [] })}>
            Clear painted blocks
          </button>
        )}
      </details>
      <details>
        <summary>Kept blocks ({selection.keep.length})</summary>
        <ul className="mining-items">
          {selection.keep.map((point) => (
            <li key={minePointKey(point)}>{formatMinePoint(point)}</li>
          ))}
        </ul>
        {!!selection.keep.length && (
          <button type="button" onClick={() => draft.setSelection({ ...selection, keep: [] })}>
            Clear kept blocks
          </button>
        )}
      </details>
      <label className="mining-check">
        <input
          type="checkbox"
          checked={selection.include_unmapped}
          onChange={(event) =>
            draft.setSelection({ ...selection, include_unmapped: event.currentTarget.checked })
          }
        />
        Include unmapped blocks in cubes
      </label>
      <small>
        Kept coordinates override cubes and paint. Access tunnels default off and require a separate
        approval during job review.
      </small>
    </section>
  )
}

function CubeEditor({
  cube,
  editing,
  blocks,
  viewportTypes,
  eyedropper,
  viewportActive,
  onChange,
  onEyedropper,
  onSave,
  onClose
}: {
  cube: MineCuboid
  editing: boolean
  blocks: BlockData[]
  viewportTypes: string[]
  eyedropper: boolean
  viewportActive: boolean
  onChange: (cube: MineCuboid) => void
  onEyedropper: () => void
  onSave: () => void
  onClose: () => void
}): React.JSX.Element {
  const [origin, setOrigin] = useState(cube.lower)
  const [size, setSize] = useState({
    x: cubeSize(cube, 'x'),
    y: cubeSize(cube, 'y'),
    z: cubeSize(cube, 'z')
  })
  const [typeId, setTypeId] = useState('')
  const types = cube.block_types
  const error = cubeBoundsError(cube) || cubePolicyError(cube)
  return (
    <fieldset className="mining-cube-editor">
      <legend>{editing ? 'Edit cube preview' : 'New cube preview'}</legend>
      <div className="mining-axes">
        {MINE_AXES.map((axis) => (
          <label key={`origin-${axis}`}>
            Min {axis.toUpperCase()}
            <input
              type="number"
              value={Number.isFinite(origin[axis]) ? origin[axis] : ''}
              min={MINE_BOUNDS[axis].min}
              max={MINE_BOUNDS[axis].max}
              step={1}
              onChange={(event) => {
                const next = event.currentTarget.valueAsNumber
                const lower = { ...origin, [axis]: next }
                setOrigin(lower)
                onChange({
                  ...cube,
                  lower,
                  upper: { ...cube.upper, [axis]: next + size[axis] - 1 }
                })
              }}
            />
          </label>
        ))}
        {MINE_AXES.map((axis) => (
          <label key={`size-${axis}`}>
            Size {axis.toUpperCase()}
            <input
              type="number"
              value={Number.isFinite(size[axis]) ? size[axis] : ''}
              min={1}
              step={1}
              onChange={(event) => {
                const next = event.currentTarget.valueAsNumber
                setSize({ ...size, [axis]: next })
                onChange({ ...cube, upper: { ...cube.upper, [axis]: origin[axis] + next - 1 } })
              }}
            />
          </label>
        ))}
      </div>
      {!cubeBoundsError(cube) && (
        <small>
          {formatMinePoint(cube.lower)} through {formatMinePoint(cube.upper)}, inclusive
        </small>
      )}
      <label>
        Block policy
        <select
          value={types === null ? 'all' : 'selected'}
          onChange={(event) =>
            onChange({ ...cube, block_types: event.currentTarget.value === 'all' ? null : [] })
          }
        >
          <option value="all">All permitted blocks</option>
          <option value="selected">Selected block types</option>
        </select>
      </label>
      <div className="mining-actions">
        <button
          type="button"
          onClick={() =>
            onChange({ ...cube, block_types: viewportTypes.length ? [...viewportTypes] : null })
          }
        >
          Copy viewport filter
        </button>
        <button
          type="button"
          aria-pressed={eyedropper}
          disabled={!viewportActive}
          onClick={onEyedropper}
        >
          Eyedropper
        </button>
      </div>
      {types !== null && (
        <>
          {!!types.length && <small>Selected types: {types.join(', ')}</small>}
          <BlockTypeFilter
            policy
            blocks={blocks}
            selected={types}
            onChange={(block_types) => onChange({ ...cube, block_types })}
          />
          <label>
            Block ID
            <input
              value={typeId}
              maxLength={100}
              placeholder="namespace:block"
              onChange={(event) => setTypeId(event.currentTarget.value)}
            />
          </label>
          <button
            type="button"
            disabled={!validBlockId(typeId.trim()) || types.includes(typeId.trim())}
            onClick={() => {
              onChange({ ...cube, block_types: [...types, typeId.trim()] })
              setTypeId('')
            }}
          >
            Add block type
          </button>
        </>
      )}
      {error && <small role="status">{error}</small>}
      <div className="mining-actions">
        <button type="button" disabled={!!error} onClick={onSave}>
          {editing ? 'Save cube changes' : 'Add cube to draft'}
        </button>
        <button type="button" onClick={onClose}>
          Discard preview
        </button>
      </div>
    </fieldset>
  )
}
