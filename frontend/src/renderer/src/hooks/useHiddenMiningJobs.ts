import { useMemo, useState } from 'react'

function readHiddenJobs(key: string): number[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]')
    return Array.isArray(value) ? value.filter((id) => Number.isSafeInteger(id) && id > 0) : []
  } catch {
    return []
  }
}

/** Completed jobs stay in server history; this preference only affects the Explorer. */
export function useHiddenMiningJobs(
  accountId: number,
  scope: string
): {
  hidden: ReadonlySet<number>
  hide: (ids: readonly number[]) => void
} {
  const key = `cc-controller.hidden-mining-jobs.v1:${JSON.stringify([
    window.location.origin,
    accountId,
    scope
  ])}`
  const saved = useMemo(() => new Set(readHiddenJobs(key)), [key])
  const [current, setCurrent] = useState<{ key: string; ids: Set<number> }>()
  const hidden = current?.key === key ? current.ids : saved
  const hide = (ids: readonly number[]): void => {
    const next = new Set([...readHiddenJobs(key), ...hidden, ...ids])
    setCurrent({ key, ids: next })
    try {
      window.localStorage.setItem(key, JSON.stringify([...next]))
    } catch {
      // Still hide jobs for this session if browser storage is unavailable.
    }
  }
  return { hidden, hide }
}
