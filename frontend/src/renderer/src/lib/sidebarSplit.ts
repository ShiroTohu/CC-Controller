export const SIDEBAR_SPLIT_KEY = 'cc-device-explorer-split-v1'
export const DEFAULT_EXPLORER_RATIO = 0.25
export const SIDEBAR_DIVIDER_SIZE = 6

export function parseSidebarSplit(raw: string | null): number {
  try {
    const value = JSON.parse(raw || 'null')
    return typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 1
      ? value
      : DEFAULT_EXPLORER_RATIO
  } catch {
    return DEFAULT_EXPLORER_RATIO
  }
}

export function fitSidebarSplit(ratio: number, height: number) {
  const available = Math.max(0, height - SIDEBAR_DIVIDER_SIZE)
  const minimum = Math.min(48, available * 0.25)
  const maximum = available - Math.min(64, available * 0.25)
  const explorer = Math.max(minimum, Math.min(maximum, available * ratio))
  return { available, minimum, maximum, explorer, diagnostics: available - explorer }
}
