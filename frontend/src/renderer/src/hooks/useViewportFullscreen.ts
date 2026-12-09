import { createContext, useCallback, useEffect, useState } from 'react'
import type { RefObject } from 'react'

// Viewport popovers must stay inside the browser's fullscreen element.
export const FullscreenViewportContext = createContext<HTMLElement | undefined>(undefined)

export function useViewportFullscreen(
  viewport: RefObject<HTMLDivElement | null>,
  active: boolean,
  notify: (message: string) => void
): { element?: HTMLElement; toggle?: () => void; exit: () => Promise<void> } {
  const [element, setElement] = useState<HTMLElement>()
  useEffect(() => {
    const target = viewport.current
    if (!target) return
    const owner = target.ownerDocument
    const sync = (): void => setElement(owner.fullscreenElement === target ? target : undefined)
    sync()
    owner.addEventListener('fullscreenchange', sync)
    return () => owner.removeEventListener('fullscreenchange', sync)
  }, [viewport])

  const exit = useCallback(async (): Promise<void> => {
    const target = viewport.current
    if (!target || target.ownerDocument.fullscreenElement !== target) return
    try {
      await target.ownerDocument.exitFullscreen()
    } catch {
      notify('Could not exit viewport fullscreen.')
    }
  }, [notify, viewport])

  useEffect(() => {
    if (!active && element) void exit()
  }, [active, element, exit])

  const supported =
    typeof document !== 'undefined' &&
    document.fullscreenEnabled &&
    typeof HTMLElement.prototype.requestFullscreen === 'function' &&
    typeof document.exitFullscreen === 'function'
  const toggle = (): void => {
    const target = viewport.current
    if (!target || !active) return
    if (target.ownerDocument.fullscreenElement === target) {
      void exit()
    } else {
      void target
        .requestFullscreen()
        .catch(() => notify('Could not open the viewport in fullscreen.'))
    }
  }
  return { element, toggle: active && (supported || !!element) ? toggle : undefined, exit }
}
