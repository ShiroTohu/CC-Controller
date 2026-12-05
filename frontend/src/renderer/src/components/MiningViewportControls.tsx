import { useContext } from 'react'
import * as ToggleGroup from '@radix-ui/react-toggle-group'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  IconArrowsMove,
  IconBoxMultiple,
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
  onTransform?: (tool: 'move' | 'scale') => void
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
            aria-keyshortcuts="S"
            title="Scale selection (S)"
            onClick={() => controls.onTransform?.('scale')}
            disabled={!controls.onTransform}
          >
            <IconDimensions aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Move"
            aria-keyshortcuts="G"
            title="Move selection (G)"
            onClick={() => controls.onTransform?.('move')}
            disabled={!controls.onTransform}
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
            aria-keyshortcuts="Control+r"
            aria-pressed={!!controls.loopCutActive}
            title={controls.loopCutDisabledReason ?? 'Loop Cut (Ctrl+R)'}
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
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Chunk Select"
                title="Chunk Select — paint chunks to add as shapes"
                aria-pressed={!!controls.chunkActive}
                disabled={!controls.onChunkSelect}
              >
                <IconGridDots aria-hidden="true" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                className="explorer-view-menu"
                aria-label="Chunk selection actions"
                side="right"
              >
                <DropdownMenu.Item
                  className="explorer-view-option"
                  onSelect={controls.onChunkSelect}
                >
                  {controls.chunkActive ? 'Stop selecting chunks' : 'Select chunks'}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="explorer-view-option"
                  disabled={!controls.onAddChunks}
                  onSelect={controls.onAddChunks}
                >
                  Add Chunks as Shapes
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className="explorer-view-option"
                  disabled={!controls.chunkCount}
                  onSelect={controls.onClearChunks}
                >
                  Clear chunk preview
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          {(controls.chunkActive || !!controls.chunkCount) && (
            <small className="viewport-chunk-status" role="status">
              {controls.chunkCount ?? 0} {controls.chunkCount === 1 ? 'chunk' : 'chunks'} · Preview
              {controls.chunkActive &&
                ' · Drag to toggle · Shift-drag to fill · Enter to add as shapes'}
              {controls.chunkError && (
                <>
                  <br />
                  {controls.chunkError}
                </>
              )}
            </small>
          )}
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
