import type { ResourcePackCatalog, ResourcePackStorage } from '../../../shared/resourcePacks'

const STORE = 'resource-packs'
const CATALOG = 'catalog'
let database: Promise<IDBDatabase> | undefined

function open(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('cc-controller.resource-packs', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => {
        db.close()
        database = undefined
      }
      resolve(db)
    }
  }).catch((error: unknown) => {
    database = undefined
    throw error
  })
  return database
}

function read<T>(store: IDBObjectStore, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const request = store.get(key)
    request.onsuccess = () => resolve(request.result as T | undefined)
    request.onerror = () => reject(request.error)
  })
}

async function catalog(store: IDBObjectStore): Promise<ResourcePackCatalog> {
  return (await read<ResourcePackCatalog>(store, CATALOG)) ?? { packs: [], activeId: null }
}

async function transact<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => Promise<T>
): Promise<T> {
  const transaction = (await open()).transaction(STORE, mode)
  const committed = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('Local storage was cancelled.'))
  })
  const [result] = await Promise.all([operation(transaction.objectStore(STORE)), committed])
  return result
}

export const browserResourcePacks: ResourcePackStorage = {
  list: () => transact('readonly', catalog),
  read: (id) =>
    transact('readonly', async (store) => {
      const zip = await read<ArrayBuffer>(store, id)
      if (!zip) throw new Error('This resource pack is no longer installed.')
      return zip
    }),
  install: (pack, zip) =>
    transact('readwrite', async (store) => {
      const current = await catalog(store)
      store.add(zip, pack.id)
      store.put({ packs: [...current.packs, pack], activeId: pack.id }, CATALOG)
    }),
  activate: (id) =>
    transact('readwrite', async (store) => {
      const current = await catalog(store)
      if (id !== null && !current.packs.some((pack) => pack.id === id)) {
        throw new Error('This resource pack is no longer installed.')
      }
      store.put({ ...current, activeId: id }, CATALOG)
    }),
  remove: (id) =>
    transact('readwrite', async (store) => {
      const current = await catalog(store)
      store.delete(id)
      store.put(
        {
          packs: current.packs.filter((pack) => pack.id !== id),
          activeId: current.activeId === id ? null : current.activeId
        },
        CATALOG
      )
    })
}
