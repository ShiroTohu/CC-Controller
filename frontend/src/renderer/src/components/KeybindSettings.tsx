import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import * as Collapsible from '@radix-ui/react-collapsible'
import { IconChevronDown } from '@tabler/icons-react'
import { useKeybinds } from '../hooks/useKeybinds'
import {
  bindingFromEvent,
  bindingLabel,
  getBinding,
  keybindActions,
  modifierCode,
  resetKeybinds,
  setKeybind
} from '../lib/keybinds'

const fixedBindings = [
  ['Cancel / exit manual control', 'Escape'],
  ['Select / add turtles', 'Left drag / Shift + left drag'],
  ['Toggle / fill chunks', 'Left drag / Shift + click'],
  ['Focus a turtle or block', 'Double-click'],
  ['Orbit / pan / zoom camera', 'Middle drag / Shift + middle drag / Ctrl + middle drag'],
  ['Dolly camera', 'Ctrl + Shift + middle drag'],
  ['Zoom / pan', 'Wheel / Shift + wheel'],
  ['Navigate lists and controls', 'Arrows / Tab / Enter'],
  ['Toggle / extend explorer selection', 'Ctrl or Cmd + click / Shift + click']
]

function KeybindSection({
  title,
  children,
  onCollapse
}: {
  title: string
  children: ReactNode
  onCollapse: () => void
}): React.JSX.Element {
  return (
    <Collapsible.Root
      defaultOpen
      onOpenChange={(open) => {
        if (!open) onCollapse()
      }}
      asChild
    >
      <section className="settings-section keybind-section" aria-label={title}>
        <h3>
          <Collapsible.Trigger>
            {title}
            <IconChevronDown size={16} aria-hidden="true" />
          </Collapsible.Trigger>
        </h3>
        <Collapsible.Content className="settings-section-content">{children}</Collapsible.Content>
      </section>
    </Collapsible.Root>
  )
}

export function KeybindSettings(): React.JSX.Element {
  useKeybinds()
  const [waiting, setWaiting] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)
  const trigger = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (!waiting) return
    let chordKey = false
    let shiftPressed = false
    const finish = (): void => {
      setWaiting(null)
      requestAnimationFrame(() => trigger.current?.focus())
    }
    const assign = (event: KeyboardEvent): void => {
      try {
        setKeybind(waiting, bindingFromEvent(event))
        setError(false)
        setMessage('Keybind saved.')
        finish()
      } catch (reason) {
        setError(true)
        setMessage(reason instanceof Error ? reason.message : 'Could not save keybind.')
      }
    }
    const down = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.repeat || event.isComposing) return
      if (event.code.startsWith('Shift')) shiftPressed = true
      if (event.code === 'Escape') {
        setMessage('Input cancelled.')
        setError(false)
        finish()
        return
      }
      if (!modifierCode(event.code)) {
        chordKey = true
        assign(event)
      }
    }
    const up = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.code.startsWith('Shift') && shiftPressed && !chordKey) assign(event)
      if (event.code.startsWith('Shift')) shiftPressed = false
      if (!event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) chordKey = false
    }
    const cancel = (): void => {
      setWaiting(null)
      setMessage('Input cancelled.')
      setError(false)
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', cancel)
    window.addEventListener('pointerdown', cancel, true)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('pointerdown', cancel, true)
      document.removeEventListener('visibilitychange', cancel)
    }
  }, [waiting])
  return (
    <section className="keybind-settings" aria-label="Keybinds">
      <h2>Keybinds</h2>
      <p>
        Click a binding, then press a key or combination. Escape cancels. Changes are saved in this
        browser. Escape and standard mouse/list navigation remain fixed.
      </p>
      <button
        type="button"
        onClick={() => {
          try {
            resetKeybinds()
            setMessage('Default keybinds restored.')
            setError(false)
          } catch {
            setMessage('Browser storage is unavailable.')
            setError(true)
          }
        }}
      >
        Reset to defaults
      </button>
      {waiting && <p role="status">Waiting for input… Press Escape to cancel.</p>}
      {message && <p role={error ? 'alert' : 'status'}>{message}</p>}
      {[...new Set(keybindActions.map((action) => action.group))].map((group) => (
        <KeybindSection
          key={group}
          title={group}
          onCollapse={() => {
            setWaiting(null)
            setMessage('')
          }}
        >
          <dl>
            {keybindActions
              .filter((action) => action.group === group)
              .map((action) => (
                <div key={action.id}>
                  <dt>{action.name}</dt>
                  <dd>
                    <button
                      type="button"
                      data-keybind={action.id}
                      aria-label={`Change ${action.name} binding`}
                      aria-pressed={waiting === action.id}
                      onClick={(event) => {
                        trigger.current = event.currentTarget
                        setWaiting(action.id)
                        setMessage('')
                        setError(false)
                      }}
                    >
                      {waiting === action.id ? (
                        'Waiting for input…'
                      ) : (
                        <kbd>{bindingLabel(getBinding(action.id))}</kbd>
                      )}
                    </button>
                  </dd>
                </div>
              ))}
          </dl>
        </KeybindSection>
      ))}
      <KeybindSection
        title="Fixed controls"
        onCollapse={() => {
          setWaiting(null)
          setMessage('')
        }}
      >
        <dl>
          {fixedBindings.map(([name, keys]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                <kbd>{keys}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </KeybindSection>
    </section>
  )
}
