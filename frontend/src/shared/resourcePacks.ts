export const MAX_RESOURCE_PACK_BYTES = 64 * 1024 * 1024

export interface ResourcePackInfo {
  id: string
  name: string
}

export interface ResourcePackCatalog {
  packs: ResourcePackInfo[]
  activeId: string | null
}

export interface ResourcePackStorage {
  list(): Promise<ResourcePackCatalog>
  read(id: string): Promise<ArrayBuffer>
  install(pack: ResourcePackInfo, zip: ArrayBuffer): Promise<void>
  activate(id: string | null): Promise<void>
  remove(id: string): Promise<void>
}

export const resourcePackChannels = {
  list: 'resource-packs:list',
  read: 'resource-packs:read',
  install: 'resource-packs:install',
  activate: 'resource-packs:activate',
  remove: 'resource-packs:remove'
} as const
