import { useCallback, useEffect, useRef, useState } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { IconCheck, IconEyeOff, IconFolder, IconFolderOpen } from '@tabler/icons-react'
import { api } from '../lib/api'
import type { ComputerData } from '../lib/worldState'
import { CodeFileIcon } from './CodeFileIcon'

type Entry = { name: string; directory: boolean }
type Listing = { entries: Entry[]; next_offset: number | null }
type Folder = Listing & { error?: string }
type FileActions = {
  onOpenFile?: (path: string) => void
  openedPath?: string
  openingFile?: boolean
  fileError?: string
}

const hideSystemFilesKey = 'cc-file-explorer-hide-system-files-v1'
const controllerRootFiles = new Set([
  '/startup.lua',
  '/main.lua',
  '/update.lua',
  '/.controller-version.json',
  '/.controller-installer.lua',
  '/credentials.json',
  '/position.json',
  '/exploration.json',
  '/exploration.json.bak',
  '/exploration.json.tmp'
])

function isControllerPath(path: string): boolean {
  return path === '/controller' || path.startsWith('/controller/') || controllerRootFiles.has(path)
}

function DirectoryTree({
  active,
  computer,
  worldId,
  dimension,
  hideSystemFiles,
  onOpenFile,
  openedPath,
  openingFile,
  fileError
}: {
  active: boolean
  computer: ComputerData
  worldId: number
  dimension: string
  hideSystemFiles: boolean
} & FileActions): React.JSX.Element {
  const [folders, setFolders] = useState<Record<string, Folder>>({})
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['/']))
  const [pending, setPending] = useState<string | null>(null)
  const busy = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const load = useCallback(
    async (path: string, offset = 0) => {
      if (busy.current) return
      busy.current = true
      setPending(path)
      try {
        const result = await api<Listing>(
          `/computers/${computer.id}/directory?world_id=${worldId}&dimension=${encodeURIComponent(dimension)}`,
          'POST',
          { path, offset }
        )
        if (!mounted.current) return
        setFolders((current) => ({
          ...current,
          [path]: {
            entries: offset
              ? [...(current[path]?.entries || []), ...result.entries]
              : result.entries,
            next_offset: result.next_offset
          }
        }))
      } catch (error) {
        if (!mounted.current) return
        setFolders((current) => ({
          ...current,
          [path]: {
            entries: current[path]?.entries || [],
            next_offset: current[path]?.next_offset ?? null,
            error: error instanceof Error ? error.message : 'Cannot list this folder'
          }
        }))
      } finally {
        if (mounted.current) {
          busy.current = false
          setPending(null)
        }
      }
    },
    [computer.id, worldId, dimension]
  )

  useEffect(() => {
    if (active && !folders['/']) void load('/')
  }, [active, folders, load])

  const renderFolder = (path: string, depth: number): React.JSX.Element => {
    const folder = folders[path]
    const entries =
      folder?.entries.flatMap((entry) => {
        const child = `${path === '/' ? '' : path}/${entry.name}`
        const system = isControllerPath(child)
        return hideSystemFiles && system ? [] : [{ entry, child, system }]
      }) ?? []
    return (
      <>
        {pending === path && (
          <p className="turtle-files-message" role="status">
            Loading…
          </p>
        )}
        {folder?.error && (
          <div className="turtle-files-message" role="status">
            <p>{folder.error}</p>
            <button type="button" disabled={pending !== null} onClick={() => void load(path)}>
              Retry
            </button>
          </div>
        )}
        {folder &&
          !folder.error &&
          !entries.length &&
          folder.next_offset === null &&
          pending !== path && (
            <p className="turtle-files-message">
              {folder.entries.length ? 'Only system files in this folder.' : 'Empty folder'}
            </p>
          )}
        <ul>
          {entries.map(({ entry, child, system }) => {
            const open = expanded.has(child)
            const FolderIcon = open ? IconFolderOpen : IconFolder
            const credentials = entry.name.toLowerCase() === 'credentials.json'
            return (
              <li key={child}>
                {entry.directory ? (
                  <button
                    type="button"
                    className="turtle-file-row"
                    data-system-file={system || undefined}
                    style={{ paddingLeft: 10 + depth * 14 }}
                    aria-expanded={open}
                    title={child}
                    onClick={() => {
                      setExpanded((current) => {
                        const next = new Set(current)
                        if (open) next.delete(child)
                        else next.add(child)
                        return next
                      })
                      if (!open && !folders[child]) void load(child)
                    }}
                    disabled={!open && !folders[child] && pending !== null}
                  >
                    <FolderIcon className="code-file-icon" aria-hidden="true" />
                    <span>{entry.name}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="turtle-file-row"
                    data-system-file={system || undefined}
                    style={{ paddingLeft: 10 + depth * 14 }}
                    title={child}
                    aria-current={openedPath === child ? 'page' : undefined}
                    disabled={credentials || !onOpenFile || openingFile}
                    onClick={() => onOpenFile?.(child)}
                  >
                    <CodeFileIcon path={entry.name} />
                    <span>{entry.name}</span>
                  </button>
                )}
                {entry.directory && open && renderFolder(child, depth + 1)}
              </li>
            )
          })}
        </ul>
        {folder?.next_offset != null && !folder.error && (
          <button
            type="button"
            className="turtle-files-more"
            disabled={pending !== null}
            onClick={() => void load(path, folder.next_offset!)}
          >
            Load more
          </button>
        )}
      </>
    )
  }

  return (
    <>
      <div className="turtle-files-device">
        <span title={computer.label}>{computer.label || `Turtle ${computer.id}`}</span>
        <button
          type="button"
          disabled={pending !== null}
          onClick={() => {
            setFolders({})
            setExpanded(new Set(['/']))
            void load('/')
          }}
        >
          Refresh
        </button>
      </div>
      {fileError && (
        <p className="turtle-files-message" role="alert">
          {fileError}
        </p>
      )}
      {openingFile && (
        <p className="turtle-files-message" role="status">
          Opening file…
        </p>
      )}
      <div
        className="turtle-files-scroll"
        aria-label="Turtle folders and files"
        aria-busy={pending !== null}
      >
        {renderFolder('/', 0)}
      </div>
    </>
  )
}

export type TurtleFileSource = {
  computer?: ComputerData
  live: boolean
  ownerId: number
  worldId: number
  dimension: string
}

export function TurtleFileTree({
  active,
  source,
  ...fileActions
}: {
  active: boolean
  source?: TurtleFileSource
} & FileActions): React.JSX.Element {
  const [hideSystemFiles, setHideSystemFiles] = useState(() => {
    try {
      return localStorage.getItem(hideSystemFilesKey) !== 'false'
    } catch {
      return true
    }
  })
  const computer = source?.computer
  const unavailable = !source
    ? 'Log in and select a turtle to browse its files.'
    : !computer
      ? 'Select a single turtle in the device explorer.'
      : computer.type !== 'turtle'
        ? 'Select a turtle to browse its files.'
        : computer.owner_id !== source.ownerId
          ? 'Only the turtle owner can browse its files.'
          : !source.live || !computer.online
            ? 'Turtle offline. Files are not cached or queued.'
            : !computer.filesystem
              ? 'Update the turtle controller to browse its files.'
              : null
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <aside className="turtle-files-panel" aria-label="Turtle file explorer" tabIndex={0}>
          <header>
            <strong>Files</strong>
            <span>Read-only</span>
          </header>
          {unavailable ? (
            <p className="turtle-files-message" role="status">
              {unavailable}
            </p>
          ) : (
            <DirectoryTree
              key={`${source!.ownerId}:${source!.worldId}:${source!.dimension}:${computer!.id}`}
              active={active}
              computer={computer!}
              worldId={source!.worldId}
              dimension={source!.dimension}
              hideSystemFiles={hideSystemFiles}
              {...fileActions}
            />
          )}
        </aside>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="explorer-view-menu" aria-label="File explorer options">
          <ContextMenu.CheckboxItem
            className="explorer-view-option"
            checked={hideSystemFiles}
            onCheckedChange={(hidden) => {
              setHideSystemFiles(hidden)
              try {
                localStorage.setItem(hideSystemFilesKey, String(hidden))
              } catch {
                // The current view still works without storage.
              }
            }}
          >
            <IconEyeOff size={18} aria-hidden="true" />
            <span>Hide system files</span>
            <ContextMenu.ItemIndicator className="dropdown-item-indicator">
              <IconCheck size={16} aria-hidden="true" />
            </ContextMenu.ItemIndicator>
          </ContextMenu.CheckboxItem>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
