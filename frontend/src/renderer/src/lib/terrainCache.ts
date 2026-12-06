import type { TerrainStyle } from './packedTerrain.ts'

export interface CachedSection {
  revision: string
  epoch: string
  data?: Uint16Array
  palette?: readonly TerrainStyle[]
  air?: Uint16Array
}

export interface TerrainCache {
  read(keys: string[]): Promise<(CachedSection | undefined)[]>
  write(sections: ReadonlyMap<string, CachedSection>): Promise<void>
}

const SECTIONS = 'sections'
const METADATA = 'metadata'
const MAX_BYTES = 64 * 1024 * 1024

interface StoredSection extends CachedSection {
  key: [string, string]
  savedAt: number
  bytes: number
}

let database: Promise<IDBDatabase> | undefined

function open(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('cc-controller.terrain', 1)
    let blocked = false
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore(SECTIONS, { keyPath: 'key' }).createIndex('savedAt', 'savedAt')
      db.createObjectStore(METADATA)
    }
    request.onblocked = () => {
      blocked = true
      reject(new Error('Terrain cache is blocked by another tab'))
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      if (blocked) {
        db.close()
        return
      }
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

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function trim(store: IDBObjectStore, bytes: number): Promise<number> {
  if (bytes <= MAX_BYTES) return Promise.resolve(bytes)
  return new Promise((resolve, reject) => {
    const request = store.index('savedAt').openCursor()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor || bytes <= MAX_BYTES) {
        resolve(bytes)
        return
      }
      bytes -= (cursor.value as StoredSection).bytes
      cursor.delete()
      cursor.continue()
    }
  })
}

export function browserTerrainCache(scope: string): TerrainCache {
  return {
    async read(keys) {
      const store = (await open()).transaction(SECTIONS).objectStore(SECTIONS)
      return Promise.all(keys.map((key) => result(store.get([scope, key]))))
    },
    async write(sections) {
      const transaction = (await open()).transaction([SECTIONS, METADATA], 'readwrite')
      const committed = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve()
        transaction.onabort = () =>
          reject(transaction.error ?? new Error('Terrain cache write cancelled'))
      })
      const store = transaction.objectStore(SECTIONS)
      const metadata = transaction.objectStore(METADATA)
      const storeBatch = async (): Promise<void> => {
        let bytes = Number(await result(metadata.get('bytes')) ?? 0)
        const savedAt = Date.now()
        for (const [section, data] of sections) {
          const key: StoredSection['key'] = [scope, section]
          const size =
            (data.data?.byteLength ?? 0) +
            (data.air?.byteLength ?? 0) +
            2 * (JSON.stringify(data.palette ?? []).length + scope.length + section.length) +
            256
          if (size > MAX_BYTES) continue
          const previous = (await result(store.get(key))) as StoredSection | undefined
          bytes += size - (previous?.bytes ?? 0)
          store.put({ ...data, key, bytes: size, savedAt } satisfies StoredSection)
        }
        metadata.put(await trim(store, bytes), 'bytes')
      }
      await Promise.all([
        storeBatch().catch((error: unknown) => {
          try {
            transaction.abort()
          } catch {
            // IndexedDB may already have aborted the transaction.
          }
          throw error
        }),
        committed
      ])
    }
  }
}
