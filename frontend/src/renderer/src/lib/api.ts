import { apiURL, getApiServer } from './apiServer'

let remoteCSRF = ''

export interface Account {
  id: number
  username: string
  org_id: number
  role: 'owner' | 'admin' | 'member'
  is_server_admin: boolean
  organisation: {
    id: number
    name: string
    share_map: boolean
    share_turtles: boolean
    share_control: boolean
  }
  worlds: { id: number; name: string; server_address?: string; tick_speed?: number }[]
}

export interface LoginOptions {
  registration_mode: 'admin' | 'invite' | 'public'
  login_mode: 'password' | 'both' | 'oidc'
  oidc_available: boolean
  setup_required: boolean
}

export class APIError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message)
  }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const cookies = document.cookie.split('; ')
  const csrf = getApiServer()
    ? remoteCSRF
    : (
        cookies.find((row) => row.startsWith('__Host-cc_csrf=')) ||
        cookies.find((row) => row.startsWith('cc_csrf='))
      )?.split('=')[1]
  const response = await fetch(apiURL(path), {
    method,
    credentials: getApiServer() ? 'include' : 'same-origin',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(csrf ? { 'X-CSRF-Token': decodeURIComponent(csrf) } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  if (getApiServer()) {
    const token = response.headers.get('X-CSRF-Token')
    if (response.ok && token) remoteCSRF = token
    if (response.status === 401 || (path === '/auth/logout' && response.ok)) remoteCSRF = ''
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    if (response.status === 401 && path !== '/auth/login')
      window.dispatchEvent(new Event('cc-auth-expired'))
    throw new APIError(
      error.error?.message || error.detail || `Request failed (${response.status})`,
      response.status
    )
  }
  return response.status === 204 ? (undefined as T) : response.json()
}
