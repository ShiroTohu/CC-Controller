import { createContext, useCallback, useMemo, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { parseViewportAppearance } from '../lib/viewportAppearance'
import type { SkyPhase, ViewportAppearanceSettings } from '../lib/viewportAppearance'

type SkyPreview = { phase: SkyPhase; position: 'horizon' | 'zenith' }

interface ViewportAppearance {
  settings: ViewportAppearanceSettings
  update: (changes: Partial<ViewportAppearanceSettings>) => void
  lookAtSky?: () => void
  skyPreview: SkyPreview | null
  setSkyPreview: Dispatch<SetStateAction<SkyPreview | null>>
}

export const ViewportAppearanceContext = createContext<ViewportAppearance | null>(null)

export function useViewportAppearance(
  controller: string,
  accountId: number,
  worldId: number
): ViewportAppearance {
  const key = `cc-controller.viewport-appearance.v1:${controller}:${accountId}:${worldId}`
  const saved = useMemo(() => {
    try {
      return parseViewportAppearance(window.localStorage.getItem(key))
    } catch {
      return parseViewportAppearance(null)
    }
  }, [key])
  const [current, setCurrent] = useState<{ key: string; settings: ViewportAppearanceSettings }>()
  const [skyPreview, setSkyPreview] = useState<SkyPreview | null>(null)
  const settings = current?.key === key ? current.settings : saved
  const update = useCallback(
    (changes: Partial<ViewportAppearanceSettings>): void => {
      const next = { ...settings, ...changes }
      setCurrent({ key, settings: next })
      try {
        window.localStorage.setItem(key, JSON.stringify(next))
      } catch {
        // Render the preference for this session when browser storage is unavailable.
      }
    },
    [key, settings]
  )
  return useMemo(
    () => ({ settings, update, skyPreview, setSkyPreview }),
    [settings, update, skyPreview]
  )
}
