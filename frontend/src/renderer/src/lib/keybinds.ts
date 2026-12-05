export type KeyBinding = {
  code: string
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
}
type KeyEvent = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'> & {
  key?: string
}
const bind = (code: string, ctrl = false): KeyBinding => ({
  code,
  ctrl,
  alt: false,
  shift: false,
  meta: false
})
export const keybindActions = [
  {
    id: 'workspace.previous',
    name: 'Previous workspace',
    group: 'Workspace',
    context: 'global',
    default: bind('PageUp', true)
  },
  {
    id: 'workspace.next',
    name: 'Next workspace',
    group: 'Workspace',
    context: 'global',
    default: bind('PageDown', true)
  },
  {
    id: 'tool.cursor',
    name: 'Regular cursor',
    group: 'Viewport tools',
    context: 'viewport',
    default: bind('KeyB')
  },
  {
    id: 'tool.chunks',
    name: 'Chunk selector',
    group: 'Viewport tools',
    context: 'viewport',
    default: bind('KeyC')
  },
  ...[
    ['front', 'Front view', 'Numpad1'],
    ['right', 'Right view', 'Numpad3'],
    ['top', 'Top view', 'Numpad7'],
    ['back', 'Back view', 'Numpad1'],
    ['left', 'Left view', 'Numpad3'],
    ['bottom', 'Bottom view', 'Numpad7']
  ].map(([id, name, code], index) => ({
    id: `camera.${id}`,
    name,
    group: 'Camera navigation',
    context: 'viewport',
    default: bind(code, index >= 3)
  })),
  ...[
    ['orbitLeft', 'Orbit left', 'Numpad4'],
    ['orbitRight', 'Orbit right', 'Numpad6'],
    ['orbitUp', 'Orbit up', 'Numpad8'],
    ['orbitDown', 'Orbit down', 'Numpad2'],
    ['panLeft', 'Pan left', 'Numpad4'],
    ['panRight', 'Pan right', 'Numpad6'],
    ['panUp', 'Pan up', 'Numpad8'],
    ['panDown', 'Pan down', 'Numpad2']
  ].map(([id, name, code], index) => ({
    id: `camera.${id}`,
    name,
    group: 'Camera navigation',
    context: 'viewport',
    default: bind(code, index >= 4)
  })),
  ...[
    ['projection', 'Toggle perspective / orthographic', 'Numpad5'],
    ['opposite', 'Opposite view', 'Numpad9'],
    ['zoomIn', 'Zoom in', 'NumpadAdd'],
    ['zoomOut', 'Zoom out', 'NumpadSubtract'],
    ['frameAll', 'Frame the world', 'Home'],
    ['frameSelected', 'Frame selection', 'NumpadDecimal']
  ].map(([id, name, code]) => ({
    id: `camera.${id}`,
    name,
    group: 'Camera navigation',
    context: 'viewport',
    default: bind(code)
  })),
  ...[
    ['forward', 'Move forward', 'KeyW'],
    ['back', 'Move backward', 'KeyS'],
    ['turnLeft', 'Turn left', 'KeyA'],
    ['turnRight', 'Turn right', 'KeyD'],
    ['up', 'Move up', 'Space'],
    ['down', 'Move down', 'Shift']
  ].map(([id, name, code]) => ({
    id: `manual.${id}`,
    name,
    group: 'Manual turtle control',
    context: 'manual',
    default: bind(code)
  })),
  {
    id: 'explorer.rename',
    name: 'Rename folder',
    group: 'Explorer',
    context: 'viewport',
    default: bind('F2')
  },
  {
    id: 'explorer.context',
    name: 'Folder context menu',
    group: 'Explorer',
    context: 'viewport',
    default: { ...bind('F10'), shift: true }
  }
]
export type KeybindId = string
export type KeybindOverrides = Record<string, KeyBinding>
export const KEYBINDS_STORAGE_KEY = 'cc-controller.keybinds.v1'
const validCode =
  /^(Key[A-Z]|Digit[0-9]|Numpad([0-9]|Add|Subtract|Multiply|Divide|Decimal|Enter)|F([1-9]|1[0-9]|2[0-4])|Arrow(Up|Down|Left|Right)|PageUp|PageDown|Home|End|Insert|Delete|Backspace|Space|Enter|Tab|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Shift)$/
export const modifierCode = (code: string): boolean =>
  /^(Shift|Control|Alt|Meta)(Left|Right)$/.test(code)
export function bindingFromEvent(event: KeyEvent): KeyBinding {
  const physical =
    event.code ||
    (event.key === ' '
      ? 'Space'
      : /^[a-z]$/i.test(event.key || '')
        ? `Key${event.key!.toUpperCase()}`
        : event.key || '')
  const code = physical.startsWith('Shift') ? 'Shift' : physical
  return {
    code,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: code === 'Shift' ? false : event.shiftKey,
    meta: event.metaKey
  }
}
export function sameBinding(a: KeyBinding, b: KeyBinding): boolean {
  return (
    a.code === b.code &&
    a.ctrl === b.ctrl &&
    a.alt === b.alt &&
    a.shift === b.shift &&
    a.meta === b.meta
  )
}
export function bindingLabel(binding: KeyBinding): string {
  const code = binding.code
    .replace(/^Key/, '')
    .replace(/^Digit/, '')
    .replace(/^Numpad/, 'Numpad ')
    .replace('PageUp', 'Page Up')
    .replace('PageDown', 'Page Down')
    .replace('Backquote', '`')
    .replace('Decimal', '.')
    .replace('Add', '+')
    .replace('Subtract', '−')
  return [
    binding.ctrl && 'Ctrl',
    binding.alt && 'Alt',
    binding.shift && 'Shift',
    binding.meta && 'Meta',
    code
  ]
    .filter(Boolean)
    .join(' + ')
}
export function bindingError(
  id: string,
  binding: KeyBinding,
  overrides: KeybindOverrides
): string | null {
  const action = keybindActions.find((row) => row.id === id)
  if (
    !action ||
    !validCode.test(binding.code) ||
    ['ctrl', 'alt', 'shift', 'meta'].some(
      (key) => typeof binding[key as keyof KeyBinding] !== 'boolean'
    )
  )
    return 'Unsupported keyboard input.'
  if (
    binding.code === 'Tab' ||
    binding.code === 'Escape' ||
    binding.code === 'Enter' ||
    binding.code.startsWith('Arrow')
  )
    return 'Tab, Enter, arrows and Escape are reserved for navigation and cancellation.'
  if (
    binding.code === 'Shift' &&
    (action.context !== 'manual' || binding.ctrl || binding.alt || binding.meta)
  )
    return 'Use a non-modifier key, or a key with modifiers.'
  if (binding.code === 'Space' && action.context !== 'manual')
    return 'Space is reserved for activating buttons outside manual control.'
  // Avoid overriding common browser, operating-system and editor commands.
  if (
    binding.meta ||
    (binding.alt && (binding.ctrl || /^F[0-9]/.test(binding.code))) ||
    ((binding.ctrl || binding.meta) &&
      [
        'KeyW',
        'KeyT',
        'KeyN',
        'KeyR',
        'KeyL',
        'KeyQ',
        'KeyC',
        'KeyV',
        'KeyX',
        'KeyZ',
        'KeyS',
        'KeyP',
        'KeyF',
        'KeyA'
      ].includes(binding.code)) ||
    binding.code === 'F5' ||
    binding.code === 'F11' ||
    binding.code === 'F12'
  )
    return 'That shortcut is reserved by the browser or editor. Choose another.'
  const conflict = keybindActions.find(
    (row) =>
      row.id !== id &&
      (row.context === action.context || row.context === 'global' || action.context === 'global') &&
      sameBinding(overrides[row.id] ?? row.default, binding)
  )
  return conflict ? `Already used by “${conflict.name}”.` : null
}
export function parseKeybinds(raw: string | null): KeybindOverrides {
  try {
    const input = JSON.parse(raw || '{}')
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
    const result: KeybindOverrides = {}
    // Validate against the complete candidate first, so swaps restore consistently.
    const candidate: KeybindOverrides = {}
    for (const action of keybindActions) {
      const value = input[action.id]
      if (
        value &&
        typeof value.code === 'string' &&
        validCode.test(value.code) &&
        ['ctrl', 'alt', 'shift', 'meta'].every((key) => typeof value[key] === 'boolean')
      )
        candidate[action.id] = {
          code: value.code,
          ctrl: value.ctrl,
          alt: value.alt,
          shift: value.shift,
          meta: value.meta
        }
    }
    for (const action of keybindActions)
      if (candidate[action.id] && !bindingError(action.id, candidate[action.id], candidate))
        result[action.id] = candidate[action.id]
    // Invalid entries must not expose a conflicting default through fallback.
    for (let pass = 0; pass < keybindActions.length; pass++) {
      let changed = false
      for (const action of keybindActions)
        if (result[action.id] && bindingError(action.id, result[action.id], result)) {
          delete result[action.id]
          changed = true
        }
      if (!changed) break
    }
    return result
  } catch {
    return {}
  }
}

let current: KeybindOverrides | undefined
const listeners = new Set<() => void>()
export function getKeybinds(): KeybindOverrides {
  if (!current) {
    try {
      current = parseKeybinds(window.localStorage.getItem(KEYBINDS_STORAGE_KEY))
    } catch {
      current = {}
    }
  }
  return current
}
export function getBinding(id: string): KeyBinding {
  const action = keybindActions.find((row) => row.id === id)
  if (!action) throw new Error('Unknown keyboard action')
  return getKeybinds()[id] ?? action.default
}
export function matchesKeybind(id: string, event: KeyEvent): boolean {
  return sameBinding(getBinding(id), bindingFromEvent(event))
}
export function setKeybind(id: string, binding: KeyBinding): void {
  const error = bindingError(id, binding, getKeybinds())
  if (error) throw new Error(error)
  const next = { ...getKeybinds(), [id]: binding }
  window.localStorage.setItem(KEYBINDS_STORAGE_KEY, JSON.stringify(next))
  current = next
  listeners.forEach((listener) => listener())
}
export function resetKeybinds(): void {
  window.localStorage.removeItem(KEYBINDS_STORAGE_KEY)
  current = {}
  listeners.forEach((listener) => listener())
}
export function subscribeKeybinds(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
