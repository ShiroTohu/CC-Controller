import { useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../lib/api'
import type { Account, LoginOptions } from '../lib/api'

export function Login({
  options,
  onLogin
}: {
  options: LoginOptions
  onLogin: (user: Account) => void
}): React.JSX.Element {
  const [mode, setMode] = useState('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [key, setKey] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      if (mode === 'login')
        onLogin(await api<Account>('/auth/login', 'POST', { username, password }))
      else if (mode === 'register') {
        await api('/auth/register', 'POST', { username, password, invitation: key || null })
        setMode('login')
        setMessage('Account created. You can now log in.')
      } else {
        await api('/auth/password/reset', 'POST', { key, password })
        setMode('login')
        setMessage('Password reset. You can now log in.')
      }
      setPassword('')
      setKey('')
    } catch (error) {
      setMessage((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const oidc = async () => {
    setBusy(true)
    try {
      const result = await api<{ url: string }>('/auth/oidc/start', 'POST', {
        username: username || null,
        invitation: key || null
      })
      window.location.assign(result.url)
    } catch (error) {
      setMessage((error as Error).message)
      setBusy(false)
    }
  }
  return (
    <main className="login-page">
      <form className="account-form" onSubmit={submit}>
        <h1>CC-Controller</h1>
        {options.setup_required && (
          <p>
            Server setup is required. An administrator must run the local bootstrap command
            documented in docs/authentication.md.
          </p>
        )}
        <label>
          Account action
          <select
            value={mode}
            onChange={(event) => {
              setMode(event.target.value)
              setMessage('')
            }}
          >
            <option value="login">Log in</option>
            {options.registration_mode !== 'admin' && (
              <option value="register">Create account</option>
            )}
            <option value="reset">Reset password with administrator key</option>
          </select>
        </label>
        {mode !== 'reset' && (
          <label>
            Username
            <input
              name="username"
              autoComplete="username"
              value={username}
              maxLength={64}
              onChange={(event) => setUsername(event.target.value.toLowerCase())}
              required={options.login_mode !== 'oidc'}
            />
          </label>
        )}
        {(mode === 'reset' || mode === 'register') && (
          <label>
            {mode === 'reset' ? 'Password-reset key' : 'Invitation key'}
            <input
              type="password"
              autoComplete="off"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              required={mode === 'reset' || options.registration_mode === 'invite'}
            />
          </label>
        )}
        {options.login_mode !== 'oidc' || mode === 'reset' ? (
          <>
            <label>
              Password
              <input
                name="password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                minLength={mode === 'login' ? 1 : 12}
                maxLength={256}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
            <button disabled={busy || options.setup_required} type="submit">
              {mode === 'login'
                ? 'Log in'
                : mode === 'register'
                  ? 'Create account'
                  : 'Reset password'}
            </button>
          </>
        ) : (
          <p>This server uses OpenID Connect.</p>
        )}
        {options.oidc_available && options.login_mode !== 'password' && mode !== 'reset' && (
          <button type="button" disabled={busy} onClick={oidc}>
            Continue with OpenID Connect
          </button>
        )}
        {message && <p role="status">{message}</p>}
        {options.registration_mode === 'admin' && (
          <small>Accounts are created by the server administrator.</small>
        )}
      </form>
    </main>
  )
}
