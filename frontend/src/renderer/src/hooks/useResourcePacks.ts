import { useEffect, useSyncExternalStore } from 'react'
import { MAX_RESOURCE_PACK_BYTES } from '../../../shared/resourcePacks'
import type { ResourcePackCatalog, ResourcePackStorage } from '../../../shared/resourcePacks'
import { browserResourcePacks } from '../lib/browserResourcePacks'
import { disposeTerrainAtlas, loadTerrainAtlas } from '../lib/terrainAtlas'
import type { TerrainAtlas } from '../lib/terrainAtlas'

interface ResourcePackState extends ResourcePackCatalog {
  atlas: TerrainAtlas | null
  busy: boolean
  error: string
}

let state: ResourcePackState = { packs: [], activeId: null, atlas: null, busy: true, error: '' }
let initialized = false
const listeners = new Set<() => void>()
const storage = (): ResourcePackStorage => window.api?.resourcePacks ?? browserResourcePacks

function publish(changes: Partial<ResourcePackState>): void {
  const previousAtlas = state.atlas
  state = { ...state, ...changes }
  for (const notify of listeners) notify()
  if (previousAtlas !== state.atlas) disposeTerrainAtlas(previousAtlas)
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify)
  return () => listeners.delete(notify)
}

async function update(operation: () => Promise<void>): Promise<void> {
  publish({ busy: true, error: '' })
  try {
    await operation()
  } catch (error) {
    publish({ error: error instanceof Error ? error.message : 'Could not load resource packs.' })
  } finally {
    publish({ busy: false })
  }
}

function initialize(): void {
  if (initialized) return
  initialized = true
  void update(async () => {
    const { packs, activeId } = await storage().list()
    publish({ packs })
    if (activeId) {
      const atlas = await loadTerrainAtlas(await storage().read(activeId))
      publish({ activeId, atlas })
    }
  })
}

const getState = (): ResourcePackState => state
const getAtlas = (): TerrainAtlas | null => state.atlas

export function useResourcePacks(): ResourcePackState {
  useEffect(initialize, [])
  return useSyncExternalStore(subscribe, getState)
}

export function useResourcePackAtlas(): TerrainAtlas | null {
  useEffect(initialize, [])
  return useSyncExternalStore(subscribe, getAtlas)
}

export async function installResourcePack(file: File): Promise<void> {
  if (state.busy) return
  await update(async () => {
    if (!/\.zip$/i.test(file.name) || file.size > MAX_RESOURCE_PACK_BYTES) {
      throw new Error('Choose a Minecraft Java resource pack ZIP up to 64 MB.')
    }
    const zip = await file.arrayBuffer()
    const atlas = await loadTerrainAtlas(zip)
    const pack = {
      id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, '0')
      ).join(''),
      name: file.name.slice(0, -4).trim().slice(0, 180) || 'Resource pack'
    }
    try {
      await storage().install(pack, zip)
    } catch (error) {
      disposeTerrainAtlas(atlas)
      throw error
    }
    publish({ packs: [...state.packs, pack], activeId: pack.id, atlas })
  })
}

export async function selectResourcePack(id: string | null): Promise<void> {
  if (state.busy || state.activeId === id) return
  await update(async () => {
    const atlas = id ? await loadTerrainAtlas(await storage().read(id)) : null
    try {
      await storage().activate(id)
    } catch (error) {
      disposeTerrainAtlas(atlas)
      throw error
    }
    publish({ activeId: id, atlas })
  })
}

export async function removeResourcePack(id: string): Promise<void> {
  if (state.busy) return
  await update(async () => {
    await storage().remove(id)
    publish({
      packs: state.packs.filter((pack) => pack.id !== id),
      ...(state.activeId === id ? { activeId: null, atlas: null } : {})
    })
  })
}
