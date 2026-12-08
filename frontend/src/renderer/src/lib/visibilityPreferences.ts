export type DraftVisibility = 'all' | ReadonlySet<string>
export interface VisibilityPreferences {
  hiddenIds: number[]
  shownIds: number[]
  hiddenFolders: number[]
  drafts: ReadonlyMap<string, DraftVisibility>
  jobs: Readonly<Record<string, boolean>>
}

export function visibilityStorageKey(
  controller: string,
  accountId: number,
  worldId: number,
  dimension: string
): string {
  return `cc-controller.viewport-visibility.v1:${JSON.stringify([
    controller,
    accountId,
    worldId,
    dimension
  ])}`
}

export function parseHiddenIds(raw: string | null): number[] {
  try {
    const ids: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(ids)
      ? [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))]
      : []
  } catch {
    return []
  }
}

export function parseVisibilityPreferences(raw: string | null): VisibilityPreferences {
  const empty: VisibilityPreferences = {
    hiddenIds: [],
    shownIds: [],
    hiddenFolders: [],
    drafts: new Map(),
    jobs: {}
  }
  try {
    const value = JSON.parse(raw ?? 'null')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return empty
    const drafts = new Map<string, DraftVisibility>()
    if (value.drafts && typeof value.drafts === 'object' && !Array.isArray(value.drafts)) {
      for (const [id, hidden] of Object.entries(value.drafts)) {
        if (hidden === 'all') drafts.set(id, 'all')
        else if (Array.isArray(hidden))
          drafts.set(id, new Set(hidden.filter((shape) => typeof shape === 'string')))
      }
    }
    return {
      hiddenIds: parseHiddenIds(JSON.stringify(value.hiddenIds)),
      shownIds: parseHiddenIds(JSON.stringify(value.shownIds)),
      hiddenFolders: parseHiddenIds(JSON.stringify(value.hiddenFolders)),
      drafts,
      jobs: value.jobs && typeof value.jobs === 'object' && !Array.isArray(value.jobs)
        ? Object.fromEntries(Object.entries(value.jobs).filter(
            (entry): entry is [string, boolean] => typeof entry[1] === 'boolean'
          ))
        : {}
    }
  } catch {
    return empty
  }
}

export function serializeVisibilityPreferences(value: VisibilityPreferences): string {
  return JSON.stringify({
    ...value,
    drafts: Object.fromEntries(
      [...value.drafts].map(([id, hidden]) => [id, hidden === 'all' ? hidden : [...hidden]])
    )
  })
}

/** Explicit per-device Show overrides a hidden folder, including after reopening. */
export function hiddenComputerIds(
  value: VisibilityPreferences,
  folders: readonly { id: number; computer_ids?: number[] }[]
): number[] {
  const hidden = new Set(value.hiddenIds)
  for (const folder of folders)
    if (value.hiddenFolders.includes(folder.id))
      for (const id of folder.computer_ids ?? []) hidden.add(id)
  for (const id of value.shownIds) hidden.delete(id)
  return [...hidden]
}

export function setComputerVisibility(
  value: VisibilityPreferences,
  ids: readonly number[],
  visible: boolean
): VisibilityPreferences {
  const targets = new Set(ids)
  return {
    ...value,
    hiddenIds: visible
      ? value.hiddenIds.filter((id) => !targets.has(id))
      : [...new Set([...value.hiddenIds, ...ids])],
    shownIds: visible
      ? [...new Set([...value.shownIds, ...ids])]
      : value.shownIds.filter((id) => !targets.has(id))
  }
}

export function setFolderVisibility(
  value: VisibilityPreferences,
  folderId: number,
  ids: readonly number[],
  visible: boolean
): VisibilityPreferences {
  return {
    ...setComputerVisibility(value, ids, visible),
    hiddenFolders: visible
      ? value.hiddenFolders.filter((id) => id !== folderId)
      : [...new Set([...value.hiddenFolders, folderId])]
  }
}
