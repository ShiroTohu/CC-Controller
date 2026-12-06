import type { BlockData, BlockState } from '../components/BlockData'

export function sameBlockState(a?: BlockState | null, b?: BlockState | null): boolean {
  if (a === b) return true
  const keys = Object.keys(a ?? {})
  return keys.length === Object.keys(b ?? {}).length && keys.every((key) => a?.[key] === b?.[key])
}

export function effectiveBlockState({ state, manual_state }: BlockData): BlockState | undefined {
  return manual_state ? { ...state, ...manual_state } : (state ?? undefined)
}

export function blockForRendering(block: BlockData): BlockData {
  return block.manual_state ? { ...block, state: effectiveBlockState(block) } : block
}

export function blockStateFlag(value: BlockState[string] | undefined): boolean | undefined {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return undefined
}
