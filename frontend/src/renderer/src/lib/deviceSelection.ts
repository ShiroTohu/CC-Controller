export type SelectionModifiers = { ctrlKey?: boolean; metaKey?: boolean }

export function selectDeviceIds(
  current: readonly number[],
  id: number,
  modifiers: SelectionModifiers = {}
): number[] {
  if (!modifiers.ctrlKey && !modifiers.metaKey) return [id]
  return current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
}
