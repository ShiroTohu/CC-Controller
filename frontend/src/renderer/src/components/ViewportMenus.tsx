import { useEffect, useRef, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import {
  IconDeviceFloppy,
  IconFileImport,
  IconSettings,
  IconListTree,
  IconCheck,
  IconPalette,
  IconChevronRight,
  IconAxisX,
  IconArrowBackUp,
  IconArrowForwardUp
} from '@tabler/icons-react'
import { api } from '../lib/api'
import {
  chooseBackupFile,
  exportWorldBackup,
  saveWorldBackup,
  MAX_BACKUP_BYTES
} from '../lib/worldBackup'
import type { BackupPreview, BackupResult } from '../lib/worldBackup'
import { THEMES } from '../lib/theme'
import { useTheme } from '../hooks/useTheme'
import { DropdownSurface, DropdownSubSurface } from './DropdownSurface'

export type ViewportMenuProps = {
  accountId?: number
  worldId?: number
  dimension?: string
  onRestoreWorld?: (worldId: number, dimension: string) => Promise<void> | void
  onAccount?: () => void
  accountOpen?: boolean
  compassXYZ?: boolean
  onCompassXYZChange?: (value: boolean) => void
  onFocusExplorer?: () => void
}

export function ViewportMenus({
  accountId,
  worldId = 0,
  dimension = 'minecraft:overworld',
  onRestoreWorld,
  onAccount,
  accountOpen = false,
  compassXYZ = true,
  onCompassXYZChange,
  onFocusExplorer
}: ViewportMenuProps): React.JSX.Element {
  const { theme, setTheme } = useTheme()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<BackupPreview | null>(null)
  const archive = useRef<unknown>(null)
  const input = useRef<HTMLInputElement>(null)
  const fileTrigger = useRef<HTMLButtonElement>(null)
  const settingsOpened = useRef(false)
  const viewMovedFocus = useRef(false)
  const alive = useRef(false)
  const running = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const report = (reason: unknown): void => {
    if (alive.current)
      setError(reason instanceof Error ? reason.message : 'Backup operation failed')
  }
  const finish = (): void => {
    running.current = false
    if (alive.current) setBusy(false)
  }
  const save = async (): Promise<void> => {
    if (running.current || !accountId || worldId <= 0) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      const filename = `cc-world-${worldId}-${dimension.replace(/[^a-z0-9_.-]/gi, '-')}.json`
      // Open the native picker before a network await loses user activation.
      const handle = await chooseBackupFile(filename)
      if (!alive.current) return
      const blob = await exportWorldBackup(worldId, dimension)
      if (alive.current) await saveWorldBackup(blob, filename, handle)
    } catch (reason) {
      if (!(reason instanceof Error && reason.name === 'AbortError')) report(reason)
    } finally {
      finish()
    }
  }
  const read = async (file: File): Promise<void> => {
    if (running.current || !accountId) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('Backup exceeds the 64 MiB file limit')
      let data: unknown
      try {
        data = JSON.parse(await file.text())
      } catch {
        throw new Error('Select a valid JSON world backup')
      }
      if (!alive.current) return
      const result = await api<BackupPreview>('/world-backups/preview', 'POST', { backup: data })
      if (alive.current) {
        archive.current = data
        setPreview(result)
      }
    } catch (reason) {
      report(reason)
    } finally {
      finish()
    }
  }
  const restore = async (asNew = false): Promise<void> => {
    if (running.current || !preview || !archive.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      const result = await api<BackupResult>('/world-backups/import', 'POST', {
        backup: archive.current,
        overwrite: preview.exists && !asNew,
        as_new: asNew,
        expected_revision: preview.revision
      })
      if (!alive.current) return
      archive.current = null
      window.dispatchEvent(new Event('cc-explorer-folders-refresh'))
      try {
        await onRestoreWorld?.(result.world_id, result.dimension)
      } catch {
        report(
          new Error(
            'Import succeeded, but the restored world could not be opened. Reload the page.'
          )
        )
      }
      if (alive.current) setPreview(null)
    } catch (reason) {
      report(reason)
    } finally {
      finish()
    }
  }
  const close = (): void => {
    if (!running.current) {
      archive.current = null
      setPreview(null)
      setError('')
    }
  }
  return (
    <>
      <div className="viewport-menus" aria-label="Viewport menus">
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button type="button" ref={fileTrigger} data-viewport-file-menu>
              File
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownSurface
              className="explorer-view-menu viewport-menu-content"
              aria-label="File"
              align="start"
              sideOffset={4}
              collisionPadding={8}
              onCloseAutoFocus={(event) => {
                if (settingsOpened.current) { event.preventDefault(); settingsOpened.current = false }
              }}
            >
              <DropdownMenu.Item
                className="explorer-view-option"
                title="Save your map data and explorer folders for the current world/dimension"
                disabled={!accountId || worldId <= 0 || busy}
                onSelect={() => {
                  void save()
                }}
              >
                <IconDeviceFloppy size={18} aria-hidden="true" />
                <span>Save As…</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className="explorer-view-option"
                disabled={!accountId || busy}
                onSelect={() => input.current?.click()}
              >
                <IconFileImport size={18} aria-hidden="true" />
                <span>Import…</span>
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="viewport-menu-separator" />
              <DropdownMenu.Item className="explorer-view-option" disabled={!accountId || !onAccount}
                onSelect={() => { settingsOpened.current=true; if (!accountOpen) onAccount?.() }}>
                <IconSettings size={18} aria-hidden="true" /><span>Settings…</span>
              </DropdownMenu.Item>
            </DropdownSurface>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button type="button" data-viewport-edit-menu>
              Edit
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownSurface
              className="explorer-view-menu viewport-menu-content"
              aria-label="Edit"
              align="start"
              sideOffset={4}
              collisionPadding={8}
            >
              <DropdownMenu.Item
                className="explorer-view-option"
                disabled
                title="Undo is not implemented"
              >
                <IconArrowBackUp size={18} aria-hidden="true" />
                <span>Undo</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className="explorer-view-option"
                disabled
                title="Redo is not implemented"
              >
                <IconArrowForwardUp size={18} aria-hidden="true" />
                <span>Redo</span>
              </DropdownMenu.Item>
            </DropdownSurface>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button type="button" data-viewport-view-menu>
              View
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownSurface
              className="explorer-view-menu viewport-menu-content"
              aria-label="View"
              align="start"
              sideOffset={4}
              collisionPadding={8}
              onCloseAutoFocus={(event) => {
                if (viewMovedFocus.current) {
                  event.preventDefault()
                  viewMovedFocus.current = false
                  requestAnimationFrame(() => onFocusExplorer?.())
                }
              }}
            >
              <DropdownMenu.Item
                className="explorer-view-option"
                disabled={!onFocusExplorer}
                onSelect={() => {
                  viewMovedFocus.current = true
                }}
              >
                <IconListTree size={18} aria-hidden="true" />
                <span>Focus explorer</span>
              </DropdownMenu.Item>
              <DropdownMenu.CheckboxItem
                className="explorer-view-option"
                checked={compassXYZ}
                disabled={!onCompassXYZChange}
                onCheckedChange={(value) => onCompassXYZChange?.(value === true)}
              >
                <IconAxisX size={18} aria-hidden="true" />
                <span>XYZ gizmo labels</span>
                <DropdownMenu.ItemIndicator className="dropdown-item-indicator">
                  <IconCheck size={16} aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.CheckboxItem>
              <DropdownMenu.Sub>
                <DropdownMenu.SubTrigger className="explorer-view-option">
                  <IconPalette size={18} aria-hidden="true" />
                  <span>Theme</span>
                  <IconChevronRight size={16} aria-hidden="true" />
                </DropdownMenu.SubTrigger>
                <DropdownMenu.Portal>
                  <DropdownSubSurface
                    className="explorer-view-menu viewport-menu-content"
                    sideOffset={4}
                    collisionPadding={8}
                  >
                    <DropdownMenu.RadioGroup
                      value={theme}
                      onValueChange={(value) => {
                        const selected = THEMES.find((item) => item.id === value)
                        if (selected) setTheme(selected.id)
                      }}
                    >
                      {THEMES.map((item) => (
                        <DropdownMenu.RadioItem
                          key={item.id}
                          value={item.id}
                          className="explorer-view-option"
                        >
                          <IconPalette size={18} aria-hidden="true" />
                          <span>{item.name}</span>
                          <DropdownMenu.ItemIndicator className="dropdown-item-indicator">
                            <IconCheck size={16} aria-hidden="true" />
                          </DropdownMenu.ItemIndicator>
                        </DropdownMenu.RadioItem>
                      ))}
                    </DropdownMenu.RadioGroup>
                  </DropdownSubSurface>
                </DropdownMenu.Portal>
              </DropdownMenu.Sub>
            </DropdownSurface>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        hidden
        aria-label="Import world backup"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void read(file)
        }}
      />
      <AlertDialog.Root
        open={!!preview || !!error}
        onOpenChange={(open) => {
          if (!open) close()
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="backup-dialog-overlay" />
          <AlertDialog.Content
            className="backup-dialog"
            onEscapeKeyDown={(event) => {
              if (busy) event.preventDefault()
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              fileTrigger.current?.focus()
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
          >
            <AlertDialog.Title>
              {preview
                ? preview.exists
                  ? `World #${preview.world_id} already exists. Overwrite?`
                  : 'Restore backup to a separate world?'
                : 'Backup operation failed'}
            </AlertDialog.Title>
            <AlertDialog.Description>
              {preview
                ? `${preview.world_name} · ${preview.dimension}. Backup: ${preview.blocks.toLocaleString()} blocks and ${preview.folders} folders.`
                : error}
            </AlertDialog.Description>
            {preview?.exists && (
              <p className="backup-overwrite-warning">
                This replaces only your {preview.existing_blocks.toLocaleString()} blocks and{' '}
                {preview.existing_folders} explorer folders in this dimension. Other users, devices,
                credentials, and exploration jobs are not replaced. This cannot be undone; save a
                backup first.
              </p>
            )}
            {preview && !preview.exists && (
              <p>
                A separate world will be created. No existing map, folder, or turtle will be
                replaced.
              </p>
            )}
            {!!preview?.existing_folder_assignments && <p className="backup-overwrite-warning">
              Overwriting also returns your {preview.existing_folder_assignments} folder-assigned devices to the explorer root. Device assignments are not included in backups.
            </p>}
            {preview && error && <p role="alert">{error}</p>}
            <div className="backup-dialog-actions">
              <AlertDialog.Cancel asChild>
                <button type="button" disabled={busy}>
                  {preview ? 'Cancel' : 'Close'}
                </button>
              </AlertDialog.Cancel>
              {preview?.exists && preview.can_create_world && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void restore(true)
                  }}
                >
                  Create separate copy
                </button>
              )}
              {preview && (
                <AlertDialog.Action asChild>
                  <button
                    type="button"
                    className={preview.exists ? 'backup-overwrite-action' : ''}
                    disabled={busy}
                    onClick={(event) => {
                      event.preventDefault()
                      void restore()
                    }}
                  >
                    {busy ? 'Importing…' : preview.exists ? 'Overwrite my data' : 'Import world'}
                  </button>
                </AlertDialog.Action>
              )}
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  )
}
