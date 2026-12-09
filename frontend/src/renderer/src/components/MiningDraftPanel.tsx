import { useEffect, useState } from 'react'
import { IconChevronLeft, IconChevronRight, IconColorPicker } from '@tabler/icons-react'
import { BlockTypeFilter } from './BlockTypeFilter'
import { MiningPanelSection } from './MiningPanelSection'
import type { BlockSource } from '../lib/blockStore'
import type { ScopedMiningDraft } from '../hooks/useMiningDraft'
import {
  draftCubeBoundsError,
  cubePolicyError,
  cubeSize,
  formatMinePoint,
  MINE_AXES,
  MINE_BOUNDS,
  MINE_LIMITS,
  blockTypesError,
  miningDraftUndoConflict,
  minePointKey,
  validBlockId
} from '../lib/mineSelection'
import type { MineCuboid } from '../lib/mineSelection'
import { areaVolumeError, pinMiningArea } from '../lib/miningArea'
import type { PinnedMiningArea } from '../lib/miningArea'
import type { MiningShape } from '../lib/miningGeometry'
import { miningFaceBoundaryEdges } from '../lib/miningGeometry'

export interface MiningBoxEditor {
  id: string
  cube: MineCuboid
  editing: boolean
  change: (cube: MineCuboid) => void
  save: () => void
  close: () => void
}

const shapesPerPage = 8

export function MiningDraftPanel({
  draft,
  blocks,
  viewportTypes,
  viewportActive,
  onAddCube,
  onEditBox,
  onFillHole,
  onRemoveWires,
  onNewDraft,
  boxEditor,
  brushActive,
  onBrush,
  area,
  onOpenArea,
  areaError: geometryAreaError,
  mineError
}: {
  draft: ScopedMiningDraft
  blocks: BlockSource
  viewportTypes: string[]
  viewportActive: boolean
  onAddCube: () => void
  onEditBox: (shape: MiningShape) => void
  onFillHole: (shape: MiningShape) => void
  onRemoveWires: (shape: MiningShape) => void
  onNewDraft: () => void
  boxEditor?: MiningBoxEditor
  brushActive: boolean
  onBrush: ScopedMiningDraft['setBrush']
  area?: PinnedMiningArea
  onOpenArea?: (kind: 'search' | 'quarry', area: PinnedMiningArea) => void
  areaError?: string
  mineError?: string
}): React.JSX.Element {
  const { activeDraft, brush, previewOpen, mode } = draft
  const areaError = area ? areaVolumeError(area.region) : geometryAreaError
  const canOpenArea = area && !areaError && !previewOpen
  const editable = viewportActive && mode === 'mining' && !!activeDraft
  const [requestedPage, setPage] = useState(0)
  const shapeCount = activeDraft?.shapes.length ?? 0
  const selectedIndex =
    activeDraft?.shapes.findIndex(({ id }) => id === draft.editorSelection.shapeId) ?? -1
  useEffect(() => {
    if (selectedIndex >= 0) setPage(Math.floor(selectedIndex / shapesPerPage))
  }, [selectedIndex])
  const lastPage = Math.max(0, Math.ceil(shapeCount / shapesPerPage) - 1)
  const page = Math.min(requestedPage, lastPage)
  const firstShape = page * shapesPerPage
  const pageEnd = Math.min(firstShape + shapesPerPage, shapeCount)
  return (
    <section className="mining-draft" aria-label="Mine draft">
      {mode === 'object' && (
        <button type="button" disabled={!viewportActive} onClick={onNewDraft}>
          New mining job
        </button>
      )}
      {activeDraft && (
        <label key={`${activeDraft.id}:${activeDraft.name}`}>
          Draft name
          <input
            defaultValue={activeDraft.name}
            disabled={!viewportActive}
            maxLength={120}
            onBlur={(event) => {
              draft.renameDraft(activeDraft.id, event.currentTarget.value)
              if (!event.currentTarget.value.trim()) event.currentTarget.value = activeDraft.name
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
          />
        </label>
      )}
      {draft.storageError && <p role="alert">{draft.storageError}</p>}
      {draft.error && <p role="alert">{draft.error}</p>}
      {mineError && <p role="status">{mineError}</p>}
      {onOpenArea && activeDraft && (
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
            {previewOpen
              ? 'Finish or discard the open geometry preview before using this region.'
              : areaError ||
                'Search and Quarry use the draft shapes minus Keep blocks. Paint and shape type filters apply only to Mine.'}
          </small>
        </div>
      )}
      {editable && activeDraft && (
        <>
          <div className="mining-actions" role="group" aria-label="Mining tools">
            <button
              type="button"
              disabled={previewOpen || activeDraft.shapes.length >= MINE_LIMITS.cubes}
              onClick={onAddCube}
            >
              New cube preview
            </button>
            <button
              type="button"
              aria-pressed={brushActive && brush === 'paint'}
              disabled={previewOpen}
              onClick={() => onBrush('paint')}
            >
              Paint blocks
            </button>
            <button
              type="button"
              aria-pressed={brushActive && brush === 'keep'}
              disabled={previewOpen}
              onClick={() => onBrush('keep')}
            >
              Keep blocks
            </button>
            <button
              type="button"
              disabled={!draft.canUndoGeometry || previewOpen}
              onClick={draft.undoGeometry}
            >
              Undo last geometry edit
            </button>
            <button
              type="button"
              disabled={!draft.canRedoGeometry || previewOpen}
              onClick={draft.redoGeometry}
            >
              Redo last geometry edit
            </button>
          </div>
          {!previewOpen && miningDraftUndoConflict(activeDraft) && (
            <small role="status">Undo would broaden a split shape’s newer block filter.</small>
          )}
          {brushActive && (
            <small>
              {brush === 'eyedropper'
                ? 'Click a visible mapped block to sample its type.'
                : 'Left-drag across visible blocks. Paint over a marked cell again to unmark it.'}
            </small>
          )}
          {boxEditor && (
            <CubeEditor
              key={boxEditor.id}
              cube={boxEditor.cube}
              editing={boxEditor.editing}
              blocks={blocks}
              viewportTypes={viewportTypes}
              eyedropper={brush === 'eyedropper'}
              viewportActive={viewportActive}
              onChange={boxEditor.change}
              onEyedropper={() => onBrush('eyedropper')}
              onSave={boxEditor.save}
              onClose={boxEditor.close}
            />
          )}
          <MiningPanelSection
            title={`Shapes (${shapeCount})`}
            defaultOpen={shapeCount <= shapesPerPage}
          >
            {lastPage > 0 && (
              <div className="mining-shape-pager" role="group" aria-label="Shape pages">
                <button
                  type="button"
                  aria-label="Previous shapes"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  <IconChevronLeft size={16} aria-hidden="true" />
                </button>
                <span role="status">
                  {firstShape + 1}–{pageEnd} of {shapeCount}
                </span>
                <button
                  type="button"
                  aria-label="Next shapes"
                  disabled={page === lastPage}
                  onClick={() => setPage(page + 1)}
                >
                  <IconChevronRight size={16} aria-hidden="true" />
                </button>
              </div>
            )}
            {shapeCount > 0 && (
              <ol className="mining-items" start={firstShape + 1}>
                {activeDraft.shapes.slice(firstShape, pageEnd).map((shape, pageIndex) => {
                  const index = firstShape + pageIndex
                  return (
                    <li key={shape.id}>
                      <strong>
                        {shape.geometry.kind === 'box' ? 'Cube' : 'Custom shape'} {index + 1}
                      </strong>
                      {shape.geometry.kind === 'box' && (
                        <>
                          {' '}
                          · {formatMinePoint(shape.geometry.lower)} through{' '}
                          {formatMinePoint(shape.geometry.upper)}
                        </>
                      )}
                      <div>{shape.block_types?.join(', ') ?? 'All permitted blocks'}</div>
                      <div className="mining-actions">
                        <button
                          type="button"
                          aria-label={`Select shape ${index + 1}`}
                          aria-pressed={draft.editorSelection.shapeId === shape.id}
                          disabled={previewOpen}
                          onClick={() => draft.setEditorSelection({ shapeId: shape.id })}
                        >
                          Select
                        </button>
                        {shape.geometry.kind === 'box' && (
                          <button
                            type="button"
                            aria-label={`Edit cube ${index + 1}`}
                            disabled={previewOpen}
                            onClick={() => onEditBox(shape)}
                          >
                            Edit
                          </button>
                        )}
                        {shape.geometry.kind === 'mesh' &&
                          miningFaceBoundaryEdges(shape.geometry).length > 0 && (
                            <button
                              type="button"
                              disabled={previewOpen}
                              onClick={() => onFillHole(shape)}
                            >
                              Fill hole
                            </button>
                          )}
                        {shape.geometry.kind === 'mesh' && !!shape.geometry.wires?.length && (
                          <button
                            type="button"
                            disabled={previewOpen}
                            onClick={() => onRemoveWires(shape)}
                          >
                            Remove loose wires
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`Remove shape ${index + 1}`}
                          disabled={previewOpen}
                          onClick={() => draft.deleteShape(shape.id)}
                        >
                          Remove
                        </button>
                      </div>
                      {shape.geometry.kind === 'mesh' &&
                        draft.editorSelection.shapeId === shape.id &&
                        !previewOpen && (
                          <MeshPolicyEditor
                            key={JSON.stringify(shape.block_types)}
                            shape={shape}
                            blocks={blocks}
                            viewportTypes={viewportTypes}
                            eyedropper={brush === 'eyedropper'}
                            onEyedropper={() => onBrush('eyedropper')}
                            onSave={(types) => draft.setBlockTypes(shape.id, types)}
                          />
                        )}
                    </li>
                  )
                })}
              </ol>
            )}
          </MiningPanelSection>
          <MiningPanelSection title={`Painted blocks (${activeDraft.painted.length})`}>
            <ul className="mining-items">
              {activeDraft.painted.map((block) => (
                <li key={minePointKey(block)}>
                  {formatMinePoint(block)} · {block.block_type}
                </li>
              ))}
            </ul>
            {!!activeDraft.painted.length && (
              <button type="button" disabled={previewOpen} onClick={() => draft.setPainted([])}>
                Clear painted blocks
              </button>
            )}
          </MiningPanelSection>
          <MiningPanelSection title={`Kept blocks (${activeDraft.keep.length})`}>
            <ul className="mining-items">
              {activeDraft.keep.map((point) => (
                <li key={minePointKey(point)}>{formatMinePoint(point)}</li>
              ))}
            </ul>
          </MiningPanelSection>
          <label className="mining-check">
            <input
              type="checkbox"
              checked={activeDraft.include_unmapped}
              disabled={previewOpen}
              onChange={(event) => draft.setIncludeUnmapped(event.currentTarget.checked)}
            />
            Include unmapped blocks in shapes
          </label>
          <small>Kept blocks override shapes and paint.</small>
        </>
      )}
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
  blocks: BlockSource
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
  const boundsError = draftCubeBoundsError(cube)
  const error = boundsError || cubePolicyError(cube)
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
      {!boundsError && (
        <small>
          {formatMinePoint(cube.lower)} through {formatMinePoint(cube.upper)}, inclusive
        </small>
      )}
      <ShapePolicyFields
        types={cube.block_types}
        onChange={(block_types) => onChange({ ...cube, block_types })}
        blocks={blocks}
        viewportTypes={viewportTypes}
        eyedropper={eyedropper}
        viewportActive={viewportActive}
        onEyedropper={onEyedropper}
      />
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

type ShapePolicyInputs = {
  blocks: BlockSource
  viewportTypes: string[]
  eyedropper: boolean
  onEyedropper: () => void
}

function MeshPolicyEditor({
  shape,
  onSave,
  ...fields
}: ShapePolicyInputs & {
  shape: MiningShape
  onSave: (types: string[] | null) => void
}): React.JSX.Element {
  const [types, setTypes] = useState(shape.block_types)
  const error = blockTypesError(types)
  return (
    <fieldset className="mining-cube-editor">
      <legend>Shape block policy</legend>
      <ShapePolicyFields {...fields} types={types} onChange={setTypes} viewportActive />
      {error && <small role="status">{error}</small>}
      <button type="button" disabled={!!error} onClick={() => onSave(types)}>
        Save shape policy
      </button>
    </fieldset>
  )
}

function ShapePolicyFields({
  types,
  onChange,
  blocks,
  viewportTypes,
  eyedropper,
  viewportActive,
  onEyedropper
}: ShapePolicyInputs & {
  types: string[] | null
  onChange: (types: string[] | null) => void
  viewportActive: boolean
}): React.JSX.Element {
  const [typeId, setTypeId] = useState('')
  return (
    <>
      <label>
        Block policy
        <select
          value={types === null ? 'all' : 'selected'}
          onChange={(event) => onChange(event.currentTarget.value === 'all' ? null : [])}
        >
          <option value="all">All permitted blocks</option>
          <option value="selected">Selected block types</option>
        </select>
      </label>
      <div className="mining-actions">
        <button
          type="button"
          onClick={() => onChange(viewportTypes.length ? [...viewportTypes] : null)}
        >
          Copy viewport filter
        </button>
        <button
          type="button"
          aria-label="Eyedropper"
          title="Sample a mapped block type"
          aria-pressed={eyedropper}
          disabled={!viewportActive}
          onClick={onEyedropper}
        >
          <IconColorPicker aria-hidden="true" />
        </button>
      </div>
      {types !== null && (
        <>
          {!!types.length && <small>Selected types: {types.join(', ')}</small>}
          <BlockTypeFilter policy blocks={blocks} selected={types} onChange={onChange} />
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
              onChange([...types, typeId.trim()])
              setTypeId('')
            }}
          >
            Add block type
          </button>
        </>
      )}
    </>
  )
}
