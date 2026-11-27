import { useCallback, useEffect, useState } from 'react'
import Map from './components/Map'
import { Login } from './components/Login'
import { AccessSettings } from './components/AccessSettings'
import { api } from './lib/api'
import type { Account, LoginOptions } from './lib/api'

function App(): React.JSX.Element {
  const [user, setUser] = useState<Account | null>(null)
  const [options, setOptions] = useState<LoginOptions | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState(false)
  const [worldId, setWorldId] = useState(0)
  const [dimension, setDimension] = useState('minecraft:overworld')
  const [dimensionInput, setDimensionInput] = useState('minecraft:overworld')
  const refresh = useCallback(async () => {
    const [account, choices] = await Promise.all([
      api<Account>('/auth/me'),
      api<LoginOptions>('/auth/options')
    ])
    setUser(account)
    setOptions(choices)
    setWorldId((current) =>
      account.worlds.some((world) => world.id === current) ? current : account.worlds[0]?.id || 0
    )
  }, [])

  useEffect(() => {
    if (window.location.protocol === 'file:') {
      setError(
        'Authenticated desktop use requires CC_CONTROLLER_URL pointing to the hosted website (for local development: http://localhost:5173).'
      )
      setLoading(false)
      return
    }
    let stopped = false
    const expired = () => {
      setUser(null)
      setSettings(false)
    }
    const update = () => {
      void refresh().catch(() => expired())
    }
    window.addEventListener('cc-auth-expired', expired)
    window.addEventListener('cc-auth-refresh', update)
    void api<LoginOptions>('/auth/options')
      .then(async (choices) => {
        if (stopped) return
        setOptions(choices)
        try {
          await refresh()
        } catch {
          /* An anonymous visitor should see login. */
        }
      })
      .catch((reason) => {
        if (!stopped) setError(reason.message)
      })
      .finally(() => {
        if (!stopped) setLoading(false)
      })
    return () => {
      stopped = true
      window.removeEventListener('cc-auth-expired', expired)
      window.removeEventListener('cc-auth-refresh', update)
    }
  }, [refresh])

  if (loading) return <main className="login-page">Connecting…</main>
  if (!options)
    return (
      <main className="login-page">
        <p role="alert">{error || 'Server unavailable'}</p>
        <button onClick={() => window.location.reload()}>Retry</button>
      </main>
    )
  if (!user)
    return (
      <Login
        options={options}
        onLogin={(account) => {
          setUser(account)
          setWorldId(account.worlds[0]?.id || 0)
        }}
      />
    )
  return (
    <div className="authenticated-app">
      <header className="account-bar">
        <span>
          {user.username} · {user.organisation.name}
        </span>
        <label>
          World{' '}
          <select value={worldId} onChange={(event) => setWorldId(Number(event.target.value))}>
            {user.worlds.map((world) => (
              <option key={world.id} value={world.id}>
                {world.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Dimension{' '}
          <input
            aria-label="Dimension"
            value={dimensionInput}
            maxLength={100}
            onChange={(event) => setDimensionInput(event.target.value)}
          />
        </label>
        <button
          onClick={() => {
            if (!/^[a-z0-9_.-]+:[a-z0-9_/.-]+$/.test(dimensionInput)) {
              setError('Use a dimension such as minecraft:overworld')
              return
            }
            setError('')
            setDimension(dimensionInput)
          }}
        >
          Apply dimension
        </button>
        <button onClick={() => setSettings((open) => !open)}>Access settings</button>
        <button
          onClick={() =>
            void api('/auth/logout', 'POST')
              .then(() => {
                setUser(null)
                setSettings(false)
              })
              .catch((reason) => setError(reason.message))
          }
        >
          Log out
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="authenticated-map">
        <Map key={`${user.id}:${worldId}:${dimension}`} worldId={worldId} dimension={dimension} />
      </div>
      {settings && (
        <AccessSettings
          user={user}
          options={options}
          worldId={worldId}
          dimension={dimension}
          refresh={refresh}
          close={() => setSettings(false)}
        />
      )}
    </div>
  )
}

export default App
