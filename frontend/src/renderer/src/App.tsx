import { useCallback, useEffect, useRef, useState } from 'react'
import Map from './components/Map'
import { SignedOutWorkspace } from './components/SignedOutWorkspace'
import { SettingsModal } from './components/SettingsModal'
import { api } from './lib/api'
import type { Account, LoginOptions } from './lib/api'
import { controllerOrigin } from './lib/apiServer'
import type { WorkspaceView } from './lib/workspace'
import { ServerConnection } from './components/ServerConnection'
import { matchesKeybind } from './lib/keybinds'

interface WorldView {
  worldId: number
  dimension: string
}

interface Session {
  account: Account
  viewKey: string
  view: WorldView
}

const OVERWORLD = 'minecraft:overworld'
const noWorld = { worldId: 0, dimension: OVERWORLD }

function readWorldView(key: string): Partial<WorldView> | null {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

function App(): React.JSX.Element {
  const [session, setSession] = useState<Session | null>(null)
  const user = session?.account
  const { worldId, dimension } = session?.view ?? noWorld
  const [options, setOptions] = useState<LoginOptions | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState(false)
  const [loginOpen, setLoginOpen] = useState(true)
  const [compassXYZ, setCompassXYZ] = useState(true)
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('viewport')
  const [codeDraft, setCodeDraft] = useState('')
  const workspaceOwner = useRef<string | null>(null)
  const workspaceEpoch = useRef(0)
  const resetWorkspace = useCallback((): void => {
    workspaceEpoch.current++
    setWorkspaceView('viewport')
    setCodeDraft('')
  }, [])
  const closeSettings = useCallback(() => setSettings(false), [])
  const logout = useCallback(() => {
    workspaceOwner.current = null
    resetWorkspace()
    setSession(null)
    setSettings(false)
    setLoginOpen(true)
  }, [resetWorkspace])
  const changeView = useCallback((worldId: number, dimension: string) => {
    setSession((current) =>
      current?.account.worlds.some((world) => world.id === worldId)
        ? { ...current, view: { worldId, dimension } }
        : current
    )
  }, [])
  const acceptAccount = useCallback(
    (account: Account) => {
      const viewKey = `cc-controller.last-world.v1:${JSON.stringify([
        controllerOrigin(),
        account.organisation.id,
        account.id
      ])}`
      if (workspaceOwner.current !== null && workspaceOwner.current !== viewKey) resetWorkspace()
      workspaceOwner.current = viewKey
      const saved = readWorldView(viewKey)
      setSession((current) => {
        const preferred = current?.viewKey === viewKey ? current.view : saved
        const world = account.worlds.find(({ id }) => id === preferred?.worldId)
        const dimension = preferred?.dimension
        const view = {
          worldId: world?.id ?? account.worlds[0]?.id ?? 0,
          dimension:
            world &&
            typeof dimension === 'string' &&
            dimension.length <= 100 &&
            /^[a-z0-9_.-]+:[a-z0-9_/.-]+$/.test(dimension)
              ? dimension
              : OVERWORLD
        }
        return { account, viewKey, view }
      })
    },
    [resetWorkspace]
  )
  const login = useCallback(
    (account: Account) => {
      acceptAccount(account)
      setLoginOpen(false)
    },
    [acceptAccount]
  )
  const refresh = useCallback(async () => {
    const owner = workspaceOwner.current
    const epoch = workspaceEpoch.current
    const [account, choices] = await Promise.all([
      api<Account>('/auth/me'),
      api<LoginOptions>('/auth/options')
    ])
    if (workspaceOwner.current !== owner || workspaceEpoch.current !== epoch) return
    acceptAccount(account)
    setOptions(choices)
  }, [acceptAccount])
  const restoreWorld = useCallback(
    async (world: number, nextDimension: string): Promise<void> => {
      const owner = workspaceOwner.current
      const epoch = workspaceEpoch.current
      await refresh()
      if (workspaceOwner.current === owner && workspaceEpoch.current === epoch)
        changeView(world, nextDimension)
    },
    [changeView, refresh]
  )

  const createWorld = useCallback(async (name: string, server_address?: string): Promise<void> => {
    const owner = workspaceOwner.current,
      epoch = workspaceEpoch.current
    if (owner === null) throw new Error('Log in to create a world.')
    const world = await api<Account['worlds'][number]>('/auth/worlds', 'POST', {
      name,
      server_address
    })
    if (workspaceOwner.current !== owner || workspaceEpoch.current !== epoch) return
    setSession((current) =>
      current?.viewKey === owner
        ? {
            ...current,
            account: {
              ...current.account,
              worlds: [...current.account.worlds.filter((row) => row.id !== world.id), world]
            },
            view: { worldId: world.id, dimension: OVERWORLD }
          }
        : current
    )
  }, [])

  useEffect(() => {
    if (!session?.view.worldId) return
    try {
      window.localStorage.setItem(session.viewKey, JSON.stringify(session.view))
    } catch {
      // World switching still works for the current session when storage is blocked.
    }
  }, [session])

  useEffect(() => {
    const cycleWorkspace = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        (!matchesKeybind('workspace.previous', event) &&
          !matchesKeybind('workspace.next', event)) ||
        document.querySelector('[role="dialog"], [role="alertdialog"]')
      )
        return
      if (
        event.target instanceof Element &&
        event.target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'
        ) &&
        !(event.ctrlKey && ['PageUp', 'PageDown'].includes(event.code))
      )
        return
      event.preventDefault()
      event.stopPropagation()
      const views: WorkspaceView[] = ['viewport', 'code-editor', 'log-manager']
      const step = matchesKeybind('workspace.next', event) ? 1 : -1
      const next = views[(views.indexOf(workspaceView) + step + views.length) % views.length]
      setWorkspaceView(next)
      requestAnimationFrame(() =>
        document.querySelector<HTMLButtonElement>(`[data-workspace-view="${next}"]`)?.focus()
      )
    }
    window.addEventListener('keydown', cycleWorkspace, true)
    return () => window.removeEventListener('keydown', cycleWorkspace, true)
  }, [workspaceView])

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
      workspaceOwner.current = null
      resetWorkspace()
      setSession(null)
      setSettings(false)
      setLoginOpen(true)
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
  }, [refresh, resetWorkspace])

  if (loading)
    return (
      <main className="login-page">
        <p>Connecting…</p>
        <ServerConnection />
      </main>
    )
  if (!options)
    return (
      <main className="login-page">
        <p role="alert">{error || 'Server unavailable'}</p>
        <button onClick={() => window.location.reload()}>Retry</button>
        <ServerConnection />
      </main>
    )
  if (!user)
    return (
      <SignedOutWorkspace
        options={options}
        loginOpen={loginOpen}
        onToggleLogin={() => setLoginOpen((open) => !open)}
        onLoginOpenChange={setLoginOpen}
        onLogin={login}
        workspaceView={workspaceView}
        onWorkspaceViewChange={setWorkspaceView}
        codeDraft={codeDraft}
        onCodeDraftChange={setCodeDraft}
      />
    )
  const sharedMap = user.organisation.share_map || user.role === 'owner' || user.role === 'admin'
  return (
    <div className="authenticated-app">
      <div className="authenticated-map">
        <Map
          key={JSON.stringify([user.organisation.id, user.id, worldId, dimension, sharedMap])}
          worldId={worldId}
          dimension={dimension}
          compassXYZ={compassXYZ}
          onAccount={() => setSettings((open) => !open)}
          accountOpen={settings}
          controlUserId={user.id}
          canManageAllDevices={user.role === 'owner' || user.role === 'admin'}
          organisationId={user.organisation.id}
          accountUsername={user.username}
          onLogout={logout}
          onRestoreWorld={restoreWorld}
          onCompassXYZChange={setCompassXYZ}
          sharedControl={user.organisation.share_control}
          worlds={user.worlds}
          onCreateWorld={user.role === 'owner' || user.role === 'admin' ? createWorld : undefined}
          onWorldChange={(world) => changeView(world, dimension)}
          workspaceView={workspaceView}
          onWorkspaceViewChange={setWorkspaceView}
          codeDraft={codeDraft}
          onCodeDraftChange={setCodeDraft}
        />
      </div>
      {settings && (
        <SettingsModal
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
