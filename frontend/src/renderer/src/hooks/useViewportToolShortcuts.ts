import { useEffect } from 'react'
import type { ViewportTool } from '../lib/chunkSelection'
import { matchesKeybind } from '../lib/keybinds'

export function useViewportToolShortcuts(
  enabled: boolean,
  onChange: (tool: ViewportTool) => void
): void {
  useEffect(() => {
    if (!enabled) return
    const keydown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'
        )
      )
        return
      if (
        (event.target instanceof Element &&
          event.target.closest(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'
          )) ||
        document.activeElement?.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'
        )
      )
        return
      const chunks = matchesKeybind('tool.chunks', event)
      if (!chunks && !matchesKeybind('tool.cursor', event)) return
      event.preventDefault()
      onChange(chunks ? 'chunk-select' : 'cursor')
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [enabled, onChange])
}
