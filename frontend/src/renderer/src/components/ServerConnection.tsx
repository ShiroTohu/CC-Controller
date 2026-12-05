import { useState } from 'react'
import * as Collapsible from '@radix-ui/react-collapsible'
import * as Form from '@radix-ui/react-form'
import { useAuthRequest } from '../hooks/useAuthRequest'
import { AuthField } from './AuthField'
import { API_SERVER_STORAGE_KEY, getApiServer, normalizeApiServer } from '../lib/apiServer'

export function ServerConnection({
  disabled = false,
  onPendingChange,
  onOpen
}: {
  disabled?: boolean
  onPendingChange?: (pending: boolean) => void
  onOpen?: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [address, setAddress] = useState(getApiServer)
  const request = useAuthRequest()
  const save = (server: string): void => {
    try {
      if (server) window.localStorage.setItem(API_SERVER_STORAGE_KEY, server)
      else window.localStorage.removeItem(API_SERVER_STORAGE_KEY)
    } catch {
      throw new Error('Browser storage is blocked. Allow local storage to remember the API server.')
    }
    window.location.reload()
  }
  const connect = (): void => {
    if (disabled || request.pending) return
    void request.run(async () => {
      onPendingChange?.(true)
      try {
        const server = normalizeApiServer(address, window.location.href)
        if (window.location.protocol === 'file:')
          throw new Error(
            'Open this frontend through HTTP(S). File-based desktop pages do not have a trusted browser origin.'
          )
        let response: Response
        try {
          response = await fetch(`${server}/api/v1/auth/options`, {
            credentials: 'omit',
            redirect: 'error',
            signal: AbortSignal.timeout(8000)
          })
        } catch {
          throw new Error(
            'Could not reach the API. Check the address, HTTPS certificate, and the server’s CORS_ORIGINS setting.'
          )
        }
        if (!response.ok) throw new Error(`API connection failed (${response.status}).`)
        const options = await response.json().catch(() => null)
        if (
          !options ||
          !['password', 'both', 'oidc'].includes(options.login_mode) ||
          !['admin', 'invite', 'public'].includes(options.registration_mode) ||
          typeof options.setup_required !== 'boolean' ||
          typeof options.oidc_available !== 'boolean'
        )
          throw new Error('This address did not return CC-Controller login options.')
        if (!request.active()) return
        save(server)
      } finally {
        if (request.active()) onPendingChange?.(false)
      }
    })
  }
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={(value) => {
        onOpen?.()
        setOpen(value)
      }}
      className="server-connection"
    >
      <Collapsible.Trigger className="auth-tools-toggle" disabled={disabled || request.pending}>
        Server connection
      </Collapsible.Trigger>
      <Collapsible.Content>
        <Form.Root
          className="auth-form"
          aria-label="Server connection"
          onSubmit={(event) => {
            event.preventDefault()
            connect()
          }}
        >
          <AuthField
            name="api_server"
            label="API server address"
            value={address}
            onChange={(event) => setAddress(event.currentTarget.value)}
            maxLength={2048}
            autoComplete="off"
            spellCheck={false}
            placeholder={window.location.origin}
            disabled={disabled || request.pending}
          />
          <p>
            Leave blank to use this website’s API. Connecting clears the current workspace. Only
            connect to a server you trust.
          </p>
          <Form.Submit asChild>
            <button disabled={disabled || request.pending}>
              {request.pending ? 'Connecting…' : 'Connect'}
            </button>
          </Form.Submit>
          {getApiServer() && (
            <button
              type="button"
              disabled={disabled || request.pending}
              onClick={() => {
                void request.run(async () => {
                  save('')
                })
              }}
            >
              Use this website’s API
            </button>
          )}
        </Form.Root>
        {request.error && (
          <p className="auth-error" role="alert">
            {request.error}
          </p>
        )}
      </Collapsible.Content>
    </Collapsible.Root>
  )
}
