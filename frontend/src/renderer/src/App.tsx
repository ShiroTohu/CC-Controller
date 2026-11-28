import { useCallback, useEffect, useState } from 'react'
import Map from './components/Map'
import { Login } from './components/Login'
import { AccessSettings } from './components/AccessSettings'
import { SidebarAccountBar } from './components/SidebarAccountBar'
import { api } from './lib/api'
import type { Account, LoginOptions } from './lib/api'

function App(): React.JSX.Element {
  const [user, setUser] = useState<Account | null>(null)
  const [options, setOptions] = useState<LoginOptions | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [compassXYZ, setCompassXYZ] = useState(true)
  const [worldId, setWorldId] = useState(0)
  const [dimension, setDimension] = useState('minecraft:overworld')
  const closeSettings = useCallback(() => setSettings(false), [])
  const logout = useCallback(() => {
    setUser(null)
    setSettings(false)
    setLoginOpen(false)
  }, [])
  const changeView = useCallback((world: number, dimension: string) => {
    setWorldId(world)
    setDimension(dimension)
  }, [])
  const login = useCallback((account: Account) => {
    setUser(account)
    setLoginOpen(false)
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
    const expired = (): void => {
      setUser(null)
      setSettings(false)
    }
    const update = (): void => {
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
      <main className="signed-out-app">
        <aside className="signed-out-sidebar" aria-label="Account sidebar">
          {loginOpen ? <Login options={options} onLogin={login} /> : <p>Log in to view devices.</p>}
          <SidebarAccountBar
            signedIn={false}
            open={loginOpen}
            onOpen={() => setLoginOpen((open) => !open)}
          />
        </aside>
      </main>
    )
  return (
    <div className="authenticated-app">
      <div className="authenticated-map">
        <Map
          key={`${user.id}:${worldId}:${dimension}`}
          worldId={worldId}
          dimension={dimension}
          compassXYZ={compassXYZ}
          onAccount={() => setSettings((open) => !open)}
          accountOpen={settings}
          controlUserId={user.id}
          accountUsername={user.username}
          sharedControl={user.organisation.share_control}
          worlds={user.worlds}
          onWorldChange={(world) => changeView(world, dimension)}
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
