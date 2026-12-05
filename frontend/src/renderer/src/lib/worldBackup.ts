import { apiURL, getApiServer } from './apiServer.ts'

export const MAX_BACKUP_BYTES = 64 * 1024 * 1024
export type BackupPreview = {
  exists: boolean
  world_id: number | null
  world_name: string
  backup_world_id: number
  dimension: string
  blocks: number
  folders: number
  existing_blocks: number
  existing_folders: number
  existing_folder_assignments?: number
  revision: string | null
  can_create_world: boolean
}
export type BackupResult = {
  world_id: number
  world_name: string
  dimension: string
  blocks: number
  folders: number
  overwritten: boolean
}
type BackupWriter = {
  write: (data: Blob) => Promise<void>
  close: () => Promise<void>
  abort?: () => Promise<void>
}
type SaveHandle = { createWritable: () => Promise<BackupWriter> }
type PickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName: string
    types: { description: string; accept: Record<string, string[]> }[]
  }) => Promise<SaveHandle>
}

export async function chooseBackupFile(filename: string): Promise<SaveHandle | null> {
  const picker = (window as PickerWindow).showSaveFilePicker
  return picker
    ? picker.call(window, {
        suggestedName: filename,
        types: [
          { description: 'CC Controller world backup', accept: { 'application/json': ['.json'] } }
        ]
      })
    : null
}

export async function exportWorldBackup(worldId: number, dimension: string): Promise<Blob> {
  const response = await fetch(
    apiURL(
      `/world-backups/export?${new URLSearchParams({ world_id: String(worldId), dimension })}`
    ),
    { credentials: getApiServer() ? 'include' : 'same-origin' }
  )
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    if (response.status === 401) window.dispatchEvent(new Event('cc-auth-expired'))
    throw new Error(error.error?.message || error.detail || 'Could not save world backup')
  }
  const blob = await response.blob()
  if (blob.size > MAX_BACKUP_BYTES) throw new Error('Backup exceeds the 64 MiB file limit')
  return blob
}

export async function saveWorldBackup(
  blob: Blob,
  filename: string,
  handle: SaveHandle | null
): Promise<void> {
  if (handle) {
    const writer = await handle.createWritable()
    try {
      await writer.write(blob)
      await writer.close()
    } catch (error) {
      try {
        await writer.abort?.()
      } catch {
        /* Preserve the original write error. */
      }
      throw error
    }
    return
  }
  const url = URL.createObjectURL(blob),
    link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10000)
}
