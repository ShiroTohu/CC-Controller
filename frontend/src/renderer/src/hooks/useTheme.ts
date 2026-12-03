import { useSyncExternalStore } from 'react'
import { DEFAULT_THEME, getTheme, setTheme, subscribeTheme } from '../lib/theme'

export function useTheme(): { theme: ReturnType<typeof getTheme>; setTheme: typeof setTheme } {
  const theme = useSyncExternalStore(subscribeTheme, getTheme, () => DEFAULT_THEME)
  return { theme, setTheme }
}

/** Read resolved CSS tokens so the WebGL scene and UI share one palette. */
export function useThemeColors(): {
  background: string
  grid: string
  gridSection: string
  accent: string
} {
  useTheme()
  const style = getComputedStyle(document.documentElement)
  return {
    background: style.getPropertyValue('--app-bg').trim(),
    grid: style.getPropertyValue('--border-strong').trim(),
    gridSection: style.getPropertyValue('--muted').trim(),
    accent: style.getPropertyValue('--accent').trim()
  }
}
