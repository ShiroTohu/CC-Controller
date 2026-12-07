import { createContext } from 'react'

export function toggleViewportHidden(hidden: number[], ids: number[]): number[] {
  const targets = new Set(ids)
  const show = ids.some((id) => hidden.includes(id))
  return show ? hidden.filter((id) => !targets.has(id)) : [...new Set([...hidden, ...ids])]
}

export const ViewportVisibilityContext = createContext<{
  hiddenIds: number[]
  toggle: (ids: number[]) => void
  hiddenFolderIds?: readonly number[]
  toggleFolder?: (folderId: number, ids: number[]) => void
}>({ hiddenIds: [], toggle: () => {} })
