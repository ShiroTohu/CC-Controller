export const viewportModes = ['colors', 'textures', 'lighting', 'skybox'] as const
export type ViewportMode = (typeof viewportModes)[number]

export const skyPhases = ['dawn', 'day', 'dusk', 'night'] as const
export type SkyPhase = (typeof skyPhases)[number]
export type SkyColors = Record<SkyPhase, { horizon: string; zenith: string }>
export const skyPreviewHours: Record<SkyPhase, number> = { dawn: 6, day: 12, dusk: 18, night: 0 }

export const defaultSkyColors: SkyColors = {
  dawn: { horizon: '#50627b', zenith: '#374d71' },
  day: { horizon: '#aad1fe', zenith: '#7fabff' },
  dusk: { horizon: '#50627b', zenith: '#374d71' },
  night: { horizon: '#0a0c16', zenith: '#05070c' }
}

export interface ViewportAppearanceSettings {
  mode: ViewportMode
  timeSource: 'live' | 'fixed'
  fixedTime: string
  skyColors: SkyColors
  animateFluids: boolean
  animateMiningHatches: boolean
}

const DEFAULT_TIME = '12:00'
const defaults: ViewportAppearanceSettings = {
  mode: 'textures',
  timeSource: 'live',
  fixedTime: DEFAULT_TIME,
  skyColors: defaultSkyColors,
  animateFluids: true,
  animateMiningHatches: true
}

export function isViewportMode(value: unknown): value is ViewportMode {
  return viewportModes.some((mode) => mode === value)
}

export function isFixedTime(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
}

function isSkyColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}

export function parseViewportAppearance(raw: string | null): ViewportAppearanceSettings {
  try {
    const value = raw ? JSON.parse(raw) : null
    const skyColors = { ...defaultSkyColors }
    for (const phase of skyPhases) {
      const { horizon, zenith } = value?.skyColors?.[phase] ?? {}
      skyColors[phase] = {
        horizon: isSkyColor(horizon) ? horizon.toLowerCase() : defaultSkyColors[phase].horizon,
        zenith: isSkyColor(zenith) ? zenith.toLowerCase() : defaultSkyColors[phase].zenith
      }
    }
    return {
      mode: isViewportMode(value?.mode) ? value.mode : defaults.mode,
      timeSource: value?.timeSource === 'fixed' ? 'fixed' : defaults.timeSource,
      fixedTime: isFixedTime(value?.fixedTime) ? value.fixedTime : DEFAULT_TIME,
      skyColors,
      animateFluids: value?.animateFluids !== false,
      animateMiningHatches: value?.animateMiningHatches !== false
    }
  } catch {
    return defaults
  }
}

export function viewportLightTime(
  settings: ViewportAppearanceSettings,
  liveHours: number | null
): number {
  if (settings.timeSource === 'live') return liveHours ?? 12
  const [hours, minutes] = settings.fixedTime.split(':').map(Number)
  return hours + minutes / 60
}

const skyKeyframes = [
  [4, 'night'],
  [6, 'dawn'],
  [8, 'day'],
  [16, 'day'],
  [18, 'dusk'],
  [20, 'night']
] as const

export function skyColorBlend(hours: number): { from: SkyPhase; to: SkyPhase; weight: number } {
  const next = skyKeyframes.findIndex(([hour]) => hours < hour)
  if (next <= 0) return { from: 'night', to: 'night', weight: 0 }
  const [start, from] = skyKeyframes[next - 1]
  const [end, to] = skyKeyframes[next]
  const progress = (hours - start) / (end - start)
  return { from, to, weight: progress * progress * (3 - 2 * progress) }
}

export function daylightAt(hours: number): {
  sun: [number, number, number]
  daylight: number
  twilight: number
  ambient: number
  directional: number
} {
  const angle = ((hours - 6) * Math.PI) / 12
  const height = Math.sin(angle)
  const amount = Math.max(0, Math.min(1, (height + 0.1) / 0.65))
  const daylight = amount * amount * (3 - 2 * amount)
  return {
    sun: [Math.cos(angle), height, -0.25],
    daylight,
    twilight: Math.max(0, 1 - Math.abs(height) * 5),
    ambient: 0.82 + daylight * 0.12,
    directional: 0.25 + daylight * 0.85
  }
}
