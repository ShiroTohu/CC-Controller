export type PanelSizes = {
  diagnostics: number
  logs: number
  mobileDiagnostics: number
  mobileLogs: number
}

export const PANEL_SIZES_KEY = 'cc-panel-sizes-v1'
export const DEFAULT_PANEL_SIZES: PanelSizes = {
  diagnostics: 310,
  logs: 220,
  mobileDiagnostics: 160,
  mobileLogs: 200
}

export function parsePanelSizes(raw: string | null): PanelSizes {
  try {
    const value = JSON.parse(raw || '{}')
    return Object.fromEntries(
      Object.entries(DEFAULT_PANEL_SIZES).map(([key, fallback]) => [
        key,
        typeof value?.[key] === 'number' && Number.isFinite(value[key]) && value[key] > 0
          ? value[key]
          : fallback
      ])
    ) as PanelSizes
  } catch {
    return { ...DEFAULT_PANEL_SIZES }
  }
}

export function fitPanelSizes(sizes: PanelSizes, width: number, height: number) {
  const mobile = width <= 640
  const clamp = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), Math.max(0, max))
  if (!mobile)
    return {
      mobile,
      diagnostics: clamp(sizes.diagnostics, 200, width - 166),
      logs: clamp(sizes.logs, 90, height - 126)
    }
  const budget = Math.max(0, height - 132)
  let diagnostics = clamp(sizes.mobileDiagnostics, 80, budget)
  let logs = clamp(sizes.mobileLogs, 80, budget)
  if (diagnostics + logs > budget) {
    const scale = budget / (diagnostics + logs)
    diagnostics *= scale
    logs *= scale
  }
  return { mobile, diagnostics, logs }
}
