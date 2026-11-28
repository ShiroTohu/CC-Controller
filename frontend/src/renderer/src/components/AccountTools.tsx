import { useRef } from 'react'
import * as Form from '@radix-ui/react-form'
import { api } from '../lib/api'
import type { LoginOptions } from '../lib/api'
import { useAuthRequest } from '../hooks/useAuthRequest'
import { AuthField } from './AuthField'

/** Registration/recovery use the same accessible Radix forms as sign-in. */
export function AccountTools({ options }: { options: LoginOptions }): React.JSX.Element {
  const root = useRef<HTMLElement>(null)
  const request = useAuthRequest()
  const clearSecrets = (): void => {
    root.current?.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((input) => {
      input.value = ''
    })
  }
  const fields = (form: HTMLFormElement): Record<string, string> => {
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>
    clearSecrets()
    return values
  }
  return (
    <section ref={root} className="account-tools auth-account-tools" aria-label="Account tools">
      {options.registration_mode !== 'admin' && options.login_mode !== 'oidc' && (
        <Form.Root
          className="auth-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (request.pending) return
            const data = fields(event.currentTarget)
            void request.run(async () => {
              const username = data.username.trim().toLowerCase()
              if (!/^[a-z0-9_.-]{3,64}$/.test(username))
                throw new Error(
                  'Use a 3–64 character username: letters, digits, dot, underscore or hyphen'
                )
              if (data.password.length < 12)
                throw new Error('Password must contain at least 12 characters')
              if (options.registration_mode === 'invite' && !data.invitation)
                throw new Error('An invitation key is required')
              await api('/auth/register', 'POST', {
                ...data,
                username,
                invitation: data.invitation || null
              })
            }, 'Account created. Log in above.')
          }}
        >
          <h3>Create account</h3>
          <AuthField
            name="username"
            label="New username"
            autoComplete="username"
            minLength={3}
            maxLength={64}
            required
            disabled={request.pending}
          />
          <AuthField
            name="password"
            label="New password"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={256}
            required
            disabled={request.pending}
          />
          <AuthField
            name="invitation"
            label="Invitation key"
            type="password"
            autoComplete="off"
            maxLength={128}
            required={options.registration_mode === 'invite'}
            disabled={request.pending}
          />
          <Form.Submit asChild>
            <button disabled={request.pending}>Create account</button>
          </Form.Submit>
        </Form.Root>
      )}
      <Form.Root
        className="auth-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (request.pending) return
          const data = fields(event.currentTarget)
          void request.run(async () => {
            if (!data.key) throw new Error('Enter the reset key issued by an administrator')
            if (data.password.length < 12)
              throw new Error('Password must contain at least 12 characters')
            await api('/auth/password/reset', 'POST', data)
          }, 'Password reset. Log in above.')
        }}
      >
        <h3>Reset password</h3>
        <AuthField
          name="key"
          label="Password-reset key"
          type="password"
          autoComplete="off"
          maxLength={128}
          required
          disabled={request.pending}
        />
        <AuthField
          name="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={256}
          required
          disabled={request.pending}
        />
        {options.login_mode === 'oidc' && (
          <p>Reset does not enable password login on an SSO-only server.</p>
        )}
        <Form.Submit asChild>
          <button disabled={request.pending}>Reset password</button>
        </Form.Submit>
      </Form.Root>
      {options.oidc_available &&
        options.login_mode !== 'password' &&
        options.registration_mode !== 'admin' && (
          <Form.Root
            className="auth-form"
            onSubmit={(event) => {
              event.preventDefault()
              if (request.pending) return
              const data = fields(event.currentTarget)
              void request.run(async () => {
                if (options.registration_mode === 'invite' && !data.invitation)
                  throw new Error('An invitation key is required')
                const result = await api<{ url: string }>('/auth/oidc/start', 'POST', {
                  username: data.username.trim().toLowerCase() || null,
                  invitation: data.invitation || null
                })
                if (request.active()) window.location.assign(result.url)
              })
            }}
          >
            <h3>SSO registration</h3>
            <AuthField
              name="username"
              label="New username (optional)"
              autoComplete="username"
              maxLength={64}
              disabled={request.pending}
            />
            <AuthField
              name="invitation"
              label="Invitation key"
              type="password"
              autoComplete="off"
              maxLength={128}
              required={options.registration_mode === 'invite'}
              disabled={request.pending}
            />
            <Form.Submit asChild>
              <button disabled={request.pending}>Continue registration with SSO</button>
            </Form.Submit>
          </Form.Root>
        )}
      <button type="button" onClick={clearSecrets}>
        Clear secret fields
      </button>
      {request.error && (
        <p className="auth-error" role="alert">
          {request.error}
        </p>
      )}
      {request.message && <p role="status">{request.message}</p>}
    </section>
  )
}
