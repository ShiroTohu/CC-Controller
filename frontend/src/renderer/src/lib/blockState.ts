import type { BlockData, BlockState } from '../components/BlockData'

export function sameBlockState(a?: BlockState | null, b?: BlockState | null): boolean {
  if (a === b) return true
  const keys = Object.keys(a ?? {})
  return keys.length === Object.keys(b ?? {}).length && keys.every((key) => a?.[key] === b?.[key])
}

export function effectiveBlockState({
  state,
  manual_state
}: BlockData & { manual_state?: BlockState | null }): BlockState | undefined {
  return manual_state ? { ...state, ...manual_state } : (state ?? undefined)
}

export type BlockWithManualState = BlockData & { manual_state?: BlockState | null }
