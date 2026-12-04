import * as ToggleGroup from '@radix-ui/react-toggle-group'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import {
  IconArrowsMove,
  IconBoxMultiple,
  IconCubePlus,
  IconDimensions,
  IconLineDashed,
  IconColorPicker,
  IconGridDots
} from '@tabler/icons-react'
import { ExplorerTooltip } from './ExplorerTooltip'

export type MiningViewportMode = 'object' | 'edit'
export type MiningViewportDisplay = 'shape' | 'blocks'
export type MiningElementMode = 'cube' | 'face'
export type MiningFaceTool = 'extrude' | 'move'

export type MiningViewportControls = {
  mode: MiningViewportMode
  canEnterEdit: boolean
  onModeChange: (mode: MiningViewportMode) => void
  display: MiningViewportDisplay
  onDisplayChange: (display: MiningViewportDisplay) => void
  elementMode: MiningElementMode
  onElementModeChange: (mode: MiningElementMode) => void
  onAddCube?: () => void
  onScale?: () => void
  onFaceTool?: (tool: MiningFaceTool) => void
  onChunkSelect?: () => void
  onClearChunks?: () => void
  chunkActive?: boolean
  chunkCount?: number
  onLoopCut?: () => void
  loopCutActive?: boolean
  loopCutDisabledReason?: string
  onEyedropper?: () => void
  eyedropperActive?: boolean
  status?: string
}

export function MiningModeControl({
  mode,
  canEnterEdit,
  onModeChange,
  elementMode,
  onElementModeChange
}: MiningViewportControls): React.JSX.Element {
  return (
    <div className="viewport-mining-mode-row" role="group" aria-label="Mining selection modes">
      <select
        aria-label="Mining mode"
        value={mode}
        onChange={(event) => onModeChange(event.target.value === 'edit' ? 'edit' : 'object')}
      >
        <option value="object">Object Mode</option>
        <option value="edit" disabled={!canEnterEdit}>
          Edit Mode
        </option>
      </select>
      {mode === 'edit' && (
        <select
          aria-label="Mining element selection"
          title="Choose whether to select whole shapes or faces"
          value={elementMode}
          onChange={(event) => {
            const next = event.target.value
            if (next === 'cube' || next === 'face') onElementModeChange(next)
          }}
        >
          <option value="cube">Cube Select</option>
          <option value="face">Face Select</option>
        </select>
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
  if (controls?.mode !== 'edit' && (controls || !legacyAddCube)) return null
  const addCube = controls ? controls.onAddCube : legacyAddCube
  return (
    <div className="viewport-mining-tools" role="group" aria-label="Mining edit tools">
      <button
        type="button"
        aria-label="Add cube"
        title="Add cube"
        onClick={addCube}
        disabled={!addCube}
      >
        <IconCubePlus aria-hidden="true" />
      </button>
      {controls && (
        <>
          <button
            type="button"
            aria-label="Scale"
            title={
              controls.onScale ? 'Scale — resize the active box' : 'Scale requires an active box'
            }
            onClick={controls.onScale}
            disabled={!controls.onScale}
          >
            <IconDimensions aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Extrude face"
            aria-keyshortcuts="E"
            title="Extrude face (E)"
            onClick={() => controls.onFaceTool?.('extrude')}
            disabled={!controls.onFaceTool}
          >
            <IconBoxMultiple aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Move face"
            aria-keyshortcuts="G"
            title="Move face (G)"
            onClick={() => controls.onFaceTool?.('move')}
            disabled={!controls.onFaceTool}
          >
            <IconArrowsMove aria-hidden="true" />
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
                title="Chunk Select (preview only)"
                aria-pressed={!!controls.chunkActive}
                disabled={!controls.onChunkSelect}
              >
                <IconGridDots aria-hidden="true" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                className="explorer-view-menu"
                aria-label="Chunk preview actions"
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
              only; excluded from mining targets.
              {controls.chunkActive && ' Drag to toggle · Shift-drag to fill'}
            </small>
          )}
          {controls.status && (
            <small className="viewport-mining-status" role="status">
              {controls.status}
            </small>
          )}
        </>
      )}
    </div>
  )
}

export function MiningDisplayControl({
  display,
  onDisplayChange
}: MiningViewportControls): React.JSX.Element {
  return (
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
  )
}
