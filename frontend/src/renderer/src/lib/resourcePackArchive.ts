import { Uint8ArrayReader, ZipReader } from '@zip.js/zip.js/index-native.js'
import type { FileEntry } from '@zip.js/zip.js/index-native.js'
import { MAX_RESOURCE_PACK_BYTES } from '../../../shared/resourcePacks'

const MAX_ENTRIES = 20_000
const MAX_TEXTURES = 2_048
const MAX_TEXTURE_BYTES = 4 * 1024 * 1024
const MAX_TEXTURE_DIMENSION = 1_024
const MAX_STRIP_PIXELS = 4 * 1024 * 1024
const TEXTURE_PATH =
  /^assets\/([a-z0-9_.-]+)\/textures\/block\/([a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*)\.png$/

async function boundedEntry(file: FileEntry, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const size = file.uncompressedSize
  if (!Number.isSafeInteger(size) || size < 0 || size > limit) {
    throw new Error('A resource pack entry exceeds the size limit.')
  }
  const data = new Uint8Array(size)
  let offset = 0
  await file.getData(
    new WritableStream<Uint8Array>({
      write(chunk) {
        if (offset + chunk.length > size) throw new Error('Invalid resource pack entry size.')
        data.set(chunk, offset)
        offset += chunk.length
      }
    }),
    { checkSignature: true, useWebWorkers: false }
  )
  if (offset !== size) throw new Error('Incomplete resource pack entry.')
  return data
}

function pngFrameSize(data: Uint8Array, allowStrip: boolean): number {
  if (data.length < 33) return 0
  const header = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(8) !== 13 ||
    header.getUint32(12) !== 0x49484452
  ) {
    return 0
  }
  const width = header.getUint32(16)
  const height = header.getUint32(20)
  if (!width || width > MAX_TEXTURE_DIMENSION) return 0
  if (height === width) return width
  if (allowStrip && height > width && height % width === 0 && width * height <= MAX_STRIP_PIXELS)
    return width
  return 0
}

/** Keep the archive in memory; entry names are texture IDs, never filesystem paths. */
export async function scanResourcePack(
  zip: ArrayBuffer,
  load: (textures: ReadonlyMap<string, FileEntry>) => Promise<void>
): Promise<void> {
  if (zip.byteLength < 22 || zip.byteLength > MAX_RESOURCE_PACK_BYTES) {
    throw new Error('Choose a Minecraft Java resource pack ZIP up to 64 MB.')
  }
  const reader = new ZipReader(new Uint8ArrayReader(new Uint8Array(zip)))
  try {
    const entries = new Map<string, FileEntry>()
    let count = 0
    for await (const entry of reader.getEntriesGenerator()) {
      if (++count > MAX_ENTRIES) throw new Error('This resource pack contains too many files.')
      if (entry.directory) continue
      const segments = entry.filename.split('/')
      if (segments.some((segment) => !segment || segment === '.' || segment === '..')) continue
      entries.set(entry.filename, entry)
    }
    const metadataFiles = [...entries.keys()].filter((name) => /^[^/]+\/pack\.mcmeta$/.test(name))
    const metadataPath = entries.has('pack.mcmeta') ? 'pack.mcmeta' : metadataFiles[0]
    if (!metadataPath || (metadataPath !== 'pack.mcmeta' && metadataFiles.length !== 1)) {
      throw new Error('This ZIP does not contain a Minecraft Java pack.mcmeta file.')
    }
    const metadata = JSON.parse(
      new TextDecoder().decode(await boundedEntry(entries.get(metadataPath)!, 64 * 1024))
    )
    if (!metadata?.pack || typeof metadata.pack !== 'object' || !('description' in metadata.pack)) {
      throw new Error('This ZIP has invalid Minecraft Java pack metadata.')
    }

    const folder = metadataPath.slice(0, -'pack.mcmeta'.length)
    const textures = new Map<string, FileEntry>()
    for (const [name, entry] of entries) {
      if (!name.startsWith(folder) || entry.uncompressedSize > MAX_TEXTURE_BYTES) continue
      const match = TEXTURE_PATH.exec(name.slice(folder.length))
      if (match) {
        textures.set(`${match[1]}:${match[2]}`, entry)
        if (textures.size > MAX_TEXTURES) {
          throw new Error('This resource pack contains more than 2,048 block textures.')
        }
      }
    }
    if (!textures.size) throw new Error('This pack does not contain Java block textures.')
    await load(textures)
  } finally {
    await reader.close()
  }
}

export async function readStaticBlockTexture(
  entry: FileEntry,
  allowStrip = false
): Promise<ImageBitmap | null> {
  const data = await boundedEntry(entry, MAX_TEXTURE_BYTES)
  const frame = pngFrameSize(data, allowStrip)
  if (!frame) return null
  return createImageBitmap(new Blob([data], { type: 'image/png' }), 0, 0, frame, frame).catch(
    () => null
  )
}
