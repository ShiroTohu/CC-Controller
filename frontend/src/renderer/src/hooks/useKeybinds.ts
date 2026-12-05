import { useSyncExternalStore } from 'react'
import { getKeybinds, subscribeKeybinds } from '../lib/keybinds'
import type { KeybindOverrides } from '../lib/keybinds'

export function useKeybinds(): KeybindOverrides {
  return useSyncExternalStore(subscribeKeybinds, getKeybinds, getKeybinds)
}
