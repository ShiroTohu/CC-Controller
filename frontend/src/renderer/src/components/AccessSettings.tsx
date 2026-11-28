import { useEffect, useRef } from 'react'
import GUI from 'lil-gui'
import { api } from '../lib/api'
import type { Account, LoginOptions } from '../lib/api'
import { guiIssuedKey, guiRequests, guiText } from '../lib/guiControls'
import { draggablePanel } from '../lib/draggablePanel'

interface Policy {
  registration_mode: string
  login_mode: string
  blocks_per_minute: number
  devices_per_user: number
  devices_per_org: number
  blocks_per_user: number
  blocks_per_org: number
}

interface Member {
  id: number
  username: string
  role: string
  enabled: boolean
}

export function AccessSettings({
  user,
  options,
  worldId,
  dimension,
  refresh,
  close,
  onLogout,
  onViewChange,
  compassXYZ,
  onCompassXYZChange,
  embedded = false
}: {
  user: Account
  options: LoginOptions
  worldId: number
  dimension: string
  refresh: () => Promise<void>
  close: () => void
  onLogout: () => void
  onViewChange: (worldId: number, dimension: string) => void
  compassXYZ: boolean
  onCompassXYZChange: (value: boolean) => void
  embedded?: boolean
}): React.JSX.Element {
  const container = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!container.current) return
    const gui = new GUI({ container: container.current, title: embedded ? 'Account settings' : 'Access settings (temporary)' })
    const stopDragging = embedded ? () => {} : draggablePanel(container.current, gui.$title)
    const requests = guiRequests(gui)
    const issued = guiIssuedKey(gui)
    const cleanupSecrets: (() => void)[] = []
    const positiveId = (value: number) => {
      if (!Number.isSafeInteger(value) || value < 1) throw new Error('Select a valid ID')
      return value
    }
    gui.add({ close }, 'close').name('Close settings')

    const account = gui.addFolder('Account')
    const identity = {
      username: user.username,
      organisation: user.organisation.name,
      role: user.role
    }
    guiText(account, identity, 'username', 'Username', { readOnly: true })
    guiText(account, identity, 'organisation', 'Organisation', { readOnly: true })
    guiText(account, identity, 'role', 'Role', { readOnly: true })
    const logoutControl = account
      .add(
        {
          logout: () =>
            requests.run(async () => {
              await api('/auth/logout', 'POST')
              onLogout()
            })
        },
        'logout'
      )
      .name('Log out')
    logoutControl.domElement.classList.add('logout-action')
    if (options.oidc_available && options.login_mode !== 'password') {
      account
        .add(
          {
            link: () =>
              requests.run(async () => {
                const result = await api<{ url: string }>('/auth/oidc/start', 'POST', {
                  link: true
                })
                if (requests.active()) window.location.assign(result.url)
              })
          },
          'link'
        )
        .name('Link my OIDC identity')
    }

    const view = gui.addFolder('World / dimension')
    view.add({ xyz: compassXYZ }, 'xyz').name('XYZ gizmo labels').onChange(onCompassXYZChange)
    const selection = { world: worldId, dimension }
    const worlds = Object.fromEntries(
      user.worlds.map((world) => [world.name + ` #${world.id}`, world.id])
    )
    view.add(selection, 'world', worlds).name('World')
    guiText(view, selection, 'dimension', 'Dimension', { maxLength: 100 })
    view
      .add(
        {
          apply: () =>
            requests.run(async () => {
              if (!/^[a-z0-9_.-]+:[a-z0-9_/.-]+$/.test(selection.dimension)) {
                throw new Error('Use a dimension such as minecraft:overworld')
              }
              onViewChange(positiveId(selection.world), selection.dimension)
            })
        },
        'apply'
      )
      .name('Apply world / dimension')

    const mint = async (body: unknown) => {
      const result = await api<{ key: string; expires_at: number }>(
        '/enrollment-keys',
        'POST',
        body
      )
      if (requests.active()) issued.show(result)
    }
    gui
      .add({ enroll: () => requests.run(() => mint({ world_id: worldId, dimension })) }, 'enroll')
      .name('Generate turtle key (30 min)')
    gui
      .add(
        {
          revokeKeys: () =>
            requests.run(async () => {
              await api('/enrollment-keys/revoke', 'POST')
              issued.clear()
            })
        },
        'revokeKeys'
      )
      .name('Cancel my unclaimed turtle keys')

    const devices = gui.addFolder('Turtle credentials')
    void api<{ id: number; label: string }[]>(
      `/computers/?world_id=${worldId}&dimension=${encodeURIComponent(dimension)}`
    )
      .then((rows) => {
        if (!requests.active()) return
        if (!rows.length) {
          guiText(devices, { note: 'No turtles in this view' }, 'note', 'Turtles', {
            readOnly: true
          })
          return
        }
        const device = { id: rows[0].id, confirmRevoke: false }
        devices
          .add(
            device,
            'id',
            Object.fromEntries(rows.map((row) => [`${row.label || 'Turtle'} #${row.id}`, row.id]))
          )
          .name('Turtle')
          .onChange(() => {
            device.confirmRevoke = false
            confirm.updateDisplay()
          })
        devices
          .add(
            { replace: () => requests.run(() => mint({ computer_id: positiveId(device.id) })) },
            'replace'
          )
          .name('Replacement enrollment key')
        const confirm = devices.add(device, 'confirmRevoke').name('Confirm revocation')
        devices
          .add(
            {
              revoke: () =>
                requests.run(async () => {
                  if (!device.confirmRevoke) throw new Error('Tick Confirm revocation first')
                  await api(`/devices/${positiveId(device.id)}/revoke`, 'POST')
                  device.confirmRevoke = false
                  confirm.updateDisplay()
                  issued.clear()
                })
            },
            'revoke'
          )
          .name('Revoke credential')
      })
      .catch((error) => requests.message(error.message))

    if (user.role === 'owner' || user.role === 'admin') {
      const folder = gui.addFolder('Organisation sharing')
      const org = {
        share_map: user.organisation.share_map,
        share_turtles: user.organisation.share_turtles,
        share_control: user.organisation.share_control
      }
      folder.add(org, 'share_map').name('Share map')
      folder.add(org, 'share_turtles').name('Share turtles / logs')
      folder.add(org, 'share_control').name('Share turtle control')
      folder
        .add(
          {
            save: () =>
              requests.run(async () => {
                await api('/auth/organisation', 'PUT', org)
                await refresh()
              })
          },
          'save'
        )
        .name('Save sharing settings')

      const invite = gui.addFolder('Create invitation').close()
      const invitation = { role: 'member' }
      invite
        .add(invitation, 'role', user.role === 'owner' ? ['member', 'admin'] : ['member'])
        .name('Role')
      invite
        .add(
          {
            issue: () =>
              requests.run(async () => {
                const result = await api<{ key: string; expires_at: number }>(
                  '/auth/invitations',
                  'POST',
                  invitation
                )
                if (requests.active()) issued.show(result)
              })
          },
          'issue'
        )
        .name('Create invitation')
        .disable(options.registration_mode === 'admin')
      if (options.registration_mode === 'admin') {
        guiText(invite, { note: 'Invitations disabled by server policy' }, 'note', 'Policy', {
          readOnly: true
        })
      }

      const reset = gui.addFolder('Issue password-reset key').close()
      const membersFolder = gui.addFolder('Manage member role/status').close()
      void api<Member[]>('/auth/members')
        .then((members) => {
          if (!requests.active()) return
          if (members.length) {
            const target = { user: members[0].id }
            reset
              .add(
                target,
                'user',
                Object.fromEntries(
                  members.map((member) => [`${member.username} #${member.id}`, member.id])
                )
              )
              .name('User')
            reset
              .add(
                {
                  issue: () =>
                    requests.run(async () => {
                      const result = await api<{ key: string; expires_at: number }>(
                        `/auth/password-reset/${positiveId(target.user)}`,
                        'POST'
                      )
                      if (requests.active()) issued.show(result)
                    })
                },
                'issue'
              )
              .name('Issue reset key')
          }
          const editable =
            user.role === 'owner' ? members : members.filter((member) => member.role === 'member')
          if (!editable.length) {
            guiText(membersFolder, { note: 'No manageable members' }, 'note', 'Members', {
              readOnly: true
            })
            return
          }
          const member = {
            user: editable[0].id,
            role: editable[0].role,
            enabled: editable[0].enabled
          }
          membersFolder
            .add(
              member,
              'user',
              Object.fromEntries(editable.map((row) => [`${row.username} #${row.id}`, row.id]))
            )
            .name('User')
            .onChange(() => {
              const selected = editable.find((row) => row.id === member.user)
              if (selected) {
                member.role = selected.role
                member.enabled = selected.enabled
              }
              role.updateDisplay()
              enabled.updateDisplay()
            })
          const role = membersFolder
            .add(member, 'role', user.role === 'owner' ? ['member', 'admin', 'owner'] : ['member'])
            .name('Role')
          const enabled = membersFolder.add(member, 'enabled').name('Account enabled')
          membersFolder
            .add(
              {
                save: () =>
                  requests.run(async () => {
                    await api(`/auth/members/${positiveId(member.user)}`, 'PUT', {
                      role: member.role,
                      enabled: member.enabled
                    })
                    await refresh()
                  })
              },
              'save'
            )
            .name('Save member')
        })
        .catch((error) => requests.message(error.message))

      const worldsFolder = gui.addFolder('Create world').close()
      const world = { name: '' }
      const name = guiText(worldsFolder, world, 'name', 'World name', { maxLength: 120 })
      worldsFolder
        .add(
          {
            create: () =>
              requests.run(async () => {
                await api('/auth/worlds', 'POST', { name: world.name })
                world.name = ''
                name.updateDisplay()
                await refresh()
              })
          },
          'create'
        )
        .name('Create world')
    }

    if (user.is_server_admin) {
      const create = gui.addFolder('Create user account').close()
      const userFields = { username: '', password: '', organisation: 0, role: 'member' }
      guiText(create, userFields, 'username', 'Username', {
        maxLength: 64,
        ariaLabel: 'New account username'
      })
      const password = guiText(create, userFields, 'password', 'Initial password', {
        secret: true,
        maxLength: 256
      })
      const clearPassword = () => {
        userFields.password = ''
        password.updateDisplay()
      }
      cleanupSecrets.push(clearPassword)
      create.add(userFields, 'organisation', 0, undefined, 1).name('Organisation ID (0 = new)')
      create.add(userFields, 'role', ['member', 'admin', 'owner']).name('Role')
      create
        .add(
          {
            create: () =>
              requests.run(async () => {
                const secret = userFields.password
                clearPassword()
                if (secret.length < 12)
                  throw new Error('Password must contain at least 12 characters')
                await api('/auth/users', 'POST', {
                  username: userFields.username.trim().toLowerCase(),
                  password: secret,
                  org_id:
                    userFields.organisation === 0 ? null : positiveId(userFields.organisation),
                  role: userFields.role
                })
                userFields.username = ''
                create.controllersRecursive().forEach((controller) => controller.updateDisplay())
              })
          },
          'create'
        )
        .name('Create user')

      const binding = gui.addFolder('Bind an OIDC subject to user').close()
      const identity = { user: 0, subject: '' }
      binding.add(identity, 'user', 1, undefined, 1).name('User ID')
      const subject = guiText(binding, identity, 'subject', 'OIDC subject (not email)', {
        maxLength: 255
      })
      binding
        .add(
          {
            bind: () =>
              requests.run(async () => {
                await api(`/auth/oidc/users/${positiveId(identity.user)}`, 'POST', {
                  subject: identity.subject
                })
                identity.subject = ''
                subject.updateDisplay()
              })
          },
          'bind'
        )
        .name('Bind identity')
        .disable(!options.oidc_available)

      void api<Policy>('/auth/server')
        .then((config) => {
          if (!requests.active()) return
          const server = gui.addFolder('Server policy').close()
          server
            .add(config, 'registration_mode', ['admin', 'invite', 'public'])
            .name('Registration')
          server.add(config, 'login_mode', ['password', 'both', 'oidc']).name('Login methods')
          const blockRate = server
            .add(config, 'blocks_per_minute', 1, 600000, 1)
            .name('Block observations/min/turtle')
          blockRate.domElement.title =
            'Upload rate, not map size. A survey sends up to 6 observations. User/org rates are 5×/20× this value. Try 30000 for fast-tick servers; tune to server capacity. Save to apply without restarting.'
          for (const key of [
            'devices_per_user',
            'devices_per_org',
            'blocks_per_user',
            'blocks_per_org'
          ] as const) {
            server
              .add(config, key)
              .min(key.startsWith('blocks_per_') ? 100 : 1)
              .step(1)
          }
          server
            .add(
              {
                save: () =>
                  requests.run(async () => {
                    await api('/auth/server', 'PUT', config)
                    await refresh()
                  })
              },
              'save'
            )
            .name('Save server policy')
        })
        .catch((error) => requests.message(error.message))
    }

    return () => {
      stopDragging()
      requests.dispose()
      issued.clear()
      cleanupSecrets.forEach((clear) => clear())
      gui.destroy()
    }
  }, [
    user,
    options,
    worldId,
    dimension,
    refresh,
    close,
    onLogout,
    onViewChange,
    compassXYZ,
    onCompassXYZChange,
    embedded
  ])

  return (
    <section
      id="access-settings"
      ref={container}
      className={embedded ? 'settings-content' : 'gui-panel'}
      aria-label="Access settings"
    />
  )
}
