import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'

export type ExplorerFolder = { id: number; name: string; computer_ids?: number[] }
type FolderState = { scope: string; folders: ExplorerFolder[]; loading: boolean; error: string }

export type FolderControls = {
  folders: ExplorerFolder[]
  loading: boolean
  error: string
  reload: () => void
  create: (name: string) => Promise<boolean>
  rename: (id: number, name: string) => Promise<boolean>
  remove: (id: number) => Promise<boolean>
  move: (computerIds: number[], folderId: number | null) => Promise<boolean>
}

function sortedFolders(folders: ExplorerFolder[]): ExplorerFolder[] {
  return [...folders].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id)
}

export function useExplorerFolders(
  worldId: number,
  dimension: string,
  enabled = true
): FolderControls {
  const scope = `${worldId}:${dimension}`
  const currentScope = useRef(scope)
  currentScope.current = scope
  const mounted = useRef(false)
  const sequence = useRef(0)
  const [state, setState] = useState<FolderState>({
    scope,
    folders: [],
    loading: worldId > 0,
    error: ''
  })
  const path = `/explorer/folders?${new URLSearchParams({ world_id: String(worldId), dimension })}`
  const reload = useCallback((): void => {
    if (worldId <= 0 || !enabled) return
    const request = ++sequence.current
    setState((previous) => ({
      scope,
      folders: previous.scope === scope ? previous.folders : [],
      loading: true,
      error: ''
    }))
    void api<ExplorerFolder[]>(path)
      .then((folders) => {
        if (mounted.current && request === sequence.current && scope === currentScope.current)
          setState({ scope, folders: sortedFolders(folders), loading: false, error: '' })
      })
      .catch((error) => {
        if (mounted.current && request === sequence.current && scope === currentScope.current)
          setState((previous) => ({
            ...previous,
            loading: false,
            error: error instanceof Error ? error.message : 'Could not load folders'
          }))
      })
  }, [path, scope, worldId, enabled])
  useEffect(() => {
    const requestSequence = sequence
    mounted.current = true
    reload()
    window.addEventListener('focus', reload)
    window.addEventListener('cc-explorer-folders-refresh', reload)
    return () => {
      mounted.current = false
      requestSequence.current++
      window.removeEventListener('focus', reload)
      window.removeEventListener('cc-explorer-folders-refresh', reload)
    }
  }, [reload])
  const create = async (name: string): Promise<boolean> => {
    if (worldId <= 0 || !enabled) return false
    try {
      const folder = await api<ExplorerFolder>(path, 'POST', { name })
      if (!mounted.current || scope !== currentScope.current) return false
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
      if (!mounted.current || scope !== currentScope.current) return false
      throw error
    }
  }
  const mutate = async (id: number, name?: string): Promise<boolean> => {
    if (worldId <= 0 || !enabled) return false
    const target = `/explorer/folders/${id}?${new URLSearchParams({ world_id: String(worldId), dimension })}`
    try {
      const folder = await api<ExplorerFolder>(
        target,
        name === undefined ? 'DELETE' : 'PATCH',
        name === undefined ? undefined : { name }
      )
      if (!mounted.current || scope !== currentScope.current) return false
      sequence.current++
      setState((previous) => ({
        scope,
        folders: sortedFolders([
          ...(previous.scope === scope ? previous.folders : []).filter((item) => item.id !== id),
          ...(name === undefined ? [] : [folder])
        ]),
        loading: false,
        error: ''
      }))
      reload()
      return true
    } catch (error) {
      if (!mounted.current || scope !== currentScope.current) return false
      throw error
    }
  }
  return {
    folders: state.scope === scope ? state.folders : [],
    loading: worldId > 0 && (state.scope !== scope || state.loading),
    error: state.scope === scope ? state.error : '',
    reload,
    create,
    rename: (id, name) => mutate(id, name),
    remove: (id) => mutate(id),
    move: async (computerIds, folderId) => {
      if (worldId <= 0 || !enabled) return false
      try {
        const folders = await api<ExplorerFolder[]>(`/explorer/folders/move?${new URLSearchParams({world_id:String(worldId),dimension})}`,
          'POST', {computer_ids:computerIds,folder_id:folderId})
        if (!mounted.current || scope !== currentScope.current) return false
        sequence.current++
        setState({scope, folders:sortedFolders(folders), loading:false, error:''})
        reload()
        return true
      } catch (error) {
        if (!mounted.current || scope !== currentScope.current) return false
        throw error
      }
    }
  }
}
