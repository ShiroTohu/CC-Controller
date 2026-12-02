import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_RESOURCE_PACK_BYTES, resourcePackChannels } from '../shared/resourcePacks'
import type { ResourcePackCatalog, ResourcePackInfo, ResourcePackStorage } from '../shared/resourcePacks'

const allowedRenderers = new WeakMap<WebContents, string>()

export function allowResourcePackStorage(contents: WebContents, url: string): void {
  allowedRenderers.set(contents, url.split('#')[0])
}

function packFile(directory: string, id: string): string {
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) throw new Error('Invalid resource pack ID.')
  return join(directory, `${id}.zip`)
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

export function createResourcePackStorage(directory: string): ResourcePackStorage {
  const catalogFile = join(directory, 'packs.json')
  const list = async (): Promise<ResourcePackCatalog> => {
    try {
      return JSON.parse(await readFile(catalogFile, 'utf8')) as ResourcePackCatalog
    } catch (error) {
      if (!isMissing(error)) throw error
      return { packs: [], activeId: null }
    }
  }
  const save = async (catalog: ResourcePackCatalog): Promise<void> => {
    await mkdir(directory, { recursive: true })
    const tempFile = `${catalogFile}.tmp`
    await writeFile(tempFile, JSON.stringify(catalog))
    await rename(tempFile, catalogFile)
  }
  return {
    list,
    async read(id) {
      const path = packFile(directory, id)
      if ((await stat(path)).size > MAX_RESOURCE_PACK_BYTES) {
        throw new Error('This resource pack exceeds the 64 MB limit.')
      }
      return Uint8Array.from(await readFile(path)).buffer
    },
    async install(pack: ResourcePackInfo, zip: ArrayBuffer) {
      const path = packFile(directory, pack.id)
      if (typeof pack.name !== 'string' || !pack.name.trim() || pack.name.length > 180) {
        throw new Error('Invalid resource pack name.')
      }
      if (!(zip instanceof ArrayBuffer) || !zip.byteLength || zip.byteLength > MAX_RESOURCE_PACK_BYTES) {
        throw new Error('Resource packs must be ZIP files up to 64 MB.')
      }
      const catalog = await list()
      await mkdir(directory, { recursive: true })
      await writeFile(path, new Uint8Array(zip), { flag: 'wx' })
      try {
        await save({ packs: [...catalog.packs, { id: pack.id, name: pack.name }], activeId: pack.id })
      } catch (error) {
        await rm(path, { force: true })
        throw error
      }
    },
    async activate(id) {
      const catalog = await list()
      if (id !== null && !catalog.packs.some((pack) => pack.id === id)) {
        throw new Error('This resource pack is no longer installed.')
      }
      await save({ ...catalog, activeId: id })
    },
    async remove(id) {
      const path = packFile(directory, id)
      const catalog = await list()
      const removed = `${path}.removed`
      let moved = false
      try {
        await rename(path, removed)
        moved = true
      } catch (error) {
        if (!isMissing(error)) throw error
      }
      try {
        await save({
          packs: catalog.packs.filter((pack) => pack.id !== id),
          activeId: catalog.activeId === id ? null : catalog.activeId
        })
      } catch (error) {
        if (moved) await rename(removed, path)
        throw error
      }
      if (moved) await rm(removed, { force: true }).catch(() => {})
    }
  }
}

export function registerResourcePackStorage(directory: string): void {
  const storage = createResourcePackStorage(directory)
  let pending = Promise.resolve()
  function handle<Args extends unknown[], Result>(
    channel: string,
    action: (...args: Args) => Promise<Result>
  ): void {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: Args) => {
      const frame = event.senderFrame
      if (
        !frame ||
        frame !== event.sender.mainFrame ||
        frame.url.split('#')[0] !== allowedRenderers.get(event.sender)
      ) {
        throw new Error('Resource pack storage is only available to the desktop app.')
      }
      const result = pending.then(() => action(...args))
      pending = result.then(
        () => {},
        () => {}
      )
      return result
    })
  }
  handle(resourcePackChannels.list, storage.list)
  handle(resourcePackChannels.read, storage.read)
  handle(resourcePackChannels.install, storage.install)
  handle(resourcePackChannels.activate, storage.activate)
  handle(resourcePackChannels.remove, storage.remove)
}
