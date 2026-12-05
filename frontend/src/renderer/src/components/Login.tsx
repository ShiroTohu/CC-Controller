import { useRef, useState } from 'react'
import * as Form from '@radix-ui/react-form'
import * as Collapsible from '@radix-ui/react-collapsible'
import { api } from '../lib/api'
import type { Account, LoginOptions } from '../lib/api'
import { useAuthRequest } from '../hooks/useAuthRequest'
import { AuthField } from './AuthField'
import { AccountTools } from './AccountTools'
import { ServerConnection } from './ServerConnection'
import { getApiServer } from '../lib/apiServer'

export function Login({
  options,
  onLogin
}: {
  options: LoginOptions
  onLogin: (user: Account) => void
}): React.JSX.Element {
  const request = useAuthRequest()
  const [tools, setTools] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const clearPassword = (): void => {
    const password = form.current?.elements.namedItem('password') as HTMLInputElement | null
    if (password) password.value = ''
  }
  const sso = options.oidc_available && options.login_mode !== 'password'
  return (
    <section id="login-controls" className="login-controls" aria-label="Authentication">
      {options.setup_required && (
        <div className="auth-notice" role="status">
          <strong>Server setup required</strong>
          <p>Run on the server:</p>
          <code>python -m app.cli bootstrap --username admin</code>
          <p>See docs/authentication.md for setup instructions.</p>
        </div>
      )}
      {options.login_mode !== 'oidc' && (
        <Form.Root
          ref={form}
          className="auth-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (request.pending || connecting || options.setup_required) return
            const data = new FormData(event.currentTarget)
            const username = String(data.get('username') || '')
              .trim()
              .toLowerCase()
            const password = String(data.get('password') || '')
            clearPassword()
            void request.run(async () => {
              if (!username || !password) throw new Error('Enter a username and password')
              const account = await api<Account>('/auth/login', 'POST', { username, password })
              if (getApiServer()) {
                try {
                  const verified = await api<Account>('/auth/me')
                  if (verified.id !== account.id || verified.username !== account.username)
                    throw new Error('Session mismatch')
                } catch {
                  throw new Error(
                    'Login cookies were not accepted. The API may need SECURE_COOKIES=true and COOKIE_SAMESITE=none; your browser must allow cookies for this API server.'
                  )
                }
              }
              if (request.active()) onLogin(account)
            })
          }}
        >
          <AuthField
            name="username"
            label="Username"
            autoComplete="username"
            maxLength={64}
            required
            disabled={request.pending || connecting || options.setup_required}
          />
          <AuthField
            name="password"
            label="Password"
            type="password"
            autoComplete="current-password"
            maxLength={256}
            required
            disabled={request.pending || connecting || options.setup_required}
          />
          <Form.Submit asChild>
            <button
              className="auth-primary"
              disabled={request.pending || connecting || options.setup_required}
            >
              {request.pending ? 'Logging in…' : 'Log in'}
            </button>
          </Form.Submit>
        </Form.Root>
      )}
      {sso && (
        <>
          {options.login_mode === 'both' && (
            <div className="auth-divider">
              <span>or</span>
            </div>
          )}
          <button
            type="button"
            className="auth-sso"
            disabled={request.pending || connecting || options.setup_required}
            onClick={() => {
              clearPassword()
              void request.run(async () => {
                const result = await api<{ url: string }>('/auth/oidc/start', 'POST', {})
                if (request.active()) window.location.assign(result.url)
              })
            }}
          >
            Continue with SSO
          </button>
        </>
      )}
      {options.login_mode === 'oidc' && !sso && (
        <p role="alert">SSO is not configured. Ask the server administrator.</p>
      )}
      {request.error && (
        <p className="auth-error" role="alert">
          {request.error}
        </p>
      )}
      <div className="login-tools-row">
        {!options.setup_required && (
          <Collapsible.Root
            open={tools}
            onOpenChange={(open) => {
              clearPassword()
              setTools(open)
            }}
          >
            <Collapsible.Trigger
              className="auth-tools-toggle"
              disabled={request.pending || connecting}
            >
              {tools ? 'Close account tools' : 'Account tools'}
            </Collapsible.Trigger>
            <Collapsible.Content>
              <AccountTools options={options} />
            </Collapsible.Content>
          </Collapsible.Root>
        )}
        <ServerConnection
          disabled={request.pending}
          onPendingChange={setConnecting}
          onOpen={clearPassword}
        />
      </div>
    </section>
  )
}
