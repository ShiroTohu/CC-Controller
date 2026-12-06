import { apiURL, getApiServer } from './apiServer.ts'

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
  status: number
  readonly retryAfter?: string

  constructor(message: string, status: number, retryAfter?: string) {
    super(message)
    this.status = status
    this.retryAfter = retryAfter
  }
}

export function getCsrfToken(): string | undefined {
  if (getApiServer()) return remoteCSRF || undefined
  const cookies = document.cookie.split('; ')
  const token = (
    cookies.find((row) => row.startsWith('__Host-cc_csrf=')) ||
    cookies.find((row) => row.startsWith('cc_csrf='))
  )?.split('=')[1]
  return token ? decodeURIComponent(token) : undefined
}

export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  session?: { csrfToken: string | undefined },
  signal?: AbortSignal
): Promise<T> {
  const server = getApiServer()
  const csrf = session ? session.csrfToken : getCsrfToken()
  const response = await fetch(apiURL(path), {
    method,
    signal,
    credentials: server ? 'include' : 'same-origin',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(csrf ? { 'X-CSRF-Token': csrf } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  signal?.throwIfAborted()
  const current = server === getApiServer() && (!session || getCsrfToken() === session.csrfToken)
  if (server && current) {
    const token = response.headers.get('X-CSRF-Token')
    if (response.ok && token) remoteCSRF = token
    if (response.status === 401 || (path === '/auth/logout' && response.ok)) remoteCSRF = ''
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    signal?.throwIfAborted()
    if (response.status === 401 && path !== '/auth/login' && current)
      window.dispatchEvent(new Event('cc-auth-expired'))
    throw new APIError(
      error.error?.message || error.detail || `Request failed (${response.status})`,
      response.status,
      response.status === 429 ? (response.headers.get('Retry-After') ?? undefined) : undefined
    )
  }
  return response.status === 204 ? (undefined as T) : response.json()
}
