import { useState } from 'react'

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
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <path d="m12 3 9 5v8l-9 5-9-5V8l9-5Z" />
            <path d="m3 8 9 5 9-5M12 13v8" />
          </svg>
        </button>
      ))}
    </div>
  )
}
