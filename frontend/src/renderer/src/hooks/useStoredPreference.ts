import { useCallback, useMemo, useRef, useState } from 'react'

/** Read synchronously on scope changes; persist both Hide and Show, not just additions.
 * The ref also keeps consecutive updates in one event from losing each other.
 */
export function useStoredPreference<T>(
  key: string,
  parse: (raw: string | null) => T,
  serialize: (value: T) => string = JSON.stringify
): [T, (update: (value: T) => T) => void] {
  const saved = useMemo(() => {
    try {
      return parse(window.localStorage.getItem(key))
    } catch {
      return parse(null)
    }
  }, [key, parse])
  const [current, setCurrent] = useState<{ key: string; value: T }>()
  const value = current?.key === key ? current.value : saved
  const latest = useRef({ key, value })
  latest.current = { key, value }
  const update = useCallback(
    (change: (previous: T) => T): void => {
      // Ignore a callback retained by an old world/account's UI.
      if (latest.current.key !== key) return
      const next = change(latest.current.value)
      latest.current = { key, value: next }
      setCurrent({ key, value: next })
      try {
        window.localStorage.setItem(key, serialize(next))
      } catch {
        // Preferences remain usable for this session if storage is blocked/full.
      }
    },
    [key, serialize]
  )
  return [value, update]
}
