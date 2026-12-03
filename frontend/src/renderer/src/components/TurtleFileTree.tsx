import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import {
  IconCheck,
  IconEyeOff,
  IconFilePlus,
  IconFolder,
  IconFolderOpen,
  IconFolderPlus,
  IconPencil,
  IconRefresh,
  IconTrash
} from '@tabler/icons-react'
import { api } from '../lib/api'
import {
  childPath,
  editTurtleFile,
  isControllerPath,
  isProtectedTurtlePath,
  parentFolder,
  turtleFileURL
} from '../lib/turtleFiles'
import type { FileEdit, NamedFileAction } from '../lib/turtleFiles'
import type { ComputerData } from '../lib/worldState'
import { CodeFileIcon } from './CodeFileIcon'

type Entry = { name: string; directory: boolean }
type Listing = { entries: Entry[]; next_offset: number | null }
type Folder = Listing & { error?: string }
type FileActions = {
  onOpenFile?: (path: string) => void
  onRename?: (from: string, to: string) => void
  onDelete?: (path: string) => void
  openedPath?: string
  openingFile?: boolean
  savingFile?: boolean
  fileError?: string
}
type Visibility = { hideSystemFiles: boolean; onHideSystemFiles: (hidden: boolean) => void }
type Naming = {
  action: NamedFileAction
  path: string
  folder: string
  name: string
  directory: boolean
}

const hideSystemFilesKey = 'cc-file-explorer-hide-system-files-v1'
const fileTools = [
  { action: 'refresh', label: 'Refresh', Icon: IconRefresh },
  { action: 'create_file', label: 'Add file', Icon: IconFilePlus },
  { action: 'create_folder', label: 'Create folder', Icon: IconFolderPlus }
] as const

function FileExplorerPanel({
  children,
  hideSystemFiles,
  onHideSystemFiles,
  refresh,
  beginNaming,
  deleteFile,
  openedPath
}: Visibility & {
  children: ReactNode
  refresh?: (path: string) => void
  beginNaming?: (action: NamedFileAction, path: string, directory: boolean) => void
  deleteFile?: (path: string) => void
  openedPath?: string
}): React.JSX.Element {
  const [target, setTarget] = useState<{ path: string; directory: boolean }>()
  const focusName = useRef(false)
  const folder = target ? (target.directory ? target.path : parentFolder(target.path)) : '/'
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <aside
          className="turtle-files-panel"
          aria-label="Turtle file explorer"
          tabIndex={0}
          onContextMenuCapture={(event) => {
            const row =
              event.target instanceof Element
                ? event.target.closest<HTMLElement>('[data-file-tree-path]')
                : null
            setTarget(
              row
                ? { path: row.dataset.fileTreePath!, directory: row.hasAttribute('aria-expanded') }
                : undefined
            )
          }}
        >
          <header>
            <strong>Files</strong>
            <div className="turtle-file-tools" role="group" aria-label="File actions">
              {fileTools.map(({ action, label, Icon }) => (
                <button
                  key={action}
                  type="button"
                  aria-label={label}
                  title={label}
                  disabled={action === 'refresh' ? !refresh : !beginNaming}
                  onClick={() =>
                    action === 'refresh' ? refresh?.('/') : beginNaming?.(action, '/', true)
                  }
                >
                  <Icon size={16} aria-hidden="true" />
                </button>
              ))}
              <button
                type="button"
                aria-label="Delete file"
                title="Delete open file"
                disabled={!deleteFile || !openedPath || isProtectedTurtlePath(openedPath)}
                onClick={() => openedPath && deleteFile?.(openedPath)}
              >
                <IconTrash size={16} aria-hidden="true" />
              </button>
            </div>
          </header>
          {children}
        </aside>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className="explorer-view-menu"
          aria-label="File explorer options"
          onCloseAutoFocus={(event) => {
            if (focusName.current) event.preventDefault()
            focusName.current = false
          }}
        >
          {fileTools.map(({ action, label, Icon }) => (
            <ContextMenu.Item
              key={action}
              className="explorer-view-option"
              disabled={
                action === 'refresh' ? !refresh : !beginNaming || isProtectedTurtlePath(folder)
              }
              onSelect={() => {
                if (action === 'refresh') refresh?.(folder)
                else {
                  focusName.current = true
                  beginNaming?.(action, folder, true)
                }
              }}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
            </ContextMenu.Item>
          ))}
          {target && (
            <ContextMenu.Item
              className="explorer-view-option"
              disabled={!beginNaming || isProtectedTurtlePath(target.path)}
              onSelect={() => {
                focusName.current = true
                beginNaming?.('rename', target.path, target.directory)
              }}
            >
              <IconPencil size={18} aria-hidden="true" />
              <span>Rename</span>
            </ContextMenu.Item>
          )}
          {target && !target.directory && (
            <ContextMenu.Item
              className="explorer-view-option"
              disabled={!deleteFile || isProtectedTurtlePath(target.path)}
              onSelect={() => deleteFile?.(target.path)}
            >
              <IconTrash size={18} aria-hidden="true" />
              <span>Delete file</span>
            </ContextMenu.Item>
          )}
          <ContextMenu.Separator className="turtle-file-menu-separator" />
          <ContextMenu.CheckboxItem
            className="explorer-view-option"
            checked={hideSystemFiles}
            onCheckedChange={onHideSystemFiles}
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

function InlineFileName({
  naming,
  depth,
  invalid,
  busy,
  onChange,
  onCommit,
  onCancel
}: {
  naming: Naming
  depth: number
  invalid: boolean
  busy: boolean
  onChange: (name: string) => void
  onCommit: () => void
  onCancel: () => void
}): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <div className="turtle-file-row" style={{ paddingLeft: 10 + depth * 14 }}>
      {naming.directory ? (
        <IconFolder className="code-file-icon" aria-hidden="true" />
      ) : (
        <CodeFileIcon path={naming.name} />
      )}
      <input
        ref={input}
        className="folder-inline-name"
        aria-label={naming.directory ? 'Folder name' : 'File name'}
        aria-invalid={invalid}
        placeholder={naming.directory ? 'Folder name' : 'File name'}
        value={naming.name}
        maxLength={128}
        readOnly={busy}
        onChange={(event) => onChange(event.currentTarget.value)}
        onBlur={onCommit}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter') {
            event.preventDefault()
            onCommit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          }
        }}
      />
    </div>
  )
}

function DirectoryTree({
  active,
  computer,
  worldId,
  dimension,
  hideSystemFiles,
  onHideSystemFiles,
  onOpenFile,
  onRename,
  onDelete,
  openedPath,
  openingFile,
  savingFile,
  fileError
}: {
  active: boolean
  computer: ComputerData
  worldId: number
  dimension: string
} & FileActions &
  Visibility): React.JSX.Element {
  const [folders, setFolders] = useState<Record<string, Folder>>({})
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['/']))
  const [pending, setPending] = useState<string | null>(null)
  const [naming, setNaming] = useState<Naming>()
  const [changeError, setChangeError] = useState('')
  const [changing, setChanging] = useState(false)
  const busy = useRef(false)
  const mounted = useRef(true)
  const openFile = useRef(onOpenFile)
  openFile.current = onOpenFile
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
          turtleFileURL(computer.id, worldId, dimension, 'directory'),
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

  const cancelNaming = () => {
    if (changing) return
    setNaming(undefined)
    setChangeError('')
  }

  const applyChange = async (edit: FileEdit): Promise<boolean> => {
    busy.current = true
    setChanging(true)
    setChangeError('')
    try {
      await editTurtleFile(computer.id, worldId, dimension, edit)
      return mounted.current
    } catch (error) {
      if (mounted.current)
        setChangeError(error instanceof Error ? error.message : 'Cannot change this file')
      return false
    } finally {
      if (mounted.current) {
        busy.current = false
        setChanging(false)
      }
    }
  }

  const commitName = async () => {
    if (!naming || busy.current || openingFile || savingFile) return
    const { action, path, folder } = naming
    const name = naming.name.trim()
    if (!name || (action === 'rename' && childPath(folder, name) === path)) {
      cancelNaming()
      return
    }
    const destination = childPath(folder, name)
    const encoder = new TextEncoder()
    if (
      /[/\\"*:<>?|\u0000-\u001f\u007f]/.test(name) ||
      name.endsWith('.') ||
      encoder.encode(name).length > 128 ||
      encoder.encode(destination).length > 512
    ) {
      setChangeError('Enter a valid file or folder name.')
      return
    }
    if (isProtectedTurtlePath(destination)) {
      setChangeError('Controller and read-only system files cannot be changed.')
      return
    }
    if (!(await applyChange({ action, path, name }))) return
    setNaming(undefined)
    if (action === 'rename') {
      setFolders((current) =>
        Object.fromEntries(
          Object.entries(current).filter(
            ([entry]) => entry !== path && !entry.startsWith(`${path}/`)
          )
        )
      )
      onRename?.(path, destination)
    }
    setExpanded((current) => {
      const next = new Set(
        [...current].filter(
          (entry) => action !== 'rename' || (entry !== path && !entry.startsWith(`${path}/`))
        )
      )
      next.add(folder)
      return next
    })
    void load(folder)
    if (action === 'create_file') openFile.current?.(destination)
  }

  const removeFile = async (path: string) => {
    if (busy.current || !window.confirm(`Delete ${path}? This cannot be undone.`)) return
    if (!(await applyChange({ action: 'delete', path }))) return
    onDelete?.(path)
    void load(parentFolder(path))
  }

  const nameField = (depth: number) =>
    naming && (
      <InlineFileName
        naming={naming}
        depth={depth}
        invalid={!!changeError}
        busy={changing}
        onChange={(name) => {
          setNaming({ ...naming, name })
          setChangeError('')
        }}
        onCommit={() => void commitName()}
        onCancel={cancelNaming}
      />
    )

  const renderFolder = (path: string, depth: number): React.JSX.Element => {
    const folder = folders[path]
    const creatingHere = naming?.folder === path && naming.action !== 'rename'
    const entries =
      folder?.entries.flatMap((entry) => {
        const child = childPath(path, entry.name)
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
          !creatingHere &&
          folder.next_offset === null &&
          pending !== path && (
            <p className="turtle-files-message">
              {folder.entries.length ? 'Only system files in this folder.' : 'Empty folder'}
            </p>
          )}
        <ul>
          {creatingHere && <li>{nameField(depth)}</li>}
          {entries.map(({ entry, child, system }) => {
            const open =
              expanded.has(child) || (naming?.path === child && naming.action !== 'rename')
            const FolderIcon = open ? IconFolderOpen : IconFolder
            const credentials = entry.name.toLowerCase() === 'credentials.json'
            return (
              <li key={child}>
                {naming?.action === 'rename' && naming.path === child ? (
                  nameField(depth)
                ) : entry.directory ? (
                  <button
                    type="button"
                    className="turtle-file-row"
                    data-system-file={system || undefined}
                    style={{ paddingLeft: 10 + depth * 14 }}
                    aria-expanded={open}
                    title={child}
                    data-file-tree-path={child}
                    onClick={() => {
                      setExpanded((current) => {
                        const next = new Set(current)
                        if (open) next.delete(child)
                        else next.add(child)
                        return next
                      })
                      if (!open && !folders[child]) void load(child)
                    }}
                    disabled={
                      changing || !!naming || (!open && !folders[child] && pending !== null)
                    }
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
                    data-file-tree-path={child}
                    aria-current={openedPath === child ? 'page' : undefined}
                    disabled={
                      credentials ||
                      !onOpenFile ||
                      openingFile ||
                      savingFile ||
                      changing ||
                      !!naming
                    }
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
            disabled={pending !== null || changing || !!naming}
            onClick={() => void load(path, folder.next_offset!)}
          >
            Load more
          </button>
        )}
      </>
    )
  }

  const canChange =
    computer.file_edit && pending === null && !changing && !naming && !openingFile && !savingFile
  return (
    <FileExplorerPanel
      hideSystemFiles={hideSystemFiles}
      onHideSystemFiles={onHideSystemFiles}
      refresh={
        pending !== null || changing || naming
          ? undefined
          : (path) => {
              setFolders((current) =>
                path === '/'
                  ? {}
                  : Object.fromEntries(
                      Object.entries(current).filter(
                        ([entry]) => entry !== path && !entry.startsWith(`${path}/`)
                      )
                    )
              )
              setExpanded((current) =>
                path === '/'
                  ? new Set(['/'])
                  : new Set([
                      ...[...current].filter((entry) => !entry.startsWith(`${path}/`)),
                      path
                    ])
              )
              void load(path)
            }
      }
      beginNaming={
        !canChange
          ? undefined
          : (action, path, directory) => {
              setNaming({
                action,
                path,
                folder: action === 'rename' ? parentFolder(path) : path,
                name: action === 'rename' ? path.slice(path.lastIndexOf('/') + 1) : '',
                directory: action === 'rename' ? directory : action === 'create_folder'
              })
            }
      }
      deleteFile={canChange ? (path) => void removeFile(path) : undefined}
      openedPath={openedPath}
    >
      <div className="turtle-files-device">
        <span title={computer.label}>{computer.label || `Turtle ${computer.id}`}</span>
      </div>
      {!computer.file_edit && (
        <p className="turtle-files-message">Update the turtle controller to edit files.</p>
      )}
      {changeError && (
        <p className="turtle-files-message" role="alert">
          {changeError}
        </p>
      )}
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
        aria-busy={pending !== null || changing}
      >
        {renderFolder('/', 0)}
      </div>
    </FileExplorerPanel>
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
  const visibility = {
    hideSystemFiles,
    onHideSystemFiles: (hidden: boolean) => {
      setHideSystemFiles(hidden)
      try {
        localStorage.setItem(hideSystemFilesKey, String(hidden))
      } catch {
        // The current view still works without storage.
      }
    }
  }
  if (unavailable || !source || !computer) {
    return (
      <FileExplorerPanel {...visibility}>
        <p className="turtle-files-message" role="status">
          {unavailable}
        </p>
      </FileExplorerPanel>
    )
  }
  return (
    <DirectoryTree
      key={`${source.ownerId}:${source.worldId}:${source.dimension}:${computer.id}:${!!computer.file_edit}`}
      active={active}
      computer={computer}
      worldId={source.worldId}
      dimension={source.dimension}
      {...visibility}
      {...fileActions}
    />
  )
}
