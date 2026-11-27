import { useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../lib/api'
import type { Account, LoginOptions } from '../lib/api'
import { AccountTools } from './AccountTools'

export function Login({
  options,
  onLogin
}: {
  options: LoginOptions
  onLogin: (user: Account) => void
}): React.JSX.Element {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [tools, setTools] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    const secret = password
    setPassword('')
    try {
      onLogin(await api<Account>('/auth/login', 'POST', { username, password: secret }))
    } catch (error) {
      setMessage((error as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const oidc = async () => {
    setBusy(true)
    try {
      const result = await api<{ url: string }>('/auth/oidc/start', 'POST', {})
      window.location.assign(result.url)
    } catch (error) {
      setMessage((error as Error).message)
      setBusy(false)
    }
  }

  return (
    <main className="login-page">
      <section className="sign-in" aria-label="Sign in">
        <h1>CC-Controller</h1>
        {options.setup_required && (
          <p>
            Server setup is required. Run the local bootstrap command documented in
            docs/authentication.md.
          </p>
        )}
        {options.login_mode !== 'oidc' && (
          <form onSubmit={submit}>
            <label>
              Username
              <input
                name="username"
                autoComplete="username"
                value={username}
                maxLength={64}
                onChange={(event) => setUsername(event.target.value.toLowerCase())}
                required
              />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                maxLength={256}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
            <button disabled={busy || options.setup_required} type="submit">
              Log in
            </button>
          </form>
        )}
        {options.oidc_available && options.login_mode !== 'password' && (
          <button type="button" disabled={busy || options.setup_required} onClick={oidc}>
            Continue with OpenID Connect
          </button>
        )}
        {message && <p role="status">{message}</p>}
        {!options.setup_required && (
          <button onClick={() => setTools((open) => !open)}>
            {tools ? 'Close account tools' : 'Account tools'}
          </button>
        )}
        {tools && <AccountTools options={options} />}
      </section>
    </main>
  )
}
