import { api } from './api'

export function turtleFileURL(
  id: number,
  worldId: number,
  dimension: string,
  endpoint: 'directory' | 'file' | 'file/edit'
): string {
  return `/computers/${id}/${endpoint}?${new URLSearchParams({
    world_id: String(worldId),
    dimension
  })}`
}

export type NamedFileAction = 'create_file' | 'create_folder' | 'rename'
export type FileEdit = { path: string } & (
  | { action: NamedFileAction; name: string }
  | { action: 'save'; content: string; previous: string }
  | { action: 'delete' }
)

export function editTurtleFile(
  id: number,
  worldId: number,
  dimension: string,
  edit: FileEdit
): Promise<void> {
  return api(turtleFileURL(id, worldId, dimension, 'file/edit'), 'POST', edit)
}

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

export function isControllerPath(path: string): boolean {
  path = path.toLowerCase()
  return path === '/controller' || path.startsWith('/controller/') || controllerRootFiles.has(path)
}

export function isProtectedTurtlePath(path: string): boolean {
  path = path.toLowerCase()
  return (
    isControllerPath(path) ||
    path === '/rom' ||
    path.startsWith('/rom/') ||
    path.split('/').includes('credentials.json')
  )
}

export function parentFolder(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '/'
}

export function childPath(folder: string, name: string): string {
  return `${folder === '/' ? '' : folder}/${name}`
}
