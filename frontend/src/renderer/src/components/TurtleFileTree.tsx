import { useCallback, useEffect, useRef, useState } from 'react'
import { IconFolder, IconFolderOpen } from '@tabler/icons-react'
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

function DirectoryTree({
  active,
  computer,
  worldId,
  dimension,
  onOpenFile,
  openedPath,
  openingFile,
  fileError
}: {
  active: boolean
  computer: ComputerData
  worldId: number
  dimension: string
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
        {folder && !folder.error && folder.entries.length === 0 && pending !== path && (
          <p className="turtle-files-message">Empty folder</p>
        )}
        <ul>
          {folder?.entries.map((entry) => {
            const child = `${path === '/' ? '' : path}/${entry.name}`
            const open = expanded.has(child)
            const FolderIcon = open ? IconFolderOpen : IconFolder
            return (
              <li key={child}>
                {entry.directory ? (
                  <button
                    type="button"
                    className="turtle-file-row"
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
                    style={{ paddingLeft: 10 + depth * 14 }}
                    title={child}
                    aria-current={openedPath === child ? 'page' : undefined}
                    disabled={!onOpenFile || openingFile}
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
    <aside className="turtle-files-panel" aria-label="Turtle file explorer">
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
          {...fileActions}
        />
      )}
    </aside>
  )
}
