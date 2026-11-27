import { useEffect, useRef, useState } from 'react'
import GUI from 'lil-gui'
import { api } from '../lib/api'
import type { Account, LoginOptions } from '../lib/api'

interface Policy {
  registration_mode: string
  login_mode: string
  blocks_per_minute: number
  devices_per_user: number
  devices_per_org: number
  blocks_per_user: number
  blocks_per_org: number
}

export function AccessSettings({
  user,
  options,
  worldId,
  dimension,
  refresh,
  close
}: {
  user: Account
  options: LoginOptions
  worldId: number
  dimension: string
  refresh: () => Promise<void>
  close: () => void
}): React.JSX.Element {
  const container = useRef<HTMLDivElement>(null)
  const [message, setMessage] = useState('')
  const [issued, setIssued] = useState<{ key: string; expires_at: number } | null>(null)
  const [form, setForm] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [identifier, setIdentifier] = useState('')
  const [role, setRole] = useState('member')
  const [enabled, setEnabled] = useState(true)
  const administrator = user.role === 'owner' || user.role === 'admin'

  useEffect(() => {
    setIssued(null)
  }, [worldId, dimension])

  useEffect(() => {
    if (!issued) return
    const timer = setTimeout(
      () => setIssued(null),
      Math.max(1, issued.expires_at * 1000 - Date.now())
    )
    return () => clearTimeout(timer)
  }, [issued])

  useEffect(() => {
    if (!container.current) return
    let stopped = false
    const gui = new GUI({ container: container.current, title: 'Access settings (temporary)' })
    const report = async (action: () => Promise<unknown>) => {
      try {
        await action()
        if (!stopped) setMessage('Saved.')
      } catch (error) {
        if (!stopped) setMessage((error as Error).message)
      }
    }
    const mint = async (body: unknown) => {
      const result = await api<{ key: string; expires_at: number }>(
        '/enrollment-keys',
        'POST',
        body
      )
      if (!stopped) setIssued(result)
    }
    const actions = {
      revokeKeys: () =>
        report(async () => {
          await api('/enrollment-keys/revoke', 'POST')
          setIssued(null)
        }),
      enroll: () => report(() => mint({ world_id: worldId, dimension })),
      invite: () => setForm('invite'),
      createUser: () => setForm('user'),
      reset: () => setForm('reset'),
      member: () => setForm('member'),
      world: () => setForm('world'),
      bindOIDC: () => setForm('oidc'),
      linkOIDC: () =>
        report(async () => {
          const result = await api<{ url: string }>('/auth/oidc/start', 'POST', { link: true })
          window.location.assign(result.url)
        })
    }
    gui.add(actions, 'enroll').name('Generate turtle key (30 min)')
    gui.add(actions, 'revokeKeys').name('Cancel my unclaimed turtle keys')
    if (options.oidc_available && options.login_mode !== 'password')
      gui.add(actions, 'linkOIDC').name('Link my OIDC identity')
    const devices = gui.addFolder('Turtle credentials')
    const selection = {
      device: '',
      reEnroll: () =>
        report(() => {
          if (!selection.device) throw new Error('Select a turtle')
          return mint({ computer_id: Number(selection.device) })
        }),
      revoke: () =>
        report(async () => {
          if (!selection.device || !window.confirm('Revoke this turtle credential?')) return
          await api(`/devices/${selection.device}/revoke`, 'POST')
        })
    }
    void api<{ id: number; label: string; owner_id?: number }[]>(
      `/computers/?world_id=${worldId}&dimension=${encodeURIComponent(dimension)}`
    )
      .then((rows) => {
        if (stopped) return
        const choices = Object.fromEntries(
          rows.map((row) => [`${row.label || 'Turtle'} #${row.id}`, String(row.id)])
        )
        selection.device = Object.values(choices)[0] || ''
        devices.add(selection, 'device', choices).name('Turtle')
        devices.add(selection, 'reEnroll').name('Replacement enrollment key')
        devices.add(selection, 'revoke').name('Revoke credential')
      })
      .catch((error) => {
        if (!stopped) setMessage(error.message)
      })
    if (administrator) {
      const org = {
        share_map: user.organisation.share_map,
        share_turtles: user.organisation.share_turtles,
        share_control: user.organisation.share_control
      }
      const folder = gui.addFolder('Organisation sharing')
      for (const key of ['share_map', 'share_turtles', 'share_control'] as const) {
        folder.add(org, key).onChange(() =>
          report(async () => {
            await api('/auth/organisation', 'PUT', org)
            await refresh()
          })
        )
      }
      gui.add(actions, 'invite').name('Create invitation')
      gui.add(actions, 'reset').name('Issue password-reset key')
      gui.add(actions, 'member').name('Manage member role/status')
      gui.add(actions, 'world').name('Create world')
      void api<{ id: number; username: string; role: string; enabled: boolean }[]>('/auth/members')
        .then((members) => {
          if (!stopped)
            setMessage(
              'Members: ' +
                members
                  .map(
                    (member) =>
                      `${member.username} #${member.id} (${member.role}${member.enabled ? '' : ', disabled'})`
                  )
                  .join(', ')
            )
        })
        .catch((error) => {
          if (!stopped) setMessage(error.message)
        })
    }
    if (user.is_server_admin) {
      gui.add(actions, 'createUser').name('Create user account')
      gui.add(actions, 'bindOIDC').name('Bind an OIDC subject to user')
      void api<Policy>('/auth/server')
        .then((config) => {
          if (stopped) return
          const server = gui.addFolder('Server policy')
          const save = () =>
            report(async () => {
              await api('/auth/server', 'PUT', config)
              await refresh()
            })
          server.add(config, 'registration_mode', ['admin', 'invite', 'public']).onChange(save)
          server.add(config, 'login_mode', ['password', 'both', 'oidc']).onChange(save)
          for (const key of [
            'blocks_per_minute',
            'devices_per_user',
            'devices_per_org',
            'blocks_per_user',
            'blocks_per_org'
          ] as const) {
            server.add(config, key).min(1).step(1).onFinishChange(save)
          }
        })
        .catch((error) => {
          if (!stopped) setMessage(error.message)
        })
    }
    return () => {
      stopped = true
      gui.destroy()
    }
  }, [user, options, worldId, dimension, refresh])

  const submit = async () => {
    setMessage('')
    try {
      if (form === 'user') {
        await api('/auth/users', 'POST', {
          username: name,
          password,
          org_id: identifier ? Number(identifier) : null,
          role
        })
      } else if (form === 'invite') {
        setIssued(await api('/auth/invitations', 'POST', { role }))
      } else if (form === 'reset') {
        setIssued(await api(`/auth/password-reset/${Number(identifier)}`, 'POST'))
      } else if (form === 'member') {
        await api(`/auth/members/${Number(identifier)}`, 'PUT', { role, enabled })
      } else if (form === 'world') {
        await api('/auth/worlds', 'POST', { name })
      } else if (form === 'oidc') {
        await api(`/auth/oidc/users/${Number(identifier)}`, 'POST', { subject: name })
      }
      setPassword('')
      setName('')
      setIdentifier('')
      setForm('')
      setMessage('Saved.')
      await refresh()
    } catch (error) {
      setMessage((error as Error).message)
    }
  }

  return (
    <section className="access-settings" aria-label="Access settings">
      <button onClick={close}>Close settings</button>
      <div ref={container} />
      {issued && (
        <div className="issued-key">
          <strong>Single-use key</strong>
          <input
            aria-label="Generated single-use key"
            readOnly
            value={issued.key}
            autoComplete="off"
          />
          <small>
            Expires {new Date(issued.expires_at * 1000).toLocaleString()}. Store privately.
          </small>
          <button onClick={() => setIssued(null)}>Hide key</button>
        </div>
      )}
      {form && (
        <form
          className="account-form"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <strong>{form}</strong>
          {['user', 'world', 'oidc'].includes(form) && (
            <label>
              {form === 'oidc' ? 'OIDC subject (not email)' : 'Name / username'}
              <input value={name} onChange={(event) => setName(event.target.value)} required />
            </label>
          )}
          {form === 'user' && (
            <label>
              Initial password
              <input
                type="password"
                value={password}
                minLength={12}
                maxLength={256}
                autoComplete="new-password"
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
          )}
          {['user', 'reset', 'member', 'oidc'].includes(form) && (
            <label>
              {form === 'user' ? 'Organisation ID (blank creates private org)' : 'User ID'}
              <input
                type="number"
                min={1}
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                required={form !== 'user'}
              />
            </label>
          )}
          {['user', 'invite', 'member'].includes(form) && (
            <label>
              Role
              <select value={role} onChange={(event) => setRole(event.target.value)}>
                <option value="member">member</option>
                <option value="admin">admin</option>
                {form !== 'invite' && user.role === 'owner' && <option value="owner">owner</option>}
              </select>
            </label>
          )}
          {form === 'member' && (
            <label>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              Account enabled
            </label>
          )}
          <button type="submit">Submit</button>
          <button
            type="button"
            onClick={() => {
              setForm('')
              setPassword('')
            }}
          >
            Cancel
          </button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  )
}
