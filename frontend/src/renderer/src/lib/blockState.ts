import type { BlockData, BlockState } from '../components/BlockData'

export function sameBlockState(a?: BlockState | null, b?: BlockState | null): boolean {
  if (a === b) return true
  const keys = Object.keys(a ?? {})
  return keys.length === Object.keys(b ?? {}).length && keys.every((key) => a?.[key] === b?.[key])
}

export function effectiveBlockState({
  name,
  state,
  manual_state
}: BlockData): BlockState | undefined {
  if (!manual_state) return state ?? undefined
  const effective = { ...state, ...manual_state }
  if (name.endsWith('_button')) {
    // Older observations may call the same property "pressed". A manual edit
    // must override that observation regardless of which spelling it uses.
    if (manual_state.pressed !== undefined) delete effective.powered
    else if (manual_state.powered !== undefined) delete effective.pressed
  }
  return effective
}

export function blockForRendering(block: BlockData): BlockData {
  return block.manual_state ? { ...block, state: effectiveBlockState(block) } : block
}

export function blockStateFlag(value: BlockState[string] | undefined): boolean | undefined {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return undefined
}
