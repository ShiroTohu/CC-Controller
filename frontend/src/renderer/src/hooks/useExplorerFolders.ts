import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { controllerOrigin } from '../lib/apiServer'
import type { JobMode } from '../lib/viewportMode'
import { useStoredPreference } from './useStoredPreference'

type SavedJob = { kind: JobMode; id: number }
export type ExplorerDraftItem =
  | { kind: 'mining-draft'; id: string }
  | { kind: 'build-draft'; id: string }
export type ExplorerJobItem = SavedJob | ExplorerDraftItem
export type ExplorerFolderItem = { kind: 'device'; id: number } | ExplorerJobItem
export type ExplorerFolder = {
  id: number
  name: string
  computer_ids?: number[]
  jobs?: SavedJob[]
}
type FolderState = { scope: string; folders: ExplorerFolder[]; loading: boolean; error: string }

export type FolderControls = {
  folders: ExplorerFolder[]
  draftFolderIds: Readonly<Record<string, number>>
  loading: boolean
  error: string
  reload: () => void
  create: (name: string) => Promise<boolean>
  rename: (id: number, name: string) => Promise<boolean>
  remove: (id: number) => Promise<boolean>
  move: (items: ExplorerFolderItem[], folderId: number | null) => Promise<boolean>
}

export const folderItemKey = ({ kind, id }: ExplorerFolderItem): string => `${kind}:${id}`

function parseDraftFolders(raw: string | null): Record<string, number> {
  const value: unknown = JSON.parse(raw ?? '{}')
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([key, id]) =>
    /^(mining|build)-draft:/.test(key) && Number.isSafeInteger(id) && id > 0
  ))
}

function sortedFolders(folders: ExplorerFolder[]): ExplorerFolder[] {
  return [...folders].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id)
}

export function useExplorerFolders(
  worldId: number,
  dimension: string,
  { ownerId, enabled = true, draftKeys }: {
    ownerId?: number
    enabled?: boolean
    draftKeys?: ReadonlySet<string>
  } = {}
): FolderControls {
  const scope = JSON.stringify([controllerOrigin(), ownerId, worldId, dimension])
  const [draftFolderIds, updateDraftFolders] = useStoredPreference(
    `cc-controller.explorer-draft-folders.v1:${scope}`,
    parseDraftFolders
  )
  const currentScope = useRef(scope)
  currentScope.current = scope
  const controller = useRef<AbortController>(null)
  const sequence = useRef(0)
  const [state, setState] = useState<FolderState>({
    scope,
    folders: [],
    loading: worldId > 0,
    error: ''
  })
  const query = new URLSearchParams({ world_id: String(worldId), dimension }).toString()
  const path = `/explorer/folders?${query}`
  const reload = useCallback((): void => {
    const signal = controller.current?.signal
    if (worldId <= 0 || !enabled || !signal || signal.aborted) return
    const request = ++sequence.current
    setState((previous) => ({
      scope,
      folders: previous.scope === scope ? previous.folders : [],
      loading: true,
      error: ''
    }))
    void api<ExplorerFolder[]>(path, 'GET', undefined, undefined, signal)
      .then((folders) => {
        if (!signal.aborted && request === sequence.current && scope === currentScope.current)
          setState({ scope, folders: sortedFolders(folders), loading: false, error: '' })
      })
      .catch((error) => {
        if (!signal.aborted && request === sequence.current && scope === currentScope.current)
          setState((previous) => ({
            ...previous,
            loading: false,
            error: error instanceof Error ? error.message : 'Could not load folders'
          }))
      })
  }, [path, scope, worldId, enabled])
  useEffect(() => {
    const lease = new AbortController()
    controller.current = lease
    reload()
    window.addEventListener('focus', reload)
    window.addEventListener('cc-explorer-folders-refresh', reload)
    return () => {
      lease.abort()
      window.removeEventListener('focus', reload)
      window.removeEventListener('cc-explorer-folders-refresh', reload)
    }
  }, [reload])
  useEffect(() => {
    if (!draftKeys || !enabled || state.scope !== scope || state.loading || state.error) return
    const folderIds = new Set(state.folders.map(({ id }) => id))
    const placed = ([key, id]: [string, number]): boolean => draftKeys.has(key) && folderIds.has(id)
    if (Object.entries(draftFolderIds).some((entry) => !placed(entry)))
      updateDraftFolders((current) => Object.fromEntries(Object.entries(current).filter(placed)))
  }, [draftKeys, draftFolderIds, enabled, scope, state, updateDraftFolders])

  const active = (signal: AbortSignal): boolean =>
    !signal.aborted && scope === currentScope.current

  const create = async (name: string): Promise<boolean> => {
    const signal = controller.current?.signal
    if (worldId <= 0 || !enabled || !signal || !active(signal)) return false
    try {
      const folder = await api<ExplorerFolder>(path, 'POST', { name }, undefined, signal)
      if (!active(signal)) return false
      setState((previous) => ({
        scope,
        folders: sortedFolders([
          ...(previous.scope === scope ? previous.folders : []).filter(
            (item) => item.id !== folder.id
          ),
          folder
        ]),
        loading: false,
        error: ''
      }))
      reload() // Discard older reads and fetch authoritative, account-synced contents.
      return true
    } catch (error) {
      if (!active(signal)) return false
      throw error
    }
  }
  const mutate = async (id: number, name?: string): Promise<boolean> => {
    const signal = controller.current?.signal
    if (worldId <= 0 || !enabled || !signal || !active(signal)) return false
    const target = `/explorer/folders/${id}?${query}`
    try {
      const folder = await api<ExplorerFolder>(
        target,
        name === undefined ? 'DELETE' : 'PATCH',
        name === undefined ? undefined : { name },
        undefined,
        signal
      )
      if (!active(signal)) return false
      setState((previous) => ({
        scope,
        folders: sortedFolders([
          ...(previous.scope === scope ? previous.folders : []).filter((item) => item.id !== id),
          ...(name === undefined ? [] : [folder])
        ]),
        loading: false,
        error: ''
      }))
      if (name === undefined) {
        updateDraftFolders((current) =>
          Object.fromEntries(Object.entries(current).filter(([, folderId]) => folderId !== id))
        )
      }
      reload()
      return true
    } catch (error) {
      if (!active(signal)) return false
      throw error
    }
  }
  return {
    folders: state.scope === scope ? state.folders : [],
    draftFolderIds,
    loading: worldId > 0 && (state.scope !== scope || state.loading),
    error: state.scope === scope ? state.error : '',
    reload,
    create,
    rename: (id, name) => mutate(id, name),
    remove: (id) => mutate(id),
    move: async (items, folderId) => {
      const signal = controller.current?.signal
      if (worldId <= 0 || !enabled || !items.length || !signal || !active(signal)) return false
      const computerIds: number[] = []
      const jobs: SavedJob[] = []
      const drafts: string[] = []
      for (const item of items) {
        if (item.kind === 'device') computerIds.push(item.id)
        else if (item.kind === 'mining-draft' || item.kind === 'build-draft') drafts.push(folderItemKey(item))
        else jobs.push(item)
      }
      try {
        if (computerIds.length || jobs.length) {
          const folders = await api<ExplorerFolder[]>(`/explorer/folders/move?${query}`, 'POST', {
            computer_ids: computerIds,
            ...(jobs.length ? { jobs } : {}),
            folder_id: folderId
          }, undefined, signal)
          if (!active(signal)) return false
          setState({ scope, folders: sortedFolders(folders), loading: false, error: '' })
          reload()
        }
        if (drafts.length) {
          updateDraftFolders((current) => {
            const next = { ...current }
            for (const key of drafts) {
              if (folderId === null) delete next[key]
              else next[key] = folderId
            }
            return next
          })
        }
        return true
      } catch (error) {
        if (!active(signal)) return false
        throw error
      }
    }
  }
}
