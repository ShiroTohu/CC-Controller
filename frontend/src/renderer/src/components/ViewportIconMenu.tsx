import { useState } from 'react'
import { IconCube } from '@tabler/icons-react'

/** Visual slots only: no camera, turtle, or server actions are assigned yet. */
export function ViewportIconMenu(): React.JSX.Element {
  const [focused, setFocused] = useState(0)
  return (
    <div
      className="viewport-icon-menu"
      role="toolbar"
      aria-label="Viewport placeholder tools"
      aria-orientation="vertical"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
        const index = buttons.indexOf(event.target as HTMLButtonElement)
        if (index < 0) return
        const next =
          event.key === 'ArrowDown'
            ? (index + 1) % buttons.length
            : event.key === 'ArrowUp'
              ? (index + buttons.length - 1) % buttons.length
              : event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? buttons.length - 1
                  : null
        if (next === null) return
        event.preventDefault()
        event.stopPropagation()
        buttons[next].focus()
      }}
    >
      {[0, 1, 2].map((index) => (
        <button
          key={index}
          type="button"
          aria-label={`Cube tool ${index + 1} (placeholder)`}
          aria-disabled="true"
          title="Placeholder — no action configured"
          tabIndex={focused === index ? 0 : -1}
          onFocus={() => setFocused(index)}
        >
          <IconCube size={20} stroke={1.5} aria-hidden="true" focusable="false" />
        </button>
      ))}
    </div>
  )
}
