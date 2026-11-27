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
  const [compassXYZ, setCompassXYZ] = useState(true)
  const [worldId, setWorldId] = useState(0)
  const [dimension, setDimension] = useState('minecraft:overworld')
  const closeSettings = useCallback(() => setSettings(false), [])
  const logout = useCallback(() => {
    setUser(null)
    setSettings(false)
  }, [])
  const changeView = useCallback((world: number, dimension: string) => {
    setWorldId(world)
    setDimension(dimension)
  }, [])
  const login = useCallback((account: Account) => {
    setUser(account)
    setWorldId(account.worlds[0]?.id || 0)
  }, [])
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
  if (!user) return <Login options={options} onLogin={login} />
  return (
    <div className="authenticated-app">
      {!settings && (
        <button className="access-settings-toggle" onClick={() => setSettings(true)}>
          Access settings
        </button>
      )}
      <div className="authenticated-map">
        <Map
          key={`${user.id}:${worldId}:${dimension}`}
          worldId={worldId}
          dimension={dimension}
          compassXYZ={compassXYZ}
        />
      </div>
      {settings && (
        <AccessSettings
          user={user}
          options={options}
          worldId={worldId}
          dimension={dimension}
          refresh={refresh}
          close={closeSettings}
          onLogout={logout}
          onViewChange={changeView}
          compassXYZ={compassXYZ}
          onCompassXYZChange={setCompassXYZ}
        />
      )}
    </div>
  )
}

export default App
