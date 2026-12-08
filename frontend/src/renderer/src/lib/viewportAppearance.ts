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

export const defaultLightingEffects = {
  sunMoonLighting: true,
  skyFill: true,
  caveShading: true,
  blockLight: true,
  softShadows: false,
  atmosphericHaze: true,
  horizonGlow: true,
  celestialSprites: true,
  stars: true
}
export type LightingEffects = typeof defaultLightingEffects

export interface ViewportAppearanceSettings {
  mode: ViewportMode
  timeSource: 'live' | 'fixed'
  fixedTime: string
  skyColors: SkyColors
  lightingEffects: LightingEffects
  animateFluids: boolean
  animateLeaves: boolean
  underwaterTint: boolean
  showFps: boolean
  showClouds: boolean
  animateMiningHatches: boolean
  useWebGPU: boolean
}

const DEFAULT_TIME = '12:00'
const defaults: ViewportAppearanceSettings = {
  mode: 'textures',
  timeSource: 'live',
  fixedTime: DEFAULT_TIME,
  skyColors: defaultSkyColors,
  lightingEffects: defaultLightingEffects,
  animateFluids: true,
  animateLeaves: false,
  underwaterTint: true,
  showFps: false,
  showClouds: false,
  animateMiningHatches: true,
  useWebGPU: false
}

export function isViewportMode(value: unknown): value is ViewportMode {
  return viewportModes.some((mode) => mode === value)
}

export function hasTimeOfDayLighting(mode: ViewportMode): boolean {
  return mode === 'lighting' || mode === 'skybox'
}

export function usesViewportShadows(mode: ViewportMode, effects: LightingEffects): boolean {
  return hasTimeOfDayLighting(mode) && effects.sunMoonLighting && effects.softShadows
}

export function atmosphericHazeDensity(viewDistance: number, viewDepth: number): number {
  // Keep local haze, then ease into a lighter (but still visible) overview.
  // The outermost mapped landmark shouldn't change haze over the whole scene.
  const overview = smoothstep(viewDistance * 0.55, viewDistance * 1.2, viewDepth)
  const wideRange = Math.max(viewDistance, 3 * viewDepth)
  return 1.85 / (viewDistance + (wideRange - viewDistance) * overview)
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
    const lightingEffects = { ...defaultLightingEffects }
    for (const key of Object.keys(lightingEffects) as (keyof LightingEffects)[]) {
      const stored = value?.lightingEffects?.[key]
      if (typeof stored === 'boolean') lightingEffects[key] = stored
    }
    return {
      mode: isViewportMode(value?.mode) ? value.mode : defaults.mode,
      timeSource: value?.timeSource === 'fixed' ? 'fixed' : defaults.timeSource,
      fixedTime: isFixedTime(value?.fixedTime) ? value.fixedTime : DEFAULT_TIME,
      skyColors,
      lightingEffects,
      animateFluids: value?.animateFluids !== false,
      animateLeaves: value?.animateLeaves === true,
      underwaterTint: value?.underwaterTint !== false,
      showFps: value?.showFps === true,
      showClouds: value?.showClouds === true,
      animateMiningHatches: value?.animateMiningHatches !== false,
      useWebGPU: value?.useWebGPU === true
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

function smoothstep(start: number, end: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)))
  return t * t * (3 - 2 * t)
}

export function daylightAt(hours: number): {
  sun: [number, number, number]
  daylight: number
  twilight: number
  sunlight: number
  moonlight: number
  starlight: number
} {
  const angle = ((hours - 6) * Math.PI) / 12
  const height = Math.sin(angle)
  return {
    sun: [Math.cos(angle), height, -0.25],
    daylight: smoothstep(-0.28, 0.5, height),
    twilight: 1 - smoothstep(0, 0.38, Math.abs(height)),
    sunlight: smoothstep(0, 0.24, height) * (1.55 + 0.9 * Math.max(0, height)),
    moonlight: smoothstep(0, 0.36, -height) * 0.38,
    starlight: 1 - smoothstep(-0.34, -0.06, height)
  }
}
