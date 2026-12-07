import { useContext } from 'react'
import * as ToggleGroup from '@radix-ui/react-toggle-group'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  IconArrowsMove,
  IconBoxMultiple,
  IconBrush,
  IconCubePlus,
  IconDimensions,
  IconLineDashed,
  IconColorPicker,
  IconGridDots,
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconCube,
  IconEdit,
  IconSquare,
  IconTexture
} from '@tabler/icons-react'
import { ExplorerTooltip } from './ExplorerTooltip'
import { DropdownSurface } from './DropdownSurface'
import { ViewportAppearanceContext } from '../hooks/useViewportAppearance'
import type { MiningViewportMode } from '../hooks/useMiningDraft'

export type MiningViewportDisplay = 'shape' | 'blocks'
export type MiningElementMode = 'cube' | 'face'
export type MiningTool = 'extrude' | 'move' | 'scale'

export type MiningViewportControls = {
  mode: MiningViewportMode
  canEnterMining: boolean
  onModeChange: (mode: MiningViewportMode) => void
  display: MiningViewportDisplay
  onDisplayChange: (display: MiningViewportDisplay) => void
  elementMode: MiningElementMode
  onElementModeChange: (mode: MiningElementMode) => void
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

export function MiningModeControl({
  mode,
  canEnterMining,
  onModeChange,
  elementMode,
  onElementModeChange
}: MiningViewportControls): React.JSX.Element {
  const ModeIcon = mode === 'mining' ? IconEdit : IconCube
  return (
    <div className="viewport-mining-mode-row" role="group" aria-label="Mining selection modes">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            className="viewport-mining-mode-trigger"
            aria-label="Mining mode"
            data-mode={mode}
          >
            <ModeIcon aria-hidden="true" />
            {mode === 'mining' ? 'Mining Mode' : 'Object Mode'}
            <IconChevronDown aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownSurface
            className="explorer-view-menu viewport-menu-content"
            align="start"
            aria-label="Mining modes"
          >
            <DropdownMenu.RadioGroup
              value={mode}
              onValueChange={(value) => onModeChange(value === 'mining' ? 'mining' : 'object')}
            >
              <DropdownMenu.RadioItem className="explorer-view-option" value="object">
                <IconCube size={18} aria-hidden="true" /> Object Mode
                <DropdownMenu.ItemIndicator>
                  <IconCheck size={16} aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
              <DropdownMenu.RadioItem
                className="explorer-view-option"
                value="mining"
                disabled={!canEnterMining}
              >
                <IconEdit size={18} aria-hidden="true" /> Mining Mode
                <DropdownMenu.ItemIndicator>
                  <IconCheck size={16} aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            </DropdownMenu.RadioGroup>
          </DropdownSurface>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {mode === 'mining' && (
        <ToggleGroup.Root
          className="viewport-appearance-menu"
          aria-label="Mining element selection"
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
      )}
    </div>
  )
}

export function MiningEditTools({
  controls,
  legacyAddCube
}: {
  controls?: MiningViewportControls
  legacyAddCube?: () => void
}): React.JSX.Element | null {
  const editing = controls?.mode === 'mining'
  if (!editing && !controls?.hasSelection && !legacyAddCube) return null
  const addCube = controls ? controls.onAddCube : legacyAddCube
  return (
    <div className="viewport-mining-tools" role="group" aria-label="Mining edit tools">
      {(editing || !controls) && (
        <button
          type="button"
          aria-label="Add cube"
          title="Add cube"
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
              Set deposit point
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
}: MiningViewportControls): React.JSX.Element | null {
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
