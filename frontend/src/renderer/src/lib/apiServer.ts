/** Only the server origin is persisted; credentials and CSRF tokens never are. */
export const API_SERVER_STORAGE_KEY = 'cc-controller.api-server'
let activeServer: string | undefined

export function normalizeApiServer(value: string, pageURL: string): string {
  const page = new URL(pageURL)
  const input = value.trim()
  if (!input) return ''
  const url = new URL(
    input.includes('://') ? input : `${page.protocol === 'https:' ? 'https:' : 'http:'}//${input}`
  )
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !['', '/', '/api/v1', '/api/v1/'].includes(url.pathname)
  )
    throw new Error('Enter an HTTP(S) server address without credentials, query, or a custom path.')
  if (page.protocol === 'https:' && url.protocol !== 'https:')
    throw new Error(
      'An HTTPS frontend requires an HTTPS API server (mixed content is blocked by the browser).'
    )
  return url.origin === page.origin ? '' : url.origin
}

export function readApiServer(storage: Pick<Storage, 'getItem'>, pageURL: string): string {
  try {
    return normalizeApiServer(storage.getItem(API_SERVER_STORAGE_KEY) || '', pageURL)
  } catch {
    return ''
  }
}

export function getApiServer(): string {
  if (activeServer !== undefined) return activeServer
  try {
    activeServer = readApiServer(window.localStorage, window.location.href)
  } catch {
    activeServer = ''
  }
  return activeServer
}

export function apiURL(path: string): string {
  return `${getApiServer()}/api/v1${path}`
}

export function controllerOrigin(): string {
  return getApiServer() || window.location.origin
}

export function worldSocketURL(): string {
  return controllerOrigin().replace(/^http/, 'ws') + '/client/ws'
}
