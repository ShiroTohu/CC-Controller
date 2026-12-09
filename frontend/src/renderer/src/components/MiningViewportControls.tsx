import { useContext } from 'react'
import type { ReactNode, Ref } from 'react'
import * as ToggleGroup from '@radix-ui/react-toggle-group'
import {
  IconArchive,
  IconArrowsMove,
  IconBoxMultiple,
  IconBrush,
  IconCubePlus,
  IconDimensions,
  IconLineDashed,
  IconColorPicker,
  IconGridDots,
  IconCheck,
  IconCopy,
  IconCube,
  IconSquare,
  IconTexture
} from '@tabler/icons-react'
import { ExplorerTooltip } from './ExplorerTooltip'
import { ViewportAppearanceContext } from '../hooks/useViewportAppearance'
import type { MiningViewportMode } from '../hooks/useMiningDraft'

export type MiningViewportDisplay = 'shape' | 'blocks'
export type MiningElementMode = 'cube' | 'face'
export type MiningTool = 'extrude' | 'move' | 'scale'

export type ViewportEditControls = {
  mode: MiningViewportMode
  elementMode: MiningElementMode
  onAddCube?: () => void
  hasSelection: boolean
  onMove?: () => void
  onScale?: () => void
  onExtrude?: () => void
  onDuplicate?: () => void
  onChunkSelect?: () => void
  onAddChunks?: () => void
  onClearChunks?: () => void
  chunkActive?: boolean
  chunkCount?: number
  chunkError?: string
  onLoopCut?: () => void
  loopCutActive?: boolean
  loopCutDisabledReason?: string
  onEyedropper?: () => void
  eyedropperActive?: boolean
  status?: string
  onSetDepositPoint?: () => void
  depositPicking?: boolean
}

export type MiningViewportControls = ViewportEditControls & {
  display: MiningViewportDisplay
  onDisplayChange: (display: MiningViewportDisplay) => void
  onElementModeChange: (mode: MiningElementMode) => void
  jobAction?: Ref<HTMLDivElement>
}

export function MiningElementControl({
  elementMode,
  onElementModeChange,
  label = 'Mining element selection',
  disabled
}: Pick<MiningViewportControls, 'elementMode' | 'onElementModeChange'> & {
  label?: string
  disabled?: boolean
}): React.JSX.Element {
  return (
    <ToggleGroup.Root
      className="viewport-appearance-menu"
      aria-label={label}
      disabled={disabled}
      type="single"
      value={elementMode}
      onValueChange={(next) => {
        if (next === 'cube' || next === 'face') onElementModeChange(next)
      }}
    >
      <ToggleGroup.Item
        value="cube"
        aria-label="Cube Select"
        aria-keyshortcuts="1"
        title="Cube Select (1)"
      >
        <IconCube aria-hidden="true" />
      </ToggleGroup.Item>
      <ToggleGroup.Item
        value="face"
        aria-label="Face Select"
        aria-keyshortcuts="2"
        title="Face Select (2)"
      >
        <IconSquare aria-hidden="true" />
      </ToggleGroup.Item>
    </ToggleGroup.Root>
  )
}

export function MiningEditTools({
  controls,
  legacyAddCube,
  label = 'Mining edit tools',
  addCubeUnavailable,
  children
}: {
  controls?: ViewportEditControls
  legacyAddCube?: () => void
  label?: string
  addCubeUnavailable?: string
  children?: ReactNode
}): React.JSX.Element | null {
  const editing = controls?.mode === 'mining'
  if (!editing && !controls?.hasSelection && !legacyAddCube) return null
  const addCube = controls ? controls.onAddCube : legacyAddCube
  return (
    <div className="viewport-mining-tools" role="group" aria-label={label}>
      {(editing || !controls) && (
        <button
          type="button"
          aria-label="Add cube"
          title={addCubeUnavailable || 'Add cube'}
          onClick={addCube}
          disabled={!addCube}
        >
          <IconCubePlus aria-hidden="true" />
        </button>
      )}
      {controls && (
        <>
          <button
            type="button"
            aria-label="Scale"
            aria-keyshortcuts={controls.onScale ? 'S' : undefined}
            title={
              editing && controls.elementMode === 'face'
                ? 'Switch to Cube Select to scale the whole shape'
                : 'Scale shape (S)'
            }
            onClick={controls.onScale}
            disabled={!controls.onScale}
          >
            <IconDimensions aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Move"
            aria-keyshortcuts="G"
            title="Move selection (G)"
            onClick={controls.onMove}
            disabled={!controls.onMove}
          >
            <IconArrowsMove aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Duplicate"
            title="Duplicate shape"
            onClick={controls.onDuplicate}
            disabled={!controls.onDuplicate}
          >
            <IconCopy aria-hidden="true" />
          </button>
        </>
      )}
      {controls && editing && (
        <>
          {controls.onSetDepositPoint && (
            <button
              type="button"
              aria-label="Set deposit point"
              title="Set deposit point"
              style={{ background: '#1767c2', color: 'white' }}
              aria-pressed={!!controls.depositPicking}
              onClick={controls.onSetDepositPoint}
            >
              <IconArchive aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            aria-label="Extrude face"
            aria-keyshortcuts="E"
            title="Extrude face (E)"
            onClick={controls.onExtrude}
            disabled={!controls.onExtrude}
          >
            <IconBoxMultiple aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Loop Cut"
            aria-keyshortcuts="Control+Shift+r"
            aria-pressed={!!controls.loopCutActive}
            title={controls.loopCutDisabledReason ?? 'Loop Cut (Ctrl+Shift+R)'}
            onClick={controls.onLoopCut}
            disabled={!controls.onLoopCut}
          >
            <IconLineDashed aria-hidden="true" />
          </button>
          {controls.onEyedropper && (
            <ExplorerTooltip label="Sample block type into the active shape's filter" side="right">
              <button
                type="button"
                aria-label="Sample block type"
                aria-pressed={!!controls.eyedropperActive}
                onClick={controls.onEyedropper}
              >
                <IconColorPicker aria-hidden="true" />
              </button>
            </ExplorerTooltip>
          )}
          <button
            type="button"
            aria-label="Chunk Select"
            title="Chunk Select — paint chunks to add as shapes"
            aria-pressed={!!controls.chunkActive}
            disabled={!controls.onChunkSelect}
            onClick={controls.onChunkSelect}
          >
            <IconGridDots aria-hidden="true" />
          </button>
        </>
      )}
      {controls?.status && (
        <small className="viewport-mining-status" role="status">
          {controls.status}
        </small>
      )}
      {children}
    </div>
  )
}

export function MiningChunkActions({
  mode,
  chunkActive,
  chunkCount = 0,
  chunkError,
  onAddChunks,
  onClearChunks
}: ViewportEditControls): React.JSX.Element | null {
  if (mode !== 'mining' || (!chunkActive && !chunkCount)) return null
  return (
    <div className="viewport-chunk-actions" role="group" aria-label="Chunk preview actions">
      <button
        type="button"
        className="viewport-chunk-accept"
        aria-label="Add Chunks as Shapes"
        aria-keyshortcuts={chunkActive ? 'Enter' : undefined}
        title={chunkActive ? 'Add Chunks as Shapes (Enter)' : 'Add Chunks as Shapes'}
        disabled={!onAddChunks}
        onClick={onAddChunks}
      >
        <IconCheck aria-hidden="true" />
      </button>
      <button
        type="button"
        className="viewport-chunk-clear"
        aria-label="Clear chunk preview"
        title="Clear chunk preview"
        disabled={!chunkCount || !onClearChunks}
        onClick={onClearChunks}
      >
        <IconBrush aria-hidden="true" />
      </button>
      <small className="viewport-chunk-status" role="status">
        {chunkCount} {chunkCount === 1 ? 'chunk' : 'chunks'} · Preview
        {chunkActive && ' · Drag to toggle · Shift-drag to fill · Enter to add as shapes'}
        {chunkError && (
          <>
            <br />
            {chunkError}
          </>
        )}
      </small>
    </div>
  )
}

export function MiningDisplayControl({
  mode,
  display,
  onDisplayChange
}: MiningViewportControls): React.JSX.Element {
  const appearance = useContext(ViewportAppearanceContext)
  return (
    <div className="viewport-mining-display-row">
      {mode === 'mining' && (
        <ToggleGroup.Root
          className="viewport-appearance-menu viewport-mining-display"
          aria-label="Mining overlay display"
          type="single"
          value={display}
          onValueChange={(value) => {
            if (value === 'shape' || value === 'blocks') onDisplayChange(value)
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <ToggleGroup.Item value="shape">Shape</ToggleGroup.Item>
          <ToggleGroup.Item value="blocks">Blocks</ToggleGroup.Item>
        </ToggleGroup.Root>
      )}
      {appearance && (
        <div className="viewport-appearance-menu">
          <button
            type="button"
            aria-label="Animate mining hatches"
            title="Animate mining hatches"
            aria-pressed={appearance.settings.animateMiningHatches}
            onClick={() =>
              appearance.update({ animateMiningHatches: !appearance.settings.animateMiningHatches })
            }
          >
            <IconTexture size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}
