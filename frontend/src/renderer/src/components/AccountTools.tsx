import { useEffect, useRef } from 'react'
import GUI from 'lil-gui'
import { api } from '../lib/api'
import type { LoginOptions } from '../lib/api'
import { guiRequests, guiText } from '../lib/guiControls'

/** Temporary signup/recovery controls; deliberately not a designed account UI. */
export function AccountTools({ options }: { options: LoginOptions }): React.JSX.Element {
  const container = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!container.current) return
    const gui = new GUI({ container: container.current, title: 'Account tools (temporary)' })
    const requests = guiRequests(gui)
    const clearSecrets: (() => void)[] = []

    if (options.registration_mode !== 'admin' && options.login_mode !== 'oidc') {
      const registration = gui.addFolder('Create account')
      const fields = { username: '', password: '', invitation: '' }
      guiText(registration, fields, 'username', 'New username', { maxLength: 64 })
      const password = guiText(registration, fields, 'password', 'New password', {
        secret: true,
        maxLength: 256
      })
      const invitation = guiText(registration, fields, 'invitation', 'Invitation key', {
        secret: true,
        maxLength: 128
      })
      const clear = () => {
        fields.password = ''
        fields.invitation = ''
        password.updateDisplay()
        invitation.updateDisplay()
      }
      clearSecrets.push(clear)
      registration
        .add(
          {
            create: () =>
              requests.run(async () => {
                const data = {
                  username: fields.username.trim().toLowerCase(),
                  password: fields.password,
                  invitation: fields.invitation || null
                }
                clear()
                if (!/^[a-z0-9_.-]{3,64}$/.test(data.username))
                  throw new Error(
                    'Use a 3–64 character username: letters, digits, dot, underscore or hyphen'
                  )
                if (data.password.length < 12)
                  throw new Error('Password must contain at least 12 characters')
                if (options.registration_mode === 'invite' && !data.invitation)
                  throw new Error('An invitation key is required')
                await api('/auth/register', 'POST', data)
              }, 'Account created. Log in above.')
          },
          'create'
        )
        .name('Create account')
    }

    const reset = gui.addFolder('Reset password')
    const recovery = { key: '', password: '' }
    const key = guiText(reset, recovery, 'key', 'Password-reset key', {
      secret: true,
      maxLength: 128
    })
    const password = guiText(reset, recovery, 'password', 'New password', {
      secret: true,
      maxLength: 256
    })
    const clear = () => {
      recovery.key = ''
      recovery.password = ''
      key.updateDisplay()
      password.updateDisplay()
    }
    clearSecrets.push(clear)
    reset
      .add(
        {
          reset: () =>
            requests.run(async () => {
              const data = { key: recovery.key, password: recovery.password }
              clear()
              if (!data.key) throw new Error('Enter the reset key issued by an administrator')
              if (data.password.length < 12)
                throw new Error('Password must contain at least 12 characters')
              await api('/auth/password/reset', 'POST', data)
            }, 'Password reset. Log in above.')
        },
        'reset'
      )
      .name('Reset password')
    if (options.login_mode === 'oidc') {
      guiText(
        reset,
        { note: 'Reset does not enable password login on an OIDC-only server' },
        'note',
        'Policy',
        { readOnly: true }
      )
    }

    if (
      options.oidc_available &&
      options.login_mode !== 'password' &&
      options.registration_mode !== 'admin'
    ) {
      const oidc = gui.addFolder('OIDC registration')
      const fields = { username: '', invitation: '' }
      guiText(oidc, fields, 'username', 'New username (optional)', { maxLength: 64 })
      const invitation = guiText(oidc, fields, 'invitation', 'Invitation key', {
        secret: true,
        maxLength: 128
      })
      const clear = () => {
        fields.invitation = ''
        invitation.updateDisplay()
      }
      clearSecrets.push(clear)
      oidc
        .add(
          {
            start: () =>
              requests.run(async () => {
                const data = {
                  username: fields.username.trim().toLowerCase() || null,
                  invitation: fields.invitation || null
                }
                clear()
                if (options.registration_mode === 'invite' && !data.invitation)
                  throw new Error('An invitation key is required')
                const result = await api<{ url: string }>('/auth/oidc/start', 'POST', data)
                if (requests.active()) window.location.assign(result.url)
              })
          },
          'start'
        )
        .name('Continue registration with OIDC')
    }

    gui
      .add(
        {
          clear: () => {
            clearSecrets.forEach((clear) => clear())
            requests.message('Secret fields cleared.')
          }
        },
        'clear'
      )
      .name('Clear secret fields')
    return () => {
      requests.dispose()
      clearSecrets.forEach((clear) => clear())
      gui.destroy()
    }
  }, [options])

  return <section ref={container} className="account-tools" aria-label="Account tools" />
}
