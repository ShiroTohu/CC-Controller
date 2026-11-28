export const THEMES = [
  { id: 'kanagawa-dragon', name: 'Kanagawa Dragon' },
  { id: 'kanagawa-wave', name: 'Kanagawa Wave' },
  { id: 'kanagawa-lotus', name: 'Kanagawa Lotus' }
] as const
export type ThemeId = (typeof THEMES)[number]['id']
export const DEFAULT_THEME: ThemeId = 'kanagawa-dragon'
export const THEME_STORAGE_KEY = 'cc-theme-v1'

export function validTheme(value: unknown): ThemeId {
  return THEMES.some((theme) => theme.id === value) ? (value as ThemeId) : DEFAULT_THEME
}

let current: ThemeId = DEFAULT_THEME
const listeners = new Set<() => void>()

function applyTheme(theme: ThemeId): void {
  current = theme
  document.documentElement.dataset.theme = theme
  for (const listener of listeners) listener()
}

export function initializeTheme(): void {
  let theme: ThemeId = DEFAULT_THEME
  try {
    theme = validTheme(localStorage.getItem(THEME_STORAGE_KEY))
  } catch {
    /* Storage may be blocked. */
  }
  applyTheme(theme)
}

export function setTheme(theme: ThemeId): void {
  const next = validTheme(theme)
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next)
  } catch {
    /* The current tab still works. */
  }
  applyTheme(next)
}

function storageChanged(event: StorageEvent): void {
  if (event.key !== THEME_STORAGE_KEY && event.key !== null) return
  if (event.storageArea !== null) {
    try {
      if (event.storageArea !== localStorage) return
    } catch {
      return
    }
  }
  applyTheme(validTheme(event.newValue))
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) window.addEventListener('storage', storageChanged)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) window.removeEventListener('storage', storageChanged)
  }
}
export const getTheme = (): ThemeId => current

// Also initializes isolated browser fixtures; no DOM side effects in Node tests.
if (typeof document !== 'undefined') initializeTheme()
