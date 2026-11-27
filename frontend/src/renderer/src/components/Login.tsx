import { useEffect, useRef, useState } from 'react'
import GUI from 'lil-gui'
import type { Controller } from 'lil-gui'
import { api } from '../lib/api'
import type { Account, LoginOptions } from '../lib/api'
import { guiRequests, guiText } from '../lib/guiControls'
import { AccountTools } from './AccountTools'

export function Login({
  options,
  onLogin
}: {
  options: LoginOptions
  onLogin: (user: Account) => void
}): React.JSX.Element {
  const container = useRef<HTMLElement>(null)
  const toolsToggle = useRef<Controller | null>(null)
  const [tools, setTools] = useState(false)

  useEffect(() => {
    if (!container.current) return
    const gui = new GUI({ container: container.current, title: 'CC-Controller · Sign in' })
    const requests = guiRequests(gui)
    const fields = { username: '', password: '' }
    let password: Controller | undefined
    const clearPassword = () => {
      fields.password = ''
      password?.updateDisplay()
    }

    if (options.login_mode !== 'oidc') {
      const username = guiText(gui, fields, 'username', 'Username', { maxLength: 64 })
      password = guiText(gui, fields, 'password', 'Password', { secret: true, maxLength: 256 })
      const signIn = () =>
        requests.run(async () => {
          const data = { username: fields.username.trim().toLowerCase(), password: fields.password }
          clearPassword()
          if (!data.username || !data.password) throw new Error('Enter a username and password')
          const user = await api<Account>('/auth/login', 'POST', data)
          if (requests.active()) onLogin(user)
        })
      for (const [controller, name, autocomplete] of [
        [username, 'username', 'username'],
        [password, 'password', 'current-password']
      ] as const) {
        controller.disable(options.setup_required)
        const input = controller.domElement.querySelector('input')
        if (input) {
          input.name = name
          input.autocomplete = autocomplete
          input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !options.setup_required) {
              event.preventDefault()
              void signIn()
            }
          })
        }
      }
      gui.add({ login: signIn }, 'login').name('Log in').disable(options.setup_required)
    }

    if (options.oidc_available && options.login_mode !== 'password') {
      gui
        .add(
          {
            oidc: () =>
              requests.run(async () => {
                clearPassword()
                const result = await api<{ url: string }>('/auth/oidc/start', 'POST', {})
                if (requests.active()) window.location.assign(result.url)
              }, 'Redirecting to OpenID Connect…')
          },
          'oidc'
        )
        .name('Continue with OpenID Connect')
        .disable(options.setup_required)
    } else if (options.login_mode === 'oidc') {
      requests.message('OIDC is not configured. Ask the server administrator.')
    }

    if (options.setup_required) {
      requests.message('Server setup required')
      guiText(
        gui,
        { command: 'python -m app.cli bootstrap --username admin' },
        'command',
        'Run on server',
        { readOnly: true }
      )
      guiText(gui, { guide: 'docs/authentication.md' }, 'guide', 'Setup guide', { readOnly: true })
    } else {
      toolsToggle.current = gui
        .add(
          {
            tools: () => {
              clearPassword()
              setTools((open) => !open)
            }
          },
          'tools'
        )
        .name('Account tools')
    }

    return () => {
      requests.dispose()
      clearPassword()
      toolsToggle.current = null
      gui.destroy()
    }
  }, [options, onLogin])

  useEffect(() => {
    toolsToggle.current?.name(tools ? 'Close account tools' : 'Account tools')
  }, [tools, options, onLogin])

  return (
    <section id="login-controls" className="login-controls" aria-label="Authentication">
      <section ref={container} aria-label="Sign in" />
      {tools && !options.setup_required && <AccountTools options={options} />}
    </section>
  )
}
