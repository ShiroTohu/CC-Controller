import { Uint8ArrayReader, ZipReader } from '@zip.js/zip.js/index-native.js'
import type { FileEntry } from '@zip.js/zip.js/index-native.js'
import { MAX_RESOURCE_PACK_BYTES } from '../../../shared/resourcePacks'
import { textureAnimation } from './textureAnimation'
import { canonicalTerrainTexture } from './terrainTextures'

const MAX_ENTRIES = 20_000
const MAX_TEXTURES = 2_048
const MAX_TEXTURE_BYTES = 4 * 1024 * 1024
const MAX_TEXTURE_DIMENSION = 1_024
const MAX_STRIP_PIXELS = 4 * 1024 * 1024
const TEXTURE_PATH =
  /^assets\/([a-z0-9_.-]+)\/textures\/blocks?\/([a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*)\.png$/
const CHEST_TEXTURE_PATH =
  /^assets\/(minecraft)\/textures\/(entity\/chest\/(?:(?:normal|trapped)(?:_left|_right)?|ender))\.png$/
const POT_TEXTURE_PATH =
  /^assets\/(minecraft)\/textures\/(entity\/decorated_pot\/decorated_pot_(?:base|side))\.png$/
const BED_TEXTURE_PATH = /^assets\/(minecraft)\/textures\/(entity\/bed\/[a-z_]+)\.png$/
const skyTexturePaths = {
  sun: 'celestial/sun',
  moon: 'celestial/moon/full_moon',
  legacySun: 'sun',
  moonPhases: 'moon_phases'
}
type SkyTextureId = keyof typeof skyTexturePaths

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

function pngDimensions(data: Uint8Array): [number, number] | undefined {
  if (data.length < 33) return
  const header = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(8) !== 13 ||
    header.getUint32(12) !== 0x49484452
  ) {
    return
  }
  return [header.getUint32(16), header.getUint32(20)]
}

/** Keep the archive in memory; entry names are texture IDs, never filesystem paths. */
export async function scanResourcePack(
  zip: ArrayBuffer,
  load: (
    textures: ReadonlyMap<string, FileEntry>,
    sky: ReadonlyMap<SkyTextureId, FileEntry>,
    metadataFor: (texture: FileEntry) => FileEntry | undefined
  ) => Promise<void>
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
    const priorities = new Map<string, number>()
    for (const [name, entry] of entries) {
      if (!name.startsWith(folder) || entry.uncompressedSize > MAX_TEXTURE_BYTES) continue
      const path = name.slice(folder.length)
      const match =
        TEXTURE_PATH.exec(path) ?? CHEST_TEXTURE_PATH.exec(path) ?? POT_TEXTURE_PATH.exec(path) ??
        BED_TEXTURE_PATH.exec(path)
      if (match) {
        const original = `${match[1]}:${match[2]}`
        const canonical = canonicalTerrainTexture(original)
        // Prefer current IDs/folders regardless of ZIP entry order.
        const priority =
          Number(original === canonical) * 2 + Number(name.includes('/textures/block/'))
        if (priority >= (priorities.get(canonical) ?? -1)) {
          textures.set(canonical, entry)
          priorities.set(canonical, priority)
        }
        if (textures.size > MAX_TEXTURES) {
          throw new Error('This resource pack contains more than 2,048 block textures.')
        }
      }
    }
    if (!textures.size) throw new Error('This pack does not contain Java block textures.')
    const sky = new Map<SkyTextureId, FileEntry>()
    for (const id of Object.keys(skyTexturePaths) as SkyTextureId[]) {
      const entry = entries.get(
        `${folder}assets/minecraft/textures/environment/${skyTexturePaths[id]}.png`
      )
      if (entry) sky.set(id, entry)
    }
    await load(textures, sky, (texture) => entries.get(`${texture.filename}.mcmeta`))
  } finally {
    await reader.close()
  }
}

export async function readStaticBlockTexture(
  entry: FileEntry,
  allowStrip = false
): Promise<ImageBitmap | null> {
  const data = await boundedEntry(entry, MAX_TEXTURE_BYTES)
  const [width, height] = pngDimensions(data) ?? [0, 0]
  if (!width || width > MAX_TEXTURE_DIMENSION) return null
  const strip =
    allowStrip && height > width && height % width === 0 && width * height <= MAX_STRIP_PIXELS
  if (height !== width && !strip) return null
  return createImageBitmap(new Blob([data], { type: 'image/png' }), 0, 0, width, width).catch(
    () => null
  )
}

export async function readFluidTexture(
  entry: FileEntry,
  metadata?: FileEntry
): Promise<(NonNullable<ReturnType<typeof textureAnimation>> & { image: ImageBitmap }) | null> {
  if (!metadata) return null
  try {
    const section = JSON.parse(
      new TextDecoder().decode(await boundedEntry(metadata, 64 * 1024))
    )?.animation
    if (!section) return null
    const data = await boundedEntry(entry, MAX_TEXTURE_BYTES)
    const [width, height] = pngDimensions(data) ?? [0, 0]
    if (!width || !height || width > 8192 || height > 8192 || width * height > MAX_STRIP_PIXELS)
      return null
    const animation = textureAnimation(section, width, height)
    if (!animation) return null
    const image = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    return { ...animation, image }
  } catch {
    return null
  }
}

export async function readSkyTexture(
  entry?: FileEntry,
  phases = false
): Promise<ImageBitmap | null> {
  if (!entry) return null
  try {
    const data = await boundedEntry(entry, MAX_TEXTURE_BYTES)
    const [width, height] = pngDimensions(data) ?? [0, 0]
    if (!width || !height || width > MAX_TEXTURE_DIMENSION || height > MAX_TEXTURE_DIMENSION)
      return null
    const tile = phases ? width / 4 : width
    if (!Number.isInteger(tile) || height !== tile * (phases ? 2 : 1)) return null
    // The full moon is the top-left tile in legacy phase sheets.
    return await createImageBitmap(new Blob([data], { type: 'image/png' }), 0, 0, tile, tile)
  } catch {
    // Optional sky art can fall back independently of terrain.
    return null
  }
}
