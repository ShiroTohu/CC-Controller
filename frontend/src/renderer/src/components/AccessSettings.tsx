import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import * as Collapsible from '@radix-ui/react-collapsible'
import * as Form from '@radix-ui/react-form'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import { IconChevronDown } from '@tabler/icons-react'
import { api } from '../lib/api'
import type { Account, LoginOptions } from '../lib/api'
import { isDimensionId } from '../lib/worldDimensions'
import { CopyInput } from './CopyInput'
import { MinecraftAppearance } from './MinecraftAppearance'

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
type IssuedKey = { key: string; expires_at: number }

function Section({
  title,
  children,
  open = false
}: {
  title: string
  children: ReactNode
  open?: boolean
}): React.JSX.Element {
  return (
    <Collapsible.Root className="settings-section" defaultOpen={open}>
      <h3>
        <Collapsible.Trigger>
          {title}
          <IconChevronDown size={16} aria-hidden="true" />
        </Collapsible.Trigger>
      </h3>
      <Collapsible.Content className="settings-section-content">{children}</Collapsible.Content>
    </Collapsible.Root>
  )
}

function Field({
  name,
  label,
  type = 'text',
  value,
  maxLength,
  min,
  max,
  required = true
}: {
  name: string
  label: string
  type?: string
  value?: string | number
  maxLength?: number
  min?: number
  max?: number
  required?: boolean
}): React.JSX.Element {
  return (
    <Form.Field name={name}>
      <Form.Label>{label}</Form.Label>
      <Form.Control asChild>
        <input
          type={type}
          defaultValue={value}
          required={required}
          maxLength={maxLength}
          min={min}
          max={max}
          step={type === 'number' ? 1 : undefined}
          autoComplete={type === 'password' ? 'new-password' : 'off'}
        />
      </Form.Control>
      <Form.Message match="valueMissing">Enter {label.toLowerCase()}.</Form.Message>
    </Form.Field>
  )
}

function Choice({
  name,
  label,
  choices,
  value
}: {
  name: string
  label: string
  choices: { value: string | number; label: string }[]
  value?: string | number
}): React.JSX.Element {
  return (
    <label className="settings-field">
      {label}
      <select name={name} defaultValue={value} required>
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
    </label>
  )
}
const choices = (values: string[]): { value: string; label: string }[] =>
  values.map((value) => ({ value, label: value }))
const text = (data: FormData, name: string): string => String(data.get(name) ?? '').trim()
function number(data: FormData, name: string, minimum = 1): number {
  const value = Number(data.get(name))
  if (!Number.isSafeInteger(value) || value < minimum)
    throw new Error('Enter a valid numeric ID or limit.')
  return value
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
  embedded = false,
  view = 'settings'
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
  view?: 'settings' | 'account'
}): React.JSX.Element {
  const admin = user.role === 'owner' || user.role === 'admin'
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const mounted = useRef(false)
  const [message, setMessage] = useState('')
  const [failure, setFailure] = useState(false)
  const [issued, setIssued] = useState<IssuedKey | null>(null)
  const [devices, setDevices] = useState<{ id: number; label: string }[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [policy, setPolicy] = useState<Policy | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [revision, setRevision] = useState(0)
  const [deviceId, setDeviceId] = useState('')
  const [memberId, setMemberId] = useState('')
  const editable =
    user.role === 'owner' ? members : members.filter((member) => member.role === 'member')
  const member = editable.find((row) => String(row.id) === memberId) ?? editable[0]
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    if (!issued) return
    const timer = window.setTimeout(
      () => setIssued(null),
      Math.max(1, issued.expires_at * 1000 - Date.now())
    )
    return () => window.clearTimeout(timer)
  }, [issued])
  useEffect(() => {
    let alive = true
    setIssued(null)
    setDevices([])
    setMembers([])
    setPolicy(null)
    setLoading(true)
    setLoadError('')
    const load = async (): Promise<void> => {
      const [rows, people, config] = await Promise.all([
        api<{ id: number; label: string }[]>(
          `/computers/?world_id=${worldId}&dimension=${encodeURIComponent(dimension)}`
        ),
        admin ? api<Member[]>('/auth/members') : Promise.resolve([]),
        user.is_server_admin ? api<Policy>('/auth/server') : Promise.resolve(null)
      ])
      if (!alive) return
      setDevices(rows)
      setDeviceId(String(rows[0]?.id ?? ''))
      setMembers(people)
      setMemberId('')
      setPolicy(config)
    }
    void load()
      .catch((error) => {
        if (alive) setLoadError(error instanceof Error ? error.message : 'Could not load settings.')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [worldId, dimension, admin, user.is_server_admin, revision])

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    if (inFlight.current || !mounted.current) return
    inFlight.current = true
    setBusy(true)
    setMessage('Working…')
    setFailure(false)
    try {
      await action()
      if (mounted.current) setMessage('Saved.')
    } catch (error) {
      if (mounted.current) {
        setFailure(true)
        setMessage(error instanceof Error ? error.message : 'Request failed.')
      }
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }
  const mint = async (path: string, body?: unknown): Promise<void> => {
    const result = await api<IssuedKey>(path, 'POST', body)
    if (mounted.current) setIssued(result)
  }
  const form = (
    label: string,
    action: (data: FormData, element: HTMLFormElement) => Promise<unknown>,
    children: ReactNode,
    disabled = false
  ): React.JSX.Element => (
    <Form.Root
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault()
        const element = event.currentTarget,
          data = new FormData(element)
        void run(() => action(data, element))
      }}
    >
      <fieldset disabled={busy || disabled}>
        {children}
        <Form.Submit asChild>
          <button type="submit">{label}</button>
        </Form.Submit>
      </fieldset>
    </Form.Root>
  )

  return (
    <section
      id="access-settings"
      className={`settings-content radix-settings ${embedded ? '' : 'settings-standalone'}`}
      aria-label="Access settings"
      aria-busy={busy}
    >
      {!embedded && (
        <button type="button" onClick={close}>
          Close settings
        </button>
      )}
      {message && (
        <p className="settings-feedback" role={failure ? 'alert' : 'status'}>
          {message}
        </p>
      )}
      {loading && <p role="status">Loading settings…</p>}
      {loadError && (
        <p role="alert">
          {loadError}{' '}
          <button type="button" onClick={() => setRevision((value) => value + 1)}>
            Retry loading settings
          </button>
        </p>
      )}
      <div
        className="settings-view-sections"
        hidden={view !== 'account'}
        inert={view !== 'account'}
      >
        <Section title="Account" open>
          <dl>
            {[
              ['Username', user.username],
              ['Organisation', user.organisation.name],
              ['Role', user.role]
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <input aria-label={label} value={value} readOnly />
                </dd>
              </div>
            ))}
          </dl>
          <button
            className="settings-logout"
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api('/auth/logout', 'POST')
                if (mounted.current) onLogout()
              })
            }
          >
            Log out
          </button>
          {options.oidc_available && options.login_mode !== 'password' && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const result = await api<{ url: string }>('/auth/oidc/start', 'POST', {
                    link: true
                  })
                  if (mounted.current) window.location.assign(result.url)
                })
              }
            >
              Link my OIDC identity
            </button>
          )}
        </Section>
        <Section title="Minecraft appearance">
          <MinecraftAppearance key={user.id} accountId={user.id} />
        </Section>
      </div>
      <div
        className="settings-view-sections"
        hidden={view !== 'settings'}
        inert={view !== 'settings'}
      >
        <Section title="World / dimension" open>
          <label>
            <input
              type="checkbox"
              checked={compassXYZ}
              onChange={(event) => onCompassXYZChange(event.currentTarget.checked)}
            />{' '}
            XYZ gizmo labels
          </label>
          {form(
            'Apply world / dimension',
            async (data) => {
              const next = text(data, 'dimension')
              if (!isDimensionId(next))
                throw new Error('Use a dimension such as minecraft:overworld')
              onViewChange(number(data, 'world'), next)
            },
            <>
              <Choice
                name="world"
                label="World"
                value={worldId}
                choices={user.worlds.map((world) => ({
                  value: world.id,
                  label: `${world.name} #${world.id}`
                }))}
              />
              <Field name="dimension" label="Dimension" value={dimension} maxLength={100} />
            </>,
            !user.worlds.length
          )}
        </Section>
        <Section title="Turtle credentials" open>
          <button
            type="button"
            disabled={busy || worldId < 1}
            onClick={() =>
              void run(() => mint('/enrollment-keys', { world_id: worldId, dimension }))
            }
          >
            Generate turtle key (30 min)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api('/enrollment-keys/revoke', 'POST')
                if (mounted.current) setIssued(null)
              })
            }
          >
            Cancel my unclaimed turtle keys
          </button>
          {devices.length ? (
            <>
              <label className="settings-field">
                Turtle
                <select
                  value={deviceId}
                  disabled={busy}
                  onChange={(event) => setDeviceId(event.currentTarget.value)}
                >
                  {devices.map((device) => (
                    <option key={device.id} value={device.id}>
                      {device.label || 'Turtle'} #{device.id}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(() => mint('/enrollment-keys', { computer_id: Number(deviceId) }))
                }
              >
                Replacement enrollment key
              </button>
              <AlertDialog.Root>
                <AlertDialog.Trigger asChild>
                  <button type="button" disabled={busy}>
                    Revoke credential
                  </button>
                </AlertDialog.Trigger>
                <AlertDialog.Portal>
                  <AlertDialog.Overlay className="enrollment-modal-overlay" />
                  <AlertDialog.Content className="enrollment-modal settings-confirm">
                    <AlertDialog.Title>Revoke turtle credential?</AlertDialog.Title>
                    <AlertDialog.Description>
                      This disconnects{' '}
                      {devices.find((device) => String(device.id) === deviceId)?.label ||
                        `device #${deviceId}`}
                      . A replacement enrollment key is needed to reconnect.
                    </AlertDialog.Description>
                    <AlertDialog.Cancel asChild>
                      <button type="button">Cancel</button>
                    </AlertDialog.Cancel>
                    <AlertDialog.Action asChild>
                      <button
                        type="button"
                        onClick={() =>
                          void run(async () => {
                            await api(`/devices/${Number(deviceId)}/revoke`, 'POST')
                            if (mounted.current) setIssued(null)
                          })
                        }
                      >
                        Confirm revocation
                      </button>
                    </AlertDialog.Action>
                  </AlertDialog.Content>
                </AlertDialog.Portal>
              </AlertDialog.Root>
            </>
          ) : (
            !loading && <p>No turtles in this view</p>
          )}
        </Section>
        {issued && (
          <section className="settings-issued-key" aria-label="Single-use key">
            <h3>Single-use key</h3>
            <CopyInput
              label="Generated single-use key"
              value={issued.key}
              expiresAt={issued.expires_at * 1000}
            />
            <p>Expires: {new Date(issued.expires_at * 1000).toLocaleString()}</p>
            <button type="button" onClick={() => setIssued(null)}>
              Hide key
            </button>
          </section>
        )}
        {admin && (
          <>
            <Section title="Organisation sharing" open>
              {form(
                'Save sharing settings',
                async (data) => {
                  await api('/auth/organisation', 'PUT', {
                    share_map: data.has('share_map'),
                    share_turtles: data.has('share_turtles'),
                    share_control: data.has('share_control')
                  })
                  await refresh()
                },
                <>
                  {(['share_map', 'share_turtles', 'share_control'] as const).map((key, index) => (
                    <label key={key}>
                      <input name={key} type="checkbox" defaultChecked={user.organisation[key]} />{' '}
                      {['Share map', 'Share turtles / logs', 'Share turtle control'][index]}
                    </label>
                  ))}
                </>
              )}
            </Section>
            <Section title="Create invitation">
              {form(
                'Create invitation',
                (data) => mint('/auth/invitations', { role: text(data, 'role') }),
                <Choice
                  name="role"
                  label="Role"
                  choices={choices(user.role === 'owner' ? ['member', 'admin'] : ['member'])}
                />,
                options.registration_mode === 'admin'
              )}
              {options.registration_mode === 'admin' && (
                <p>Invitations disabled by server policy</p>
              )}
            </Section>
            <Section title="Issue password-reset key">
              {members.length ? (
                form(
                  'Issue reset key',
                  (data) => mint(`/auth/password-reset/${number(data, 'user')}`),
                  <Choice
                    name="user"
                    label="User"
                    choices={members.map((row) => ({
                      value: row.id,
                      label: `${row.username} #${row.id}`
                    }))}
                  />
                )
              ) : (
                <p>No members available</p>
              )}
            </Section>
            <Section title="Manage member role/status">
              {member ? (
                <>
                  <label className="settings-field">
                    User
                    <select
                      value={member.id}
                      disabled={busy}
                      onChange={(event) => setMemberId(event.currentTarget.value)}
                    >
                      {editable.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.username} #{row.id}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div key={`${member.id}:${member.role}:${member.enabled}`}>
                    {form(
                      'Save member',
                      async (data) => {
                        await api(`/auth/members/${member.id}`, 'PUT', {
                          role: text(data, 'role'),
                          enabled: data.has('enabled')
                        })
                        const rows = await api<Member[]>('/auth/members')
                        if (mounted.current) setMembers(rows)
                        await refresh()
                      },
                      <>
                        <Choice
                          name="role"
                          label="Role"
                          value={member.role}
                          choices={choices(
                            user.role === 'owner' ? ['member', 'admin', 'owner'] : ['member']
                          )}
                        />
                        <label>
                          <input name="enabled" type="checkbox" defaultChecked={member.enabled} />{' '}
                          Account enabled
                        </label>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <p>No manageable members</p>
              )}
            </Section>
            <Section title="Create world">
              {form(
                'Create world',
                async (data, element) => {
                  await api('/auth/worlds', 'POST', {
                    name: text(data, 'name'),
                    server_address: text(data, 'server_address')
                  })
                  if (mounted.current) element.reset()
                  await refresh()
                },
                <>
                  <Field name="name" label="World name" maxLength={120} />
                  <Field
                    name="server_address"
                    label="Minecraft server address (optional)"
                    maxLength={253}
                    required={false}
                  />
                </>
              )}
            </Section>
          </>
        )}
        {user.is_server_admin && (
          <>
            <Section title="Create user account">
              {form(
                'Create user',
                async (data, element) => {
                  const password = String(data.get('password') ?? '')
                  const input = element.elements.namedItem('password') as HTMLInputElement
                  input.value = ''
                  if (password.length < 12)
                    throw new Error('Password must contain at least 12 characters')
                  const org = number(data, 'organisation', 0)
                  await api('/auth/users', 'POST', {
                    username: text(data, 'username').toLowerCase(),
                    password,
                    org_id: org || null,
                    role: text(data, 'role')
                  })
                  if (mounted.current) element.reset()
                },
                <>
                  <Field name="username" label="New account username" maxLength={64} />
                  <Field name="password" label="Initial password" type="password" maxLength={256} />
                  <Field
                    name="organisation"
                    label="Organisation ID (0 = new)"
                    type="number"
                    min={0}
                    value={0}
                  />
                  <Choice
                    name="role"
                    label="Role"
                    choices={choices(['member', 'admin', 'owner'])}
                  />
                </>
              )}
            </Section>
            <Section title="Bind an OIDC subject to user">
              {form(
                'Bind identity',
                async (data, element) => {
                  await api(`/auth/oidc/users/${number(data, 'user')}`, 'POST', {
                    subject: text(data, 'subject')
                  })
                  if (mounted.current) element.reset()
                },
                <>
                  <Field name="user" label="User ID" type="number" min={1} />
                  <Field name="subject" label="OIDC subject (not email)" maxLength={255} />
                </>,
                !options.oidc_available
              )}
            </Section>
            <Section title="Server policy">
              {policy &&
                form(
                  'Save server policy',
                  async (data) => {
                    const body: Policy = {
                      registration_mode: text(data, 'registration_mode'),
                      login_mode: text(data, 'login_mode'),
                      blocks_per_minute: number(data, 'blocks_per_minute'),
                      devices_per_user: number(data, 'devices_per_user'),
                      devices_per_org: number(data, 'devices_per_org'),
                      blocks_per_user: number(data, 'blocks_per_user', 0),
                      blocks_per_org: number(data, 'blocks_per_org', 0)
                    }
                    await api('/auth/server', 'PUT', body)
                    await refresh()
                  },
                  <>
                    <Choice
                      name="registration_mode"
                      label="Registration"
                      value={policy.registration_mode}
                      choices={choices(['admin', 'invite', 'public'])}
                    />
                    <Choice
                      name="login_mode"
                      label="Login methods"
                      value={policy.login_mode}
                      choices={choices(['password', 'both', 'oidc'])}
                    />
                    <Field
                      name="blocks_per_minute"
                      label="Block observations/min/turtle"
                      type="number"
                      value={policy.blocks_per_minute}
                      min={1}
                      max={600000}
                    />
                    <p>
                      Upload rate, not map size. User/organisation rates are 5×/20× this value. Save
                      to apply without restarting.
                    </p>
                    <Field
                      name="devices_per_user"
                      label="Devices per user"
                      type="number"
                      value={policy.devices_per_user}
                      min={1}
                    />
                    <Field
                      name="devices_per_org"
                      label="Devices per organisation"
                      type="number"
                      value={policy.devices_per_org}
                      min={1}
                    />
                    <Field
                      name="blocks_per_user"
                      label="Blocks per user"
                      type="number"
                      value={policy.blocks_per_user}
                      min={0}
                      max={10000000}
                    />
                    <Field
                      name="blocks_per_org"
                      label="Blocks per organisation"
                      type="number"
                      value={policy.blocks_per_org}
                      min={0}
                      max={100000000}
                    />
                    <p>
                      Use 0 for unlimited terrain storage, or enter a cap of at least 100 blocks.
                    </p>
                  </>
                )}
            </Section>
          </>
        )}
      </div>
    </section>
  )
}
